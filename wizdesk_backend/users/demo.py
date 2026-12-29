"""A private sample team for each visitor who tries WizDesk without an account."""

import logging
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.db import DatabaseError, transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import NotFound, ValidationError
from tasks.models import Subtask, Task
from tasks.services import refresh_parent, set_subtask_state

from .models import AuditEvent, Team, User

logger = logging.getLogger(__name__)
LIFETIME = timedelta(days=1)
MOST_TEAMS = 100
EMAIL_DOMAIN = "@demo.example.com"

# The first member is the one a visitor becomes with "Try as member".
PEOPLE = ["Jonas Weber", "Sofia Duarte", "Arun Mehta", "Lena Okafor"]
# Title, details, priority, then subtasks: title, person, progress, days until due.
TASKS = [
    ("Launch the new booking page", "Replace the old enquiry form with online booking before the season opens.", "high", [
        ("Write the page copy", 1, "completed", -3),
        ("Connect the booking form to the API", 2, "in_progress", 1),
        ("Design the calendar view", 3, "completed", -2),
        ("Test on phones and tablets", 0, "assigned", 3),
        ("Plan the announcement email", None, "not_started", 5),
    ]),
    ("Move customer records to the new database", "Copy everything, compare the totals, then switch over.", "high", [
        ("Export the old records", 2, "completed", -4),
        ("Import a test copy", 2, "completed", -2),
        ("Compare record counts", 0, "in_progress", -1),
        ("Switch the website over", None, "not_started", 6),
    ]),
    ("Prepare the quarterly review", "", "medium", [
        ("Collect the figures", 1, "completed", -1),
        ("Draft the slides", 3, "in_progress", 2),
        ("Rehearse with the team", 1, "assigned", 6),
    ]),
    ("Set up the workshop room", "Twelve seats, a screen and coffee.", "low", [
        ("Book the room", 0, "assigned", 7),
        ("Order coffee and snacks", None, "not_started", 9),
    ]),
    ("Update the opening hours", "", "low", [
        ("Change the website footer", 0, "completed", -5),
        ("Tell the front desk", 3, "completed", -5),
    ]),
]


def person(name, team, role, joined, status=User.Status.APPROVED):
    email = f"{name.split()[0].lower()}.{team.code[4:].lower()}{EMAIL_DOMAIN}"
    return User(
        username=email,
        email=email,
        password=make_password(None),  # No password: only the demo buttons sign in.
        name=name,
        role=role,
        status=status,
        team=team,
        email_verified=True,
        date_joined=joined,
    )


@transaction.atomic
def create_demo_team():
    now = timezone.now()
    team = Team.objects.create(
        code="DEMO" + secrets.token_hex(3).upper(), name="Northside Studio", demo=True
    )
    leader = person("Maya Lindqvist", team, User.Role.LEADER, now - timedelta(days=30))
    members = [
        person(name, team, User.Role.MEMBER, now - timedelta(days=20 - index))
        for index, name in enumerate(PEOPLE)
    ]
    waiting = person("Priya Raman", team, User.Role.MEMBER, now, User.Status.PENDING)
    User.objects.bulk_create([leader, *members, waiting])
    team.leader = leader
    team.save(update_fields=["leader"])

    created = now - timedelta(days=6)
    this_hour = now.replace(minute=0, second=0, microsecond=0)
    for title, details, priority, rows in TASKS:
        task = Task.objects.create(
            title=title, description=details, priority=priority, team=team, created_by=leader
        )
        children = []
        events = [("task.created", leader, task, None, created)]
        for position, (name, who, progress, days) in enumerate(rows):
            child = Subtask(
                task=task,
                title=name,
                assigned_to=None if who is None else members[who],
                progress=progress,
                deadline=this_hour + timedelta(days=days),
                created_at=created + timedelta(microseconds=position),
            )
            if progress == Subtask.Progress.COMPLETED:
                child.completed_at = child.deadline - timedelta(hours=3)
                change = {
                    "what": "progress", "id": child.pk, "subtask": name,
                    "from": "in_progress", "to": "completed",
                }
                events.append(
                    ("subtask.progress_updated", child.assigned_to, child, [change], child.completed_at)
                )
            set_subtask_state(child)
            children.append(child)
        Subtask.objects.bulk_create(children)
        AuditEvent.objects.bulk_create(
            AuditEvent(
                actor=actor, team=team, action=action, task_id=task.pk, changes=changes,
                target_type=target._meta.model_name, target_id=str(target.pk), created_at=at,
            )
            for action, actor, target, changes, at in events
        )
        refresh_parent(task)
    Task.objects.filter(team=team).update(created_at=created)
    return team


def delete_old_demo_teams():
    teams = Team.objects.filter(demo=True).order_by("-created_at")
    too_old = teams.filter(created_at__lt=timezone.now() - LIFETIME)
    ids = [*too_old.values_list("pk", flat=True), *teams.values_list("pk", flat=True)[MOST_TEAMS - 1:]]
    if not ids:
        return
    with transaction.atomic():
        AuditEvent.objects.filter(team__in=ids).delete()
        Team.objects.filter(pk__in=ids).delete()
        # Only demo people: real accounts have a password. Someone removed from a
        # demo that still runs stays while finished work there carries their name.
        User.objects.filter(
            team=None, email__endswith=EMAIL_DOMAIN, password__startswith="!"
        ).exclude(assigned_subtasks__isnull=False).delete()


def demo_user(role, team_id=None):
    """The person to sign in as, in the given demo team or in a new one."""
    if not settings.DEMO_ENABLED:
        raise NotFound("The demo is switched off.")
    if role not in (User.Role.LEADER, User.Role.MEMBER):
        raise ValidationError({"role": "Choose LEADER or MEMBER."})
    if team_id is None:
        try:
            delete_old_demo_teams()
        except DatabaseError:
            # Someone was still working in it. The next visitor's start tries again.
            logger.warning("Old demo teams could not be deleted", exc_info=False)
        team = create_demo_team()
    else:
        team_id = serializers.UUIDField().run_validation(team_id)
        team = Team.objects.filter(
            pk=team_id, demo=True, created_at__gte=timezone.now() - LIFETIME
        ).first()
        if not team:
            raise NotFound("This demo has ended. Start a new one from the login page.")
    user = (
        User.objects.select_related("team")
        .filter(team=team, role=role, status=User.Status.APPROVED, is_active=True)
        .order_by("date_joined")
        .first()
    )
    if not user:
        raise ValidationError("Everyone has left this demo team. Start a new one from the login page.")
    return user
