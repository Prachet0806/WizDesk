"""
URL configuration for wizdesk_backend project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.2/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""

from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from django.views.generic import TemplateView
from users.views import CsrfCookieView, EligibleTokenRefreshView, HealthCheckView, LivenessView


# Custom 404 handler
def handler404(request, exception):
    from django.http import JsonResponse
    from django.shortcuts import render

    if request.path.startswith("/api/"):
        return JsonResponse({"error": "Not found"}, status=404)
    return render(request, "404.html", status=404)


def page(template, screen=None):
    return TemplateView.as_view(
        template_name=template,
        extra_context={"screen": screen, "demo": settings.DEMO_ENABLED},
    )


urlpatterns = [
    # Health and readiness probes for the deployment platform.
    path("health/", LivenessView.as_view(), name="health"),
    path("ready/", HealthCheckView.as_view(), name="ready"),
    path("api/auth/csrf/", CsrfCookieView.as_view(), name="csrf-cookie"),
    path("", page("index.html", "login"), name="index"),
    path("index.html", page("index.html", "login")),
    path("reset-password/", page("index.html", "reset"), name="reset_password"),
    path("reset-password.html", page("index.html", "reset")),
    path("register-leader/", page("index.html", "create"), name="register_leader"),
    path("register-leader.html", page("index.html", "create")),
    path("member-register/", page("index.html", "join"), name="member_register"),
    path("member-register.html", page("index.html", "join")),
    path("leader-dashboard/", page("leader-dashboard.html"), name="leader_dashboard"),
    path("leader-dashboard.html", page("leader-dashboard.html")),
    path("member-dashboard/", page("member-dashboard.html"), name="member_dashboard"),
    path("member-dashboard.html", page("member-dashboard.html")),
    # API Routes
    path("admin/", admin.site.urls),
    path("api/auth/", include("users.urls")),
    path(
        "api/token/refresh/", EligibleTokenRefreshView.as_view(), name="token_refresh"
    ),
    path("api/", include("tasks.urls")),
]
