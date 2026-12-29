from datetime import timedelta
from unittest.mock import patch

from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from tasks.models import Subtask, Task

from users import demo
from users.models import AuditEvent, Team, User


class DemoTests(TestCase):
    def setUp(self):
        cache.clear()

    def start(self, role="LEADER", team=None):
        client = APIClient(enforce_csrf_checks=True)
        client.credentials(HTTP_X_CSRFTOKEN=client.get("/api/auth/csrf/").data["csrfToken"])
        response = client.post("/api/auth/demo/", {"role": role, **({"team": team} if team else {})}, format="json")
        return client, response

    def real_team(self):
        team = Team.objects.create(code="REAL01", name="Real")
        team.leader = User.objects.create_user(
            username="real", email="real@example.com", password="BlueRiver!2031", name="Real",
            role=User.Role.LEADER, status=User.Status.APPROVED, team=team, email_verified=True,
        )
        team.save()
        return team

    @override_settings(EMAIL_VERIFICATION_REQUIRED=True)
    def test_both_roles_share_one_team_and_strangers_get_another(self):
        leader, first = self.start()
        self.assertEqual(first.status_code, 200, first.data)
        team = first.data["user"]["team"]["id"]
        member, second = self.start("MEMBER", team)
        self.assertEqual((second.data["user"]["name"], second.data["user"]["team"]["id"]), ("Jonas Weber", team))
        code = first.data["user"]["team_code"]
        tasks = member.get(f"/api/tasks/team/{code}/").data["results"]
        self.assertEqual(len(tasks), len(demo.TASKS))
        self.assertEqual({x["status"] for x in tasks}, {"active", "completed"})
        self.assertEqual(member.post("/api/tasks/", {"title": "No"}, format="json").status_code, 403)
        self.assertEqual(leader.post("/api/tasks/", {"title": "Yes"}, format="json").status_code, 201)
        booking = next(x for x in tasks if x["title"] == "Launch the new booking page")
        self.assertEqual(len(leader.get(f"/api/tasks/{booking['id']}/history/").data), 3)

        stranger, other = self.start()
        self.assertNotEqual(other.data["user"]["team"]["id"], team)
        self.assertEqual(stranger.get(f"/api/tasks/team/{code}/").status_code, 403)
        self.assertEqual(stranger.get(f"/api/tasks/{booking['id']}/").status_code, 404)

    def test_a_demo_cannot_open_or_reach_a_real_team(self):
        real = self.real_team()
        self.assertEqual(self.start("LEADER", str(real.pk))[1].status_code, 404)
        self.assertEqual(self.start("ADMIN")[1].status_code, 400)
        self.assertEqual(self.start("LEADER", "nonsense")[1].status_code, 400)
        member, response = self.start("MEMBER")
        move = member.post("/api/auth/transfer/request/", {"future_team_code": real.code}, format="json")
        self.assertEqual(move.status_code, 400)
        joining = member.post("/api/auth/send-member-verification/", {
            "name": "New Person", "email": "new@example.com", "password": "BlueRiver!2031",
            "teamCode": response.data["user"]["team_code"],
        }, format="json")
        self.assertEqual(joining.status_code, 400)
        self.assertFalse(User.objects.filter(email="new@example.com").exists())

    def test_demo_people_have_no_password_and_get_no_email(self):
        client, response = self.start()
        email = response.data["user"]["email"]
        self.assertEqual(client.post("/api/auth/password-reset/request/", {"email": email}, format="json").status_code, 202)
        self.assertEqual(mail.outbox, [])
        self.assertFalse(User.objects.get(email=email).has_usable_password())

    def test_old_demos_are_deleted_completely_and_nothing_else_is(self):
        real = self.real_team()
        Task.objects.create(title="Real work", team=real, created_by=real.leader)
        client, response = self.start()
        old = Team.objects.get(pk=response.data["user"]["team"]["id"])
        jonas = old.members.get(name="Jonas Weber")
        client.delete(f"/api/auth/team/{old.code}/member/{jonas.pk}/")  # Now in no team at all.
        _, kept = self.start()
        Team.objects.filter(pk=old.pk).update(created_at=timezone.now() - demo.LIFETIME - timedelta(minutes=1))
        self.assertEqual(self.start("LEADER", str(old.pk))[1].status_code, 404)
        self.start()
        people = len(demo.PEOPLE) + 2
        self.assertEqual(Team.objects.filter(demo=True).count(), 2)
        self.assertTrue(Team.objects.filter(pk=kept.data["user"]["team"]["id"]).exists())
        self.assertEqual(User.objects.exclude(team=real).count(), 2 * people)
        self.assertEqual(Task.objects.exclude(team=real).count(), 2 * len(demo.TASKS))
        self.assertEqual(Subtask.objects.count(), 2 * sum(len(x[3]) for x in demo.TASKS))
        self.assertFalse(AuditEvent.objects.filter(team=None).exists())
        self.assertEqual(client.get("/api/auth/me/").status_code, 401)
        self.assertTrue(User.objects.filter(email="real@example.com").exists())
        self.assertTrue(Task.objects.filter(title="Real work").exists())

    def test_the_number_of_demo_teams_is_limited(self):
        with patch.object(demo, "MOST_TEAMS", 2):
            newest = [self.start()[1].data["user"]["team"]["id"] for _ in range(4)][-2:]
        self.assertEqual({str(x) for x in Team.objects.values_list("pk", flat=True)}, set(newest))

    @override_settings(DEMO_ENABLED=False)
    def test_it_can_be_switched_off(self):
        self.assertEqual(self.start()[1].status_code, 404)
        self.assertFalse(Team.objects.exists())
