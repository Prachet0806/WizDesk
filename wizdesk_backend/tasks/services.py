from datetime import timedelta

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from users.audit import record_audit
from users.models import User
from users.permissions import eligible

from .models import Subtask, Task


class Conflict(APIException):
    status_code = 409
    default_detail = "This record changed. Reload before trying again."


def lock_actor(user):
    current = (
        User.objects.select_for_update(of=("self",))
        .select_related("team")
        .get(pk=user.pk)
    )
    if not eligible(current):
        raise PermissionDenied("Your membership is no longer eligible.")
    return current


def lock_assignees(values, team):
    ids = {value["assigned_to"].pk for value in values if value.get("assigned_to")}
    found = {
        u.pk: u
        for u in User.objects.select_for_update().filter(pk__in=ids).order_by("pk")
    }
    for uid in ids:
        u = found.get(uid)
        if (
            not u
            or u.role != User.Role.MEMBER
            or u.team_id != team.pk
            or not eligible(u)
        ):
            raise ValidationError(
                {"assigned_to": "Assignee is no longer an approved team member."}
            )


def set_subtask_state(subtask):
    if subtask.progress == Subtask.Progress.COMPLETED:
        subtask.status = Subtask.Status.COMPLETED
        subtask.completed_at = subtask.completed_at or timezone.now()
    else:
        subtask.completed_at = None
        if not subtask.assigned_to_id:
            subtask.progress = Subtask.Progress.NOT_STARTED
            subtask.status = Subtask.Status.AVAILABLE
        elif subtask.progress in (
            Subtask.Progress.NOT_STARTED,
            Subtask.Progress.ASSIGNED,
        ):
            subtask.progress = Subtask.Progress.ASSIGNED
            subtask.status = Subtask.Status.ASSIGNED
        else:
            subtask.status = Subtask.Status.TAKEN


def task_state(task):
    return {
        "title": task.title,
        "description": task.description or "",
        "priority": task.priority,
        "status": task.status,
    }


def subtask_state(subtask):
    person = subtask.assigned_to
    return {
        "title": subtask.title,
        "description": subtask.description or "",
        "priority": subtask.priority,
        "deadline": subtask.deadline,
        "assigned_to": person and (person.pk, person.name),
        "progress": subtask.progress,
    }


def differences(before, after, **about):
    """What changed, in the form the task history shows it."""
    changes = []
    for what, old in before.items():
        new = after[what]
        # A new person restarts the progress; the history only names the person.
        if old == new or (
            what == "progress" and before["assigned_to"] != after["assigned_to"]
        ):
            continue
        if what == "description":
            old = new = None  # Too long to repeat.
        elif what == "assigned_to":
            old, new = old and old[1], new and new[1]
        changes.append({**about, "what": what, "from": old, "to": new})
    return changes


def subtask_changes(before, subtask):
    return differences(
        before, subtask_state(subtask), id=subtask.pk, subtask=before["title"]
    )


def refresh_parent(task):
    children = task.subtasks.all()
    if task.status != Task.Status.ARCHIVED:
        if children.exists():
            task.status = (
                Task.Status.ACTIVE
                if children.exclude(progress=Subtask.Progress.COMPLETED).exists()
                else Task.Status.COMPLETED
            )
        elif task.status == Task.Status.COMPLETED:
            # Preserve explicit completion for tasks without subtasks.
            task.status = Task.Status.COMPLETED
        else:
            task.status = Task.Status.ACTIVE
    task.save(update_fields=["status", "updated_at"])


@transaction.atomic
def release_unfinished(member, team, actor):
    task_ids = list(
        Subtask.objects.filter(assigned_to=member, task__team=team)
        .exclude(progress=Subtask.Progress.COMPLETED)
        .values_list("task_id", flat=True)
    )
    for task in Task.objects.select_for_update().filter(pk__in=task_ids).order_by("pk"):
        changes = []
        for child in (
            task.subtasks.select_related("assigned_to")
            .filter(assigned_to=member)
            .exclude(progress=Subtask.Progress.COMPLETED)
        ):
            before = subtask_state(child)
            child.assigned_to = None
            set_subtask_state(child)
            child.save()
            changes += subtask_changes(before, child)
        refresh_parent(task)
        record_audit(actor, team, "task.released", task, task, changes)


@transaction.atomic
def save_task(actor, values, task_id=None):
    actor = lock_actor(actor)
    if actor.role != User.Role.LEADER or actor.team.leader_id != actor.pk:
        raise PermissionDenied("Only the team leader can manage tasks.")
    values = dict(values)
    children = values.pop("subtasks", [])
    deleted = values.pop("deleted_subtask_ids", [])
    expected = values.pop("expected_updated_at", None)
    if task_id and expected is None:
        raise ValidationError({"expected_updated_at": "Task revision is required for updates."})
    lock_assignees(children, actor.team)
    if task_id:
        task = get_object_or_404(
            Task.objects.select_for_update(), pk=task_id, team=actor.team
        )
        if task.updated_at != expected:
            raise Conflict()
        current = {s.pk: s for s in task.subtasks.select_related("assigned_to")}
        referenced = set(deleted) | {s["id"] for s in children if s.get("id")}
        if not referenced <= current.keys():
            raise ValidationError(
                {"subtasks": "All subtask IDs must belong to this task."}
            )
    else:
        task = Task(team=actor.team, created_by=actor)
        current = {}
    before = task_state(task)
    changes = [
        {"what": "removed", "id": uid, "subtask": current[uid].title} for uid in deleted
    ]
    for key, value in values.items():
        if key == "priority" and value is None:
            continue
        setattr(task, key, value)
    task.save()
    task.subtasks.filter(pk__in=deleted).delete()
    now = timezone.now()
    for position, data in enumerate(children):
        data = dict(data)
        uid = data.pop("id", None)
        # Distinct times keep the typed order, even where the clock is coarse.
        child = current[uid] if uid else Subtask(
            task=task, created_at=now + timedelta(microseconds=position)
        )
        old = subtask_state(child) if uid else None
        for key, value in data.items():
            if key == "priority" and value is None:
                continue
            setattr(child, key, value)
        if "assigned_to" in data and data["assigned_to"] is None:
            child.progress = Subtask.Progress.NOT_STARTED
        set_subtask_state(child)
        child.save()
        changes += subtask_changes(old, child) if uid else [
            {"what": "added", "id": child.pk, "subtask": child.title}
        ]
    if (
        values.get("status") == Task.Status.COMPLETED
        and task.subtasks.exclude(progress=Subtask.Progress.COMPLETED).exists()
    ):
        raise ValidationError(
            {"status": "Complete all subtasks before completing the task."}
        )
    refresh_parent(task)
    if task_id:
        changes = differences(before, task_state(task)) + changes
        record_audit(actor, actor.team, "task.updated", task, task, changes)
    else:
        record_audit(actor, actor.team, "task.created", task, task)
    return task
