from django.utils import timezone

from .models import AuditEvent


def record_audit(actor, team, action, target, task=None, changes=None):
    """Call within the transaction that applies the related mutation."""
    return AuditEvent.objects.create(
        actor=actor,
        team=team,
        action=action,
        target_type=target._meta.model_name,
        target_id=str(target.pk),
        task_id=task and task.pk,
        changes=changes,
        # Same time as the task's revision, so an editor can tell which came later.
        created_at=task.updated_at if task else timezone.now(),
    )
