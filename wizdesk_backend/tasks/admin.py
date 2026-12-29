from django.contrib import admin

from .models import Subtask, Task
from .services import refresh_parent


@admin.register(Task)
class TaskAdmin(admin.ModelAdmin):
    list_display = ("title", "team", "status", "created_by", "created_at")
    list_filter = ("status", "team")
    search_fields = ("title", "description")

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        refresh_parent(obj)


@admin.register(Subtask)
class SubtaskAdmin(admin.ModelAdmin):
    list_display = ("title", "task", "status", "progress", "assigned_to")
    list_filter = ("status", "progress", "priority")
    search_fields = ("title", "task__title")
    readonly_fields = ("status", "completed_at")  # Both follow from progress.

    def get_readonly_fields(self, request, obj=None):
        return self.readonly_fields + (("task",) if obj else ())

    def save_model(self, request, obj, form, change):
        obj.sync_state()

    def delete_model(self, request, obj):
        obj.delete()
        refresh_parent(obj.task)

    def delete_queryset(self, request, queryset):
        for subtask in queryset:
            self.delete_model(request, subtask)
