from io import StringIO
from unittest.mock import patch

from django.core.cache import cache
from django.core.management import call_command
from django.db import IntegrityError, OperationalError, connection, transaction
from django.test import Client, TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode
from rest_framework.settings import api_settings
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken
from users.models import AuditEvent, Team, TeamTransferRequest, User
from users.views import verification_token

from tasks.models import Subtask, Task


class RegressionTests(TestCase):
    def setUp(self):
        cache.clear()
        self.team = Team.objects.create(code="REG001", name="Regression")
        self.leader = self.user("leader", User.Role.LEADER)
        self.member = self.user("member")
        self.team.leader = self.leader
        self.team.save()
        self.client = self.client_for(self.leader)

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

    def client_for(self, user):
        client = APIClient()
        client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}"
        )
        return client

    def refresh_client(self, token):
        client = APIClient()
        csrf = client.get("/api/auth/csrf/").data["csrfToken"]
        client.cookies["wizdesk_refresh"] = str(token)
        client.defaults["HTTP_X_CSRFTOKEN"] = csrf
        return client

    def task(self, children=None):
        response = self.client.post(
            "/api/tasks/",
            {"title": "Original", "subtasks": children or []},
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def test_refresh_without_cookie_returns_unauthorized(self):
        client = APIClient()
        csrf = client.get("/api/auth/csrf/").data["csrfToken"]
        response = client.post(
            "/api/token/refresh/", {}, format="json", HTTP_X_CSRFTOKEN=csrf
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(
            response.data["detail"], "Refresh token is invalid or expired."
        )

    def test_invalid_second_deadline_leaves_no_partial_task(self):
        response = self.client.post(
            "/api/tasks/",
            {
                "title": "Invalid",
                "subtasks": [
                    {"title": "Valid"},
                    {"title": "Bad date", "deadline": "invalid"},
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Task.objects.exists())
        self.assertFalse(Subtask.objects.exists())

    def test_naive_deadline_rejected_and_offset_normalized(self):
        payload = {
            "title": "Time",
            "subtasks": [{"title": "S", "deadline": "2030-02-01T10:00"}],
        }
        self.assertEqual(
            self.client.post("/api/tasks/", payload, format="json").status_code, 400
        )
        payload["subtasks"][0]["deadline"] = "2030-02-01T10:00:00+05:30"
        response = self.client.post("/api/tasks/", payload, format="json")
        self.assertEqual(
            response.data["subtasks"][0]["deadline"], "2030-02-01T04:30:00Z"
        )

    def test_member_cannot_create_and_invalid_status_rejected(self):
        response = self.client_for(self.member).post(
            "/api/tasks/", {"title": "Forbidden"}, format="json"
        )
        self.assertEqual(response.status_code, 403)
        response = self.client.post(
            "/api/tasks/", {"title": "Invalid", "status": "bogus"}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Task.objects.exists())

    def test_database_rejects_invalid_states_and_case_duplicate_email(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Task.objects.create(title="Invalid", team=self.team, status="bogus")
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create_user(
                username="duplicate",
                email="LEADER@EXAMPLE.COM",
                password="BlueRiver!2031",
            )

    def test_aggregate_edit_adds_updates_and_deletes(self):
        original = self.task([{"title": "Keep"}, {"title": "Remove"}])
        response = self.client.put(
            f"/api/tasks/{original['id']}/",
            {
                "title": "Edited",
                "expected_updated_at": original["updated_at"],
                "subtasks": [
                    {"id": original["subtasks"][0]["id"], "title": "Changed"},
                    {"title": "New"},
                ],
                "deleted_subtask_ids": [original["subtasks"][1]["id"]],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(
            set(Subtask.objects.values_list("title", flat=True)), {"Changed", "New"}
        )
        self.assertEqual(response.data["task"]["title"], "Edited")

    def test_semantic_failure_rolls_back_entire_edit(self):
        original = self.task([{"title": "Keep"}])
        response = self.client.put(
            f"/api/tasks/{original['id']}/",
            {
                "title": "Must roll back",
                "expected_updated_at": original["updated_at"],
                "status": "completed",
                "subtasks": [
                    {
                        "id": original["subtasks"][0]["id"],
                        "title": "Must also roll back",
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Task.objects.get().title, "Original")
        self.assertEqual(Subtask.objects.get().title, "Keep")

    def test_database_write_failure_rolls_back_task_and_subtask_edit(self):
        original = self.task([{"title": "Keep"}])
        with patch.object(Subtask, "save", side_effect=OperationalError("database unavailable")):
            with self.assertRaises(OperationalError):
                self.client.put(
                    f"/api/tasks/{original['id']}/",
                    {
                        "title": "Must roll back",
                        "expected_updated_at": original["updated_at"],
                        "subtasks": [
                            {"id": original["subtasks"][0]["id"], "title": "Must roll back"}
                        ],
                    },
                    format="json",
                )
        self.assertEqual(Task.objects.get(pk=original["id"]).title, "Original")
        self.assertEqual(Subtask.objects.get(pk=original["subtasks"][0]["id"]).title, "Keep")
        self.assertFalse(AuditEvent.objects.filter(action="task.updated").exists())

    def test_task_audit_event_commits_with_mutation(self):
        original = self.task([{"title": "S"}])
        self.assertTrue(
            AuditEvent.objects.filter(
                action="task.created", target_id=original["id"], team=self.team
            ).exists()
        )
        response = self.client.put(
            f"/api/tasks/{original['id']}/",
            {"title": "Edited", "expected_updated_at": original["updated_at"]},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            AuditEvent.objects.filter(
                action="task.updated", target_id=original["id"]
            ).count(),
            1,
        )

    def test_stale_revision_and_foreign_child_ids_rejected(self):
        first = self.task([{"title": "First"}])
        second = self.task([{"title": "Second"}])
        url = f"/api/tasks/{first['id']}/"
        response = self.client.put(
            url,
            {
                "expected_updated_at": first["updated_at"],
                "subtasks": [{"id": second["subtasks"][0]["id"], "title": "Foreign"}],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.client.put(
            url,
            {"title": "Changed", "expected_updated_at": first["updated_at"]},
            format="json",
        )
        response = self.client.put(
            url,
            {"title": "Stale", "expected_updated_at": first["updated_at"]},
            format="json",
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(Task.objects.get(pk=first["id"]).title, "Changed")

    def test_task_edit_requires_revision_for_put_and_patch(self):
        original = self.task([{"title": "Keep"}])
        url = f"/api/tasks/{original['id']}/"
        for method in (self.client.put, self.client.patch):
            response = method(url, {"title": "Unchecked"}, format="json")
            self.assertEqual(response.status_code, 400)
            self.assertIn("expected_updated_at", response.data)
        self.assertEqual(Task.objects.get(pk=original["id"]).title, "Original")
        self.assertFalse(AuditEvent.objects.filter(action="task.updated").exists())

    def test_unknown_priority_preserves_existing_child_priority(self):
        original = self.task([{"title": "S", "priority": "high"}])
        response = self.client.put(
            f"/api/tasks/{original['id']}/",
            {
                "priority": "low",
                "expected_updated_at": original["updated_at"],
                "subtasks": [
                    {"id": original["subtasks"][0]["id"], "priority": "unknown"}
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Subtask.objects.get().priority, "high")

    def test_deleting_incomplete_child_completes_parent(self):
        original = self.task(
            [{"title": "Done", "assigned_to": str(self.member.pk)}, {"title": "Delete"}]
        )
        self.client.post(
            f"/api/tasks/subtask/{original['subtasks'][0]['id']}/progress/",
            {"progress": "completed"},
            format="json",
        )
        self.client.delete(f"/api/tasks/subtask/{original['subtasks'][1]['id']}/")
        self.assertEqual(Task.objects.get().status, Task.Status.COMPLETED)

    def test_archived_parent_stays_archived_on_aggregate_edit(self):
        original = self.task([{"title": "S"}])
        self.client.put(
            f"/api/tasks/{original['id']}/",
            {
                "status": "archived",
                "expected_updated_at": original["updated_at"],
                "subtasks": [{"title": "New"}],
            },
            format="json",
        )
        self.assertEqual(Task.objects.get().status, Task.Status.ARCHIVED)

    def test_removal_preserves_completed_history_and_releases_open_work(self):
        original = self.task(
            [
                {"title": "Done", "assigned_to": str(self.member.pk)},
                {"title": "Open", "assigned_to": str(self.member.pk)},
            ]
        )
        self.client.post(
            f"/api/tasks/subtask/{original['subtasks'][0]['id']}/progress/",
            {"progress": "completed"},
            format="json",
        )
        member_client = self.client_for(self.member)
        target = Team.objects.create(code="TARGET", name="Target", leader=self.leader)
        transfer = TeamTransferRequest.objects.create(
            member=self.member, current_team=self.team, future_team=target
        )
        response = self.client.delete(
            f"/api/auth/team/{self.team.code}/member/{self.member.pk}/"
        )
        self.assertEqual(response.status_code, 200)
        self.member.refresh_from_db()
        transfer.refresh_from_db()
        self.assertIsNone(self.member.team_id)
        self.assertEqual(transfer.status, TeamTransferRequest.Status.REJECTED)
        self.assertEqual(
            Subtask.objects.get(title="Done").assigned_to_id, self.member.pk
        )
        self.assertIsNone(Subtask.objects.get(title="Open").assigned_to_id)
        self.assertEqual(member_client.get("/api/auth/me/").status_code, 401)

    def test_pending_and_rejected_tokens_cannot_refresh(self):
        refresh = str(RefreshToken.for_user(self.member))
        for state in (User.Status.PENDING, User.Status.REJECTED):
            self.member.status = state
            self.member.save()
            response = self.refresh_client(refresh).post(
                "/api/token/refresh/", {}, format="json"
            )
            self.assertEqual(response.status_code, 401, response.content)

    def test_rotation_and_logout_blacklist(self):
        original = str(RefreshToken.for_user(self.member))
        anonymous = self.refresh_client(original)
        first = anonymous.post("/api/token/refresh/", {}, format="json")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.data, {"refreshed": True})
        rotated = anonymous.cookies["wizdesk_refresh"].value
        self.assertNotEqual(rotated, original)
        replay = self.refresh_client(original)
        self.assertEqual(
            replay.post("/api/token/refresh/", {}, format="json").status_code,
            401,
        )
        second = anonymous.post("/api/token/refresh/", {}, format="json")
        self.assertEqual(second.status_code, 200)
        rotated_after_second = anonymous.cookies["wizdesk_refresh"].value
        self.assertNotEqual(rotated_after_second, rotated)
        anonymous.defaults["HTTP_X_CSRFTOKEN"] = anonymous.get(
            "/api/auth/csrf/"
        ).data["csrfToken"]
        self.assertEqual(
            anonymous.post("/api/auth/logout/", {}, format="json").status_code,
            204,
        )
        revoked = self.refresh_client(rotated_after_second)
        self.assertEqual(
            revoked.post("/api/token/refresh/", {}, format="json").status_code,
            401,
        )

    def test_browsers_send_the_refresh_cookie_to_refresh_and_logout(self):
        # Django's test client ignores cookie paths, so check the path itself.
        login = APIClient().post(
            "/api/auth/login/",
            {"email": self.member.email, "password": "BlueRiver!2031"},
            format="json",
        )
        refreshed = self.refresh_client(login.cookies["wizdesk_refresh"].value).post(
            "/api/token/refresh/", {}, format="json"
        )
        for response in (login, refreshed):
            cookie = response.cookies["wizdesk_refresh"]
            self.assertTrue(cookie["httponly"])
            for url in ("/api/token/refresh/", "/api/auth/logout/"):
                self.assertTrue(url.startswith(cookie["path"]), url)
        logout = self.client.post("/api/auth/logout/", {}, format="json")
        self.assertEqual(logout.cookies["wizdesk_refresh"]["path"], cookie["path"])

    @override_settings(EMAIL_VERIFICATION_REQUIRED=True)
    def test_unverified_login_access_and_refresh_blocked(self):
        self.member.email_verified = False
        self.member.save()
        anonymous = APIClient()
        csrf = anonymous.get("/api/auth/csrf/").data["csrfToken"]
        self.assertEqual(
            anonymous.post(
                "/api/auth/login/",
                {"email": self.member.email, "password": "BlueRiver!2031"},
                format="json",
                HTTP_X_CSRFTOKEN=csrf,
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client_for(self.member).get("/api/auth/me/").status_code, 401
        )
        self.assertEqual(
            self.refresh_client(str(RefreshToken.for_user(self.member)))
            .post("/api/token/refresh/", {}, format="json")
            .status_code,
            401,
        )
        self.assertEqual(
            self.client.post(
                "/api/tasks/",
                {
                    "title": "Assignment",
                    "subtasks": [{"title": "S", "assigned_to": str(self.member.pk)}],
                },
                format="json",
            ).status_code,
            400,
        )

    @override_settings(EMAIL_VERIFICATION_REQUIRED=True)
    def test_email_token_purpose_expiry_and_idempotent_verification(self):
        self.leader.team = None
        self.leader.email_verified = False
        self.leader.save()
        token = verification_token(self.leader)
        payload = {
            "token": token,
            "uid": urlsafe_base64_encode(force_bytes(self.leader.pk)),
        }
        anonymous = APIClient()
        self.assertEqual(
            anonymous.post(
                "/api/auth/verify-member-email/", payload, format="json"
            ).status_code,
            400,
        )
        with patch("django.core.signing.time.time", return_value=1):
            expired = verification_token(self.leader)
        self.assertEqual(
            anonymous.post(
                "/api/auth/verify-email/", {**payload, "token": expired}, format="json"
            ).status_code,
            400,
        )
        first = anonymous.post("/api/auth/verify-email/", payload, format="json")
        second = anonymous.post("/api/auth/verify-email/", payload, format="json")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.data["teamCode"], second.data["teamCode"])
        self.assertEqual(Team.objects.filter(leader=self.leader).count(), 2)

    @override_settings(EMAIL_VERIFICATION_REQUIRED=True)
    def test_smtp_failure_is_recoverable_without_claiming_delivery(self):
        payload = {
            "name": "Zoë O’Neil".replace("’", "'"),
            "email": "new@example.com",
            "password": "OceanWaves!2031",
            "teamName": "New",
        }
        with patch("users.views.send_mail", side_effect=OSError("SMTP unavailable")):
            with self.captureOnCommitCallbacks(execute=True):
                response = APIClient().post(
                    "/api/auth/send-verification/", payload, format="json"
                )
        self.assertEqual(response.status_code, 202)
        self.assertIsNone(response.data["emailSent"])
        self.assertNotIn("verificationToken", response.data)
        self.assertTrue(
            User.objects.filter(email="new@example.com", email_verified=False).exists()
        )
        with patch("users.views.send_mail", return_value=1) as send:
            resent = APIClient().post(
                "/api/auth/resend-verification/",
                {"email": "new@example.com"},
                format="json",
            )
        self.assertEqual(resent.status_code, 202)
        self.assertEqual(send.call_count, 1)

    def test_health_bypasses_throttles_and_readiness_reports_database_failure(self):
        anonymous = APIClient()
        anonymous.credentials(HTTP_AUTHORIZATION="Bearer invalid")
        for _ in range(105):
            self.assertEqual(anonymous.get("/health/").status_code, 200)
        with patch("users.views.connection.cursor", side_effect=OSError("offline")):
            self.assertEqual(anonymous.get("/ready/").status_code, 503)

    def test_login_limit_ignores_invented_addresses(self):
        def login(forwarded):
            return APIClient().post(
                "/api/auth/login/",
                {"email": "nobody@example.com", "password": "wrong"},
                format="json",
                HTTP_X_FORWARDED_FOR=forwarded,
            ).status_code

        with patch.object(api_settings, "NUM_PROXIES", 1):
            codes = [login(f"10.0.0.{i}, 203.0.113.7") for i in range(31)]
            self.assertEqual(codes, [401] * 30 + [429])
            self.assertEqual(login("10.0.0.1, 203.0.113.8"), 401)

    def test_logout_is_never_refused_for_too_many_requests(self):
        codes = {APIClient().post("/api/auth/logout/").status_code for _ in range(101)}
        self.assertEqual(codes, {204})

    def test_page_loads_and_session_renewal_do_not_use_up_a_shared_address(self):
        for _ in range(101):
            self.assertEqual(APIClient().get("/api/auth/csrf/").status_code, 200)
        renewed = self.refresh_client(RefreshToken.for_user(self.member)).post(
            "/api/token/refresh/", {}, format="json"
        )
        self.assertEqual(renewed.status_code, 200)

    def test_unknown_urls_return_real_404_and_array_body_returns_400(self):
        self.assertEqual(APIClient().get("/missing-page.html").status_code, 404)
        self.assertEqual(APIClient().get("/api/missing/").status_code, 404)
        for path in (
            "/api/auth/login/",
            "/api/auth/send-verification/",
            "/api/auth/logout/",
        ):
            self.assertEqual(APIClient().post(path, [], format="json").status_code, 400)

    def test_task_list_is_paginated_with_bounded_queries(self):
        tasks = Task.objects.bulk_create(
            [Task(title=f"T{i}", team=self.team) for i in range(105)]
        )
        Subtask.objects.bulk_create(
            [Subtask(task=x, title="S", assigned_to=self.member) for x in tasks]
        )
        with CaptureQueriesContext(connection) as captured:
            response = self.client.get(f"/api/tasks/team/{self.team.code}/")
        self.assertEqual(response.data["count"], 105)
        self.assertEqual(len(response.data["results"]), 100)
        self.assertIsNotNone(response.data["next"])
        self.assertLessEqual(len(captured), 6)

    def test_subtasks_keep_their_order_when_one_changes(self):
        titles = ["plan", "build", "test", "ship"]
        task = self.client.post(
            "/api/tasks/",
            {"title": "Release", "subtasks": [{"title": x} for x in titles]},
            format="json",
        ).data
        first = task["subtasks"][0]
        self.assertEqual(first["title"], "plan")
        self.client.put(
            f"/api/tasks/subtask/{first['id']}/",
            {"assigned_to": str(self.member.pk)},
            format="json",
        )
        shown = self.client.get(f"/api/tasks/{task['id']}/").data["subtasks"]
        self.assertEqual([x["title"] for x in shown], titles)

    def test_admin_changes_to_subtasks_update_the_whole_task(self):
        task = Task.objects.create(title="T", team=self.team)
        done, extra = (
            Subtask.objects.create(
                task=task, title=x, assigned_to=self.member, progress="in_progress", status="taken"
            )
            for x in ("done", "extra")
        )
        staff = Client()
        staff.force_login(
            User.objects.create_superuser("root", "root@example.com", "p", name="Root")
        )
        for method, url, data in (
            ("change", f"/admin/tasks/subtask/{done.pk}/change/", {
                "title": "done", "description": "", "assigned_to": self.member.pk,
                "progress": "completed", "priority": "medium", "deadline_0": "", "deadline_1": "",
            }),
            ("delete", "/admin/tasks/subtask/", {
                "action": "delete_selected", "_selected_action": extra.pk, "post": "yes",
            }),
        ):
            with self.subTest(method):
                self.assertEqual(staff.post(url, data).status_code, 302)
        done.refresh_from_db()
        task.refresh_from_db()
        self.assertEqual((done.status, task.status), ("completed", "completed"))
        self.assertIsNotNone(done.completed_at)
        self.assertEqual(task.subtasks.count(), 1)

    def test_task_detail_queries_do_not_grow_with_subtasks(self):
        task = Task.objects.create(title="Big", team=self.team, created_by=self.leader)
        url = f"/api/tasks/{task.pk}/"
        counts = []
        for _ in range(2):
            Subtask.objects.bulk_create(
                [
                    Subtask(task=task, title=f"S{i}", assigned_to=self.member)
                    for i in range(10)
                ]
            )
            with CaptureQueriesContext(connection) as captured:
                response = self.client.get(url)
            counts.append(len(captured))
        self.assertEqual(len(response.data["subtasks"]), 20)
        self.assertEqual(counts[0], counts[1])

    def test_repair_dry_run_does_not_mutate_and_apply_repairs_derived_state(self):
        task = Task.objects.create(
            title="State", team=self.team, created_by=self.leader
        )
        Subtask.objects.create(
            task=task,
            title="S",
            assigned_to=self.member,
            progress="assigned",
            status="available",
        )
        output = StringIO()
        call_command("repair_task_states", stdout=output)
        self.assertEqual(Subtask.objects.get().status, "available")
        call_command("repair_task_states", apply=True, stdout=output)
        self.assertEqual(Subtask.objects.get().status, "assigned")

    def test_repair_releases_rejected_members_unfinished_assignments(self):
        task = Task.objects.create(
            title="Rejected assignment", team=self.team, created_by=self.leader
        )
        child = Subtask.objects.create(
            task=task,
            title="Open",
            assigned_to=self.member,
            progress="in_progress",
            status="taken",
        )
        self.member.status = "REJECTED"
        self.member.save()
        call_command("repair_task_states", apply=True, stdout=StringIO())
        child.refresh_from_db()
        self.assertIsNone(child.assigned_to_id)
        self.assertEqual(child.status, "available")
