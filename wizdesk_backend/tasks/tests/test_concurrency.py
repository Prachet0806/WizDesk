from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest import skipUnless

from django.core.cache import cache
from django.db import connection, connections
from django.test import TransactionTestCase
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken
from users.models import Team, TeamTransferRequest, User

from tasks.models import Subtask, Task


@skipUnless(connection.vendor == "postgresql", "Row-lock races require PostgreSQL")
class ConcurrentMutationTests(TransactionTestCase):
    def setUp(self):
        cache.clear()
        self.team = Team.objects.create(code="RACE01", name="Race")
        self.leader = self.user("race-leader", User.Role.LEADER)
        self.first = self.user("race-first")
        self.second = self.user("race-second")
        self.team.leader = self.leader
        self.team.save()
        self.task = Task.objects.create(
            title="Race", team=self.team, created_by=self.leader
        )

    def user(self, name, role=User.Role.MEMBER):
        return User.objects.create_user(
            username=name,
            email=f"{name}@example.com",
            password="BlueRiver!2031",
            name=name,
            role=role,
            status=User.Status.APPROVED,
            team=self.team,
            email_verified=True,
        )

    def parallel(self, operations):
        barrier = Barrier(len(operations))
        tokens = [
            str(RefreshToken.for_user(user).access_token)
            for user, _, _, _ in operations
        ]

        def execute(index):
            user, method, url, payload = operations[index]
            client = APIClient()
            if url == "/api/token/refresh/":
                csrf = client.get("/api/auth/csrf/").data["csrfToken"]
                client.cookies["wizdesk_refresh"] = payload["refresh"]
                request_headers = {"HTTP_X_CSRFTOKEN": csrf}
            else:
                client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens[index]}")
                request_headers = {}
            try:
                barrier.wait(timeout=10)
                request_data = {} if url == "/api/token/refresh/" else payload
                response = getattr(client, method)(
                    url, request_data, format="json", **request_headers
                )
                return response.status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=len(operations)) as pool:
            futures = [pool.submit(execute, index) for index in range(len(operations))]
            return [future.result(timeout=20) for future in futures]

    def test_two_claims_have_one_winner(self):
        child = Subtask.objects.create(task=self.task, title="Claim")
        url = f"/api/tasks/subtask/{child.pk}/take/"
        outcomes = self.parallel(
            [(self.first, "post", url, {}), (self.second, "post", url, {})]
        )
        self.assertEqual(sorted(outcomes), [200, 409])
        child.refresh_from_db()
        self.assertIn(child.assigned_to_id, [self.first.pk, self.second.pk])

    def test_two_edits_of_same_task_revision_have_one_winner(self):
        from tasks.serializers import TaskSerializer

        revision = TaskSerializer(self.task).data["updated_at"]
        url = f"/api/tasks/{self.task.pk}/"
        outcomes = self.parallel(
            [
                (self.leader, "put", url, {"title": "First", "expected_updated_at": revision}),
                (self.leader, "put", url, {"title": "Second", "expected_updated_at": revision}),
            ]
        )
        self.assertEqual(sorted(outcomes), [200, 409])
        self.task.refresh_from_db()
        self.assertIn(self.task.title, ("First", "Second"))

    def test_duplicate_transfer_submissions_create_one_pending_request(self):
        future = Team.objects.create(code="RACE03", name="Future")
        leader = self.user("future-duplicate", User.Role.LEADER)
        leader.team = future
        leader.save(update_fields=["team"])
        future.leader = leader
        future.save(update_fields=["leader"])
        outcomes = self.parallel(
            [
                (self.first, "post", "/api/auth/transfer/request/", {"future_team_code": future.code}),
                (self.first, "post", "/api/auth/transfer/request/", {"future_team_code": future.code}),
            ]
        )
        self.assertEqual(sorted(outcomes), [201, 400])
        self.assertEqual(
            TeamTransferRequest.objects.filter(
                member=self.first, status=TeamTransferRequest.Status.PENDING_CURRENT
            ).count(),
            1,
        )

    def test_two_rotations_of_one_refresh_have_one_winner(self):
        refresh = str(RefreshToken.for_user(self.first))
        outcomes = self.parallel(
            [
                (self.first, "post", "/api/token/refresh/", {"refresh": refresh}),
                (self.first, "post", "/api/token/refresh/", {"refresh": refresh}),
            ]
        )
        self.assertEqual(sorted(outcomes), [200, 401])

    def test_last_two_completions_recompute_parent_under_lock(self):
        first = Subtask.objects.create(
            task=self.task,
            title="First",
            assigned_to=self.first,
            progress="assigned",
            status="assigned",
        )
        second = Subtask.objects.create(
            task=self.task,
            title="Second",
            assigned_to=self.second,
            progress="assigned",
            status="assigned",
        )
        outcomes = self.parallel(
            [
                (
                    self.first,
                    "post",
                    f"/api/tasks/subtask/{first.pk}/progress/",
                    {"progress": "completed"},
                ),
                (
                    self.second,
                    "post",
                    f"/api/tasks/subtask/{second.pk}/progress/",
                    {"progress": "completed"},
                ),
            ]
        )
        self.assertEqual(outcomes, [200, 200])
        self.task.refresh_from_db()
        self.assertEqual(self.task.status, "completed")

    def test_leader_edit_and_member_completion_preserve_team_isolation(self):
        other_team = Team.objects.create(code="RACE04", name="Other")
        outsider = self.user("other-leader", User.Role.LEADER)
        outsider.team = other_team
        outsider.save(update_fields=["team"])
        other_team.leader = outsider
        other_team.save(update_fields=["leader"])
        child = Subtask.objects.create(
            task=self.task,
            title="Work",
            assigned_to=self.first,
            progress=Subtask.Progress.ASSIGNED,
            status=Subtask.Status.ASSIGNED,
        )
        outcomes = self.parallel(
            [
                (
                    self.leader,
                    "put",
                    f"/api/tasks/{self.task.pk}/",
                    {
                        "title": "Edited under load",
                        "expected_updated_at": self.task.updated_at.isoformat(),
                    },
                ),
                (
                    self.first,
                    "post",
                    f"/api/tasks/subtask/{child.pk}/progress/",
                    {"progress": "completed"},
                ),
                (
                    outsider,
                    "put",
                    f"/api/tasks/{self.task.pk}/",
                    {"title": "Intrusion"},
                ),
            ]
        )
        # A completion that lands first makes the leader's revision stale.
        self.assertIn(outcomes[0], (200, 409))
        self.assertEqual(outcomes[1:], [200, 404])
        original_title = self.task.title
        self.task.refresh_from_db()
        child.refresh_from_db()
        self.assertEqual(
            self.task.title,
            "Edited under load" if outcomes[0] == 200 else original_title,
        )
        self.assertEqual(self.task.status, Task.Status.COMPLETED)
        self.assertEqual(child.progress, Subtask.Progress.COMPLETED)

    def test_assignment_racing_transfer_cannot_leave_old_team_work_assigned(self):
        future = Team.objects.create(code="RACE02", name="Future")
        future_leader = self.user("future-leader", User.Role.LEADER)
        future_leader.team = future
        future_leader.save()
        future.leader = future_leader
        future.save()
        transfer = TeamTransferRequest.objects.create(
            member=self.first,
            current_team=self.team,
            future_team=future,
            status="PENDING_FUTURE",
        )
        child = Subtask.objects.create(task=self.task, title="Assignment")
        outcomes = self.parallel(
            [
                (
                    self.leader,
                    "put",
                    f"/api/tasks/subtask/{child.pk}/",
                    {"assigned_to": str(self.first.pk)},
                ),
                (
                    future_leader,
                    "post",
                    f"/api/auth/transfer/{transfer.pk}/process/",
                    {"action": "approve"},
                ),
            ]
        )
        self.assertIn(outcomes[0], [200, 400])
        self.assertEqual(outcomes[1], 200)
        self.first.refresh_from_db()
        child.refresh_from_db()
        self.assertEqual(self.first.team_id, future.pk)
        self.assertIsNone(child.assigned_to_id)
