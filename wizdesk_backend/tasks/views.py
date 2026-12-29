from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import generics
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from users.api import ObjectAPIView as APIView
from users.audit import record_audit
from users.models import AuditEvent, User
from users.permissions import IsApprovedTeamMember, IsTeamLeader

from .models import Subtask, Task
from .serializers import (
    HistorySerializer,
    SubtaskInputSerializer,
    SubtaskSerializer,
    TaskInputSerializer,
    TaskSerializer,
)
from .services import (
    Conflict,
    lock_actor,
    lock_assignees,
    refresh_parent,
    save_task,
    subtask_changes,
    subtask_state,
)

# Everything TaskSerializer reads, loaded in a fixed number of queries.
TASKS = Task.objects.select_related("created_by").prefetch_related(
    "subtasks__assigned_to"
)


class TaskCreateView(APIView):
    permission_classes = [IsTeamLeader]
    throttle_scope = "mutation"

    def post(self, request):
        serializer = TaskInputSerializer(
            data=request.data, context={"team": request.user.team}
        )
        serializer.is_valid(raise_exception=True)
        task = save_task(request.user, serializer.validated_data)
        return Response(TaskSerializer(task).data, status=201)


class TeamTasksView(generics.ListAPIView):
    permission_classes = [IsApprovedTeamMember]
    serializer_class = TaskSerializer

    def get_queryset(self):
        if self.request.user.team.code != self.kwargs["team_code"]:
            raise PermissionDenied("Unauthorized")
        qs = TASKS.filter(team=self.request.user.team).order_by("-created_at", "-pk")
        if self.request.query_params.get("search"):
            qs = qs.filter(title__icontains=self.request.query_params["search"][:255])
        return qs


class TaskDetailView(APIView):
    permission_classes = [IsApprovedTeamMember]
    throttle_scope = "mutation"

    def get(self, request, task_id):
        task = get_object_or_404(TASKS, pk=task_id, team=request.user.team)
        return Response(TaskSerializer(task).data)

    def put(self, request, task_id):
        get_object_or_404(Task, pk=task_id, team=request.user.team)
        serializer = TaskInputSerializer(
            data=request.data, context={"team": request.user.team, "updating": True}
        )
        serializer.is_valid(raise_exception=True)
        save_task(request.user, serializer.validated_data, task_id)
        task = get_object_or_404(TASKS, pk=task_id)
        return Response(
            {"message": "Task updated successfully", "task": TaskSerializer(task).data}
        )

    patch = put

    @transaction.atomic
    def delete(self, request, task_id):
        actor = lock_actor(request.user)
        if actor.role != User.Role.LEADER or actor.team.leader_id != actor.pk:
            raise PermissionDenied("Only the team leader can delete tasks.")
        task = get_object_or_404(
            Task.objects.select_for_update(), pk=task_id, team=actor.team
        )
        # "Deleted for everyone" includes the names its history repeats.
        AuditEvent.objects.filter(task_id=task.pk).update(changes=None)
        record_audit(actor, actor.team, "task.deleted", task, task)
        task.delete()
        return Response({"message": "Task deleted successfully"})


class TaskHistoryView(generics.ListAPIView):
    permission_classes = [IsApprovedTeamMember]
    serializer_class = HistorySerializer
    pagination_class = None

    def get_queryset(self):
        task = get_object_or_404(
            Task, pk=self.kwargs["task_id"], team=self.request.user.team
        )
        # shortcut: only the newest 50, add pages if teams ask for older changes.
        return (
            AuditEvent.objects.filter(task_id=task.pk)
            .exclude(changes=[])
            .select_related("actor")
            .order_by("-created_at", "-pk")[:50]
        )


def locked_subtask(actor, subtask_id):
    # Parent-first locking is shared with aggregate edits and all state changes.
    snapshot = get_object_or_404(Subtask, pk=subtask_id, task__team=actor.team)
    parent = Task.objects.select_for_update().get(pk=snapshot.task_id)
    if parent.status == Task.Status.ARCHIVED:
        raise ValidationError("Unarchive the task before changing its subtasks.")
    child = get_object_or_404(
        Subtask.objects.select_for_update(), pk=subtask_id, task=parent
    )
    child.task = parent
    return child


class TakeSubtaskView(APIView):
    permission_classes = [IsApprovedTeamMember]
    throttle_scope = "mutation"

    @transaction.atomic
    def post(self, request, subtask_id):
        actor = lock_actor(request.user)
        if actor.role != User.Role.MEMBER:
            raise PermissionDenied("Only members can claim subtasks.")
        child = locked_subtask(actor, subtask_id)
        if child.progress == Subtask.Progress.COMPLETED:
            raise ValidationError("Subtask is already completed.")
        if child.assigned_to_id and child.assigned_to_id != actor.pk:
            raise Conflict("Subtask is assigned to another member.")
        if child.assigned_to_id == actor.pk:
            return Response(
                {
                    "message": "Subtask is already assigned to you.",
                    "subtask": SubtaskSerializer(child).data,
                }
            )
        before = subtask_state(child)
        child.assigned_to = actor
        if child.progress in (Subtask.Progress.NOT_STARTED, Subtask.Progress.ASSIGNED):
            child.progress = Subtask.Progress.IN_PROGRESS
        child.sync_state()
        changes = subtask_changes(before, child)
        record_audit(actor, actor.team, "subtask.claimed", child, child.task, changes)
        return Response(
            {
                "message": "Subtask taken successfully",
                "subtask": SubtaskSerializer(child).data,
            }
        )


class UpdateSubtaskProgressView(APIView):
    permission_classes = [IsApprovedTeamMember]
    throttle_scope = "mutation"

    @transaction.atomic
    def post(self, request, subtask_id):
        actor = lock_actor(request.user)
        child = locked_subtask(actor, subtask_id)
        if child.assigned_to_id != actor.pk and not (
            actor.role == User.Role.LEADER and actor.team.leader_id == actor.pk
        ):
            raise PermissionDenied("Unauthorized")
        progress = request.data.get("progress")
        if progress not in Subtask.Progress.values:
            raise ValidationError({"progress": "Invalid progress value."})
        if progress != Subtask.Progress.NOT_STARTED and not child.assigned_to_id:
            raise ValidationError("Assign the subtask before reporting progress.")
        before = subtask_state(child)
        child.progress = progress
        child.sync_state()
        changes = subtask_changes(before, child)
        record_audit(
            actor, actor.team, "subtask.progress_updated", child, child.task, changes
        )
        return Response(
            {
                "message": "Progress updated successfully",
                "subtask": SubtaskSerializer(child).data,
            }
        )


class SubtaskDetailView(APIView):
    permission_classes = [IsApprovedTeamMember]
    throttle_scope = "mutation"

    def get(self, request, subtask_id):
        child = get_object_or_404(
            Subtask.objects.select_related("task", "assigned_to"),
            pk=subtask_id,
            task__team=request.user.team,
        )
        return Response(SubtaskSerializer(child).data)

    @transaction.atomic
    def put(self, request, subtask_id):
        actor = lock_actor(request.user)
        if actor.role != User.Role.LEADER or actor.team.leader_id != actor.pk:
            raise PermissionDenied("Only the team leader can update subtasks.")
        get_object_or_404(Subtask, pk=subtask_id, task__team=actor.team)
        serializer = SubtaskInputSerializer(
            data=request.data, context={"team": actor.team}
        )
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        data.pop("id", None)
        lock_assignees([data], actor.team)
        child = locked_subtask(actor, subtask_id)
        before = subtask_state(child)
        for key, value in data.items():
            if key == "priority" and value is None:
                continue
            setattr(child, key, value)
        if "assigned_to" in data and data["assigned_to"] is None:
            child.progress = Subtask.Progress.NOT_STARTED
        child.sync_state()
        changes = subtask_changes(before, child)
        record_audit(actor, actor.team, "subtask.updated", child, child.task, changes)
        return Response(
            {
                "message": "Subtask updated successfully",
                "subtask": SubtaskSerializer(child).data,
            }
        )

    patch = put

    @transaction.atomic
    def delete(self, request, subtask_id):
        actor = lock_actor(request.user)
        if actor.role != User.Role.LEADER or actor.team.leader_id != actor.pk:
            raise PermissionDenied("Only the team leader can delete subtasks.")
        child = locked_subtask(actor, subtask_id)
        parent = child.task
        Subtask.objects.filter(pk=child.pk).delete()
        refresh_parent(parent)
        changes = [{"what": "removed", "id": child.pk, "subtask": child.title}]
        record_audit(actor, actor.team, "subtask.deleted", child, parent, changes)
        return Response({"message": "Subtask deleted successfully"})
