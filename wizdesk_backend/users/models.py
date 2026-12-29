import uuid

from django.contrib.auth.models import AbstractUser
from django.core.serializers.json import DjangoJSONEncoder
from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone


class Team(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=255)
    # leader will be a ForeignKey to User, but User is defined below. We use string reference.
    leader = models.ForeignKey(
        "User", on_delete=models.PROTECT, related_name="led_teams", null=True
    )
    created_at = models.DateTimeField(auto_now_add=True)
    # A visitor's sample team: see demo.py, which also deletes it.
    demo = models.BooleanField(default=False)

    def __str__(self):
        return f"{self.name} ({self.code})"


class User(AbstractUser):
    class Role(models.TextChoices):
        LEADER = "LEADER", "Leader"
        MEMBER = "MEMBER", "Member"
        ADMIN = "ADMIN", "Admin"

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        APPROVED = "APPROVED", "Approved"
        REJECTED = "REJECTED", "Rejected"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=255)
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.MEMBER)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING
    )

    # We use email as the primary login field
    email = models.EmailField(unique=True)

    team = models.ForeignKey(
        Team, on_delete=models.SET_NULL, null=True, related_name="members"
    )
    team_name = models.CharField(
        max_length=255, null=True, blank=True
    )  # For leaders who haven't created a team yet

    approved_by = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_users",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    rejected_by = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="rejected_users",
    )
    rejected_at = models.DateTimeField(null=True, blank=True)

    email_verified = models.BooleanField(default=False)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = [
        "username",
        "name",
    ]  # username is still required by AbstractUser but we login via email

    class Meta:
        constraints = [
            models.UniqueConstraint(
                Lower("email"), name="user_email_case_insensitive_unique"
            )
        ]

    def __str__(self):
        return f"{self.name} ({self.email})"


class TeamTransferRequest(models.Model):
    class Status(models.TextChoices):
        PENDING_CURRENT = "PENDING_CURRENT", "Pending Current Lead"
        PENDING_FUTURE = "PENDING_FUTURE", "Pending Future Lead"
        APPROVED = "APPROVED", "Approved"
        REJECTED = "REJECTED", "Rejected"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    member = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="transfer_requests"
    )
    current_team = models.ForeignKey(
        Team, on_delete=models.CASCADE, related_name="outgoing_transfers"
    )
    future_team = models.ForeignKey(
        Team, on_delete=models.CASCADE, related_name="incoming_transfers"
    )

    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING_CURRENT
    )

    current_lead_approved_at = models.DateTimeField(null=True, blank=True)
    future_lead_approved_at = models.DateTimeField(null=True, blank=True)
    rejected_at = models.DateTimeField(null=True, blank=True)
    rejected_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="rejected_transfers",
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["member"],
                condition=models.Q(status__in=["PENDING_CURRENT", "PENDING_FUTURE"]),
                name="unique_pending_transfer_per_member",
            ),
            models.CheckConstraint(
                check=~models.Q(current_team=models.F("future_team")),
                name="transfer_different_teams",
            ),
        ]

    def __str__(self):
        return f"Transfer: {self.member.name} to {self.future_team.name}"


class AuditEvent(models.Model):
    """Minimal, durable record of successful security-relevant mutations."""

    actor = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, related_name="audit_events"
    )
    team = models.ForeignKey(
        Team, on_delete=models.SET_NULL, null=True, related_name="audit_events"
    )
    action = models.CharField(max_length=64)
    target_type = models.CharField(max_length=32)
    target_id = models.CharField(max_length=36)
    # Task history: which task, and what became of it. Null means "not recorded".
    task_id = models.UUIDField(null=True, db_index=True)
    changes = models.JSONField(null=True, encoder=DjangoJSONEncoder)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        indexes = [models.Index(fields=["team", "-created_at"])]

    def __str__(self):
        return f"{self.action} {self.target_type}:{self.target_id}"
