from importlib import import_module

from django.apps import apps
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken
from users.models import AuditEvent, Team, User

from tasks.models import Subtask


class TaskHistoryTests(TestCase):
    def setUp(self):
        cache.clear()
        self.team, self.leader = self.make_team("HIST01", "Lee")
        self.member = self.person("Mia", self.team)
        self.lead, self.mine = self.client_for(self.leader), self.client_for(self.member)
        self.task = self.lead.post(
            "/api/tasks/",
            {"title": "Launch", "subtasks": [{"title": "Copy"}, {"title": "Test"}]},
            format="json",
        ).data
        self.url = f"/api/tasks/{self.task['id']}/"
        self.copy, self.test = [x["id"] for x in self.task["subtasks"]]

    def person(self, name, team, role=User.Role.MEMBER):
        return User.objects.create_user(
            username=name, email=f"{name}@example.com", password="BlueRiver!2031",
            name=name, role=role, status=User.Status.APPROVED, team=team, email_verified=True,
        )

    def make_team(self, code, leader):
        team = Team.objects.create(code=code, name=code)
        team.leader = self.person(leader, team, User.Role.LEADER)
        team.save()
        return team, team.leader

    def client_for(self, user):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
        return client

    def history(self, client=None):
        response = (client or self.lead).get(f"{self.url}history/")
        self.assertEqual(response.status_code, 200)
        return response.json()

    def newest(self):
        event = self.history()[0]
        return event["actor_name"], [
            (x["what"], x.get("subtask"), x.get("from"), x.get("to")) for x in event["changes"]
        ]

    def edit(self, **values):
        revision = self.lead.get(self.url).data["updated_at"]
        response = self.lead.put(self.url, {**values, "expected_updated_at": revision}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data["task"]

    def test_each_kind_of_change_is_told_with_its_person(self):
        self.assertEqual([x["action"] for x in self.history()], ["task.created"])

        self.mine.post(f"/api/tasks/subtask/{self.copy}/take/")
        self.assertEqual(self.newest(), ("Mia", [("assigned_to", "Copy", None, "Mia")]))

        self.mine.post(f"/api/tasks/subtask/{self.copy}/progress/", {"progress": "completed"}, format="json")
        self.assertEqual(self.newest(), ("Mia", [("progress", "Copy", "in_progress", "completed")]))

        self.lead.put(f"/api/tasks/subtask/{self.test}/", {"assigned_to": str(self.member.pk)}, format="json")
        self.assertEqual(self.newest(), ("Lee", [("assigned_to", "Test", None, "Mia")]))

        self.edit(
            title="Launch day", description="A secret plan",
            subtasks=[{"id": self.test, "title": "Try it", "deadline": "2030-01-09T10:00:00Z"}, {"title": "Party"}],
            deleted_subtask_ids=[self.copy],
        )
        self.assertEqual(self.newest(), ("Lee", [
            ("title", None, "Launch", "Launch day"), ("description", None, None, None),
            ("removed", "Copy", None, None), ("title", "Test", "Test", "Try it"),
            ("deadline", "Test", None, "2030-01-09T10:00:00Z"), ("added", "Party", None, None),
        ]))

        self.lead.delete(f"/api/tasks/subtask/{self.test}/")
        self.assertEqual(self.newest(), ("Lee", [("removed", "Try it", None, None)]))

    def test_events_after_a_revision_are_exactly_the_later_ones(self):
        """The editor compares these times to name who changed the task meanwhile."""
        seen = self.lead.get(self.url).json()["updated_at"]
        self.assertEqual([x for x in self.history() if x["created_at"] > seen], [])
        self.mine.post(f"/api/tasks/subtask/{self.copy}/take/")
        self.assertEqual([x["actor_name"] for x in self.history() if x["created_at"] > seen], ["Mia"])

    def test_saving_without_a_change_is_not_shown(self):
        self.edit(title="Launch", subtasks=[{"id": self.copy, "title": "Copy"}])
        self.assertEqual(len(self.history()), 1)

    def test_work_released_by_a_removal_is_told_once(self):
        for subtask in (self.copy, self.test):
            self.mine.post(f"/api/tasks/subtask/{subtask}/take/")
        self.lead.delete(f"/api/auth/team/{self.team.code}/member/{self.member.pk}/")
        self.assertEqual(self.newest(), ("Lee", [
            ("assigned_to", "Copy", "Mia", None), ("assigned_to", "Test", "Mia", None),
        ]))

    def test_only_the_team_can_read_it_and_deleting_the_task_clears_it(self):
        self.edit(title="Private name")
        _, stranger = self.make_team("HIST02", "Olli")
        self.assertEqual(len(self.history(self.mine)), 2)
        self.assertEqual(self.client_for(stranger).get(f"{self.url}history/").status_code, 404)
        self.assertEqual(APIClient().get(f"{self.url}history/").status_code, 401)
        self.lead.delete(self.url)
        self.assertEqual(self.lead.get(f"{self.url}history/").status_code, 404)
        self.assertFalse(AuditEvent.objects.exclude(changes=None).exists())
        self.assertTrue(AuditEvent.objects.filter(action="task.deleted", target_id=self.task["id"]).exists())

    def test_history_queries_do_not_grow_with_events(self):
        for _ in range(3):
            self.mine.post(f"/api/tasks/subtask/{self.copy}/take/")
            self.lead.put(f"/api/tasks/subtask/{self.copy}/", {"assigned_to": None}, format="json")
        with self.assertNumQueries(4):  # The person, their team, the task and its events.
            self.history()

    def test_events_from_before_the_history_are_linked_to_their_task(self):
        self.mine.post(f"/api/tasks/subtask/{self.copy}/take/")
        AuditEvent.objects.update(task_id=None, changes=None)
        import_module("users.migrations.0007_task_history_and_demo").link_old_events(apps, None)
        self.assertEqual([x["action"] for x in self.history()], ["subtask.claimed", "task.created"])
        self.assertEqual(Subtask.objects.count(), 2)
