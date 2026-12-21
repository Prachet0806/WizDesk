from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from users.models import Team, User


class RegistrationPrivacyTests(TestCase):
    def setUp(self):
        cache.clear()
        self.team = Team.objects.create(code="PRIV01", name="Private")
        self.leader = User.objects.create_user(
            username="existing-leader",
            email="leader@example.com",
            password="BlueRiver!2031",
            name="Existing Leader",
            role=User.Role.LEADER,
            status=User.Status.APPROVED,
            team=self.team,
            email_verified=True,
        )
        self.team.leader = self.leader
        self.team.save(update_fields=["leader"])
        self.member = User.objects.create_user(
            username="existing-member",
            email="member@example.com",
            password="BlueRiver!2031",
            name="Existing Member",
            role=User.Role.MEMBER,
            status=User.Status.APPROVED,
            team=self.team,
            email_verified=True,
        )

    def tearDown(self):
        cache.clear()

    @override_settings(EMAIL_VERIFICATION_REQUIRED=False)
    def test_unverified_registration_has_identical_new_and_existing_responses(self):
        cases = (
            (
                "/api/auth/send-verification/",
                "leader@example.com",
                "new-leader@example.com",
                {"teamName": "New Team"},
            ),
            (
                "/api/auth/send-member-verification/",
                "member@example.com",
                "new-member@example.com",
                {"teamCode": self.team.code},
            ),
        )
        for path, existing_email, new_email, extra in cases:
            with self.subTest(path=path):
                payload = {
                    "name": "New Applicant",
                    "password": "OceanWaves!2031",
                    **extra,
                }
                existing = APIClient().post(
                    path, {**payload, "email": existing_email.upper()}, format="json"
                )
                created = APIClient().post(
                    path, {**payload, "email": new_email}, format="json"
                )
                self.assertEqual(existing.status_code, 202)
                self.assertEqual(created.status_code, 202)
                self.assertEqual(existing.data, created.data)
                self.assertTrue(created.data["verificationSkipped"])
                for field in ("teamCode", "teamName", "user"):
                    self.assertNotIn(field, created.data)
                self.assertEqual(User.objects.filter(email__iexact=existing_email).count(), 1)
                new_user = User.objects.get(email=new_email)
                if path.endswith("send-verification/"):
                    self.assertIsNotNone(new_user.team_id)
                    self.assertEqual(new_user.team.leader_id, new_user.pk)
                else:
                    self.assertEqual(new_user.status, User.Status.PENDING)
                    self.assertEqual(new_user.team_id, self.team.pk)

    @override_settings(EMAIL_VERIFICATION_REQUIRED=True)
    def test_verified_registration_keeps_identical_acceptance_responses(self):
        payload = {
            "name": "New Applicant",
            "password": "OceanWaves!2031",
            "teamName": "New Team",
        }
        path = "/api/auth/send-verification/"
        existing = APIClient().post(
            path, {**payload, "email": self.leader.email}, format="json"
        )
        created = APIClient().post(
            path, {**payload, "email": "new-verified@example.com"}, format="json"
        )
        self.assertEqual(existing.status_code, 202)
        self.assertEqual(created.status_code, 202)
        self.assertEqual(existing.data, created.data)
