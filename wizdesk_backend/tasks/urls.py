from django.urls import path

from .views import (
    SubtaskDetailView,
    TakeSubtaskView,
    TaskCreateView,
    TaskDetailView,
    TaskHistoryView,
    TeamTasksView,
    UpdateSubtaskProgressView,
)

urlpatterns = [
    # Tasks
    path("tasks/", TaskCreateView.as_view(), name="task-create"),
    path("tasks/team/<str:team_code>/", TeamTasksView.as_view(), name="team-tasks"),
    path("tasks/<uuid:task_id>/", TaskDetailView.as_view(), name="task-detail"),
    path(
        "tasks/<uuid:task_id>/history/", TaskHistoryView.as_view(), name="task-history"
    ),
    # Subtasks
    path(
        "tasks/subtask/<uuid:subtask_id>/take/",
        TakeSubtaskView.as_view(),
        name="take-subtask",
    ),
    path(
        "tasks/subtask/<uuid:subtask_id>/progress/",
        UpdateSubtaskProgressView.as_view(),
        name="update-subtask-progress",
    ),
    path(
        "tasks/subtask/<uuid:subtask_id>/",
        SubtaskDetailView.as_view(),
        name="subtask-detail",
    ),
]
