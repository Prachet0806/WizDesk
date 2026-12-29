from django.urls import path

from .views import (
    ApproveMemberView,
    AuthConfigView,
    DeleteRejectedMemberView,
    DemoView,
    LoginView,
    LogoutView,
    MeView,
    PendingTransfersView,
    PasswordResetConfirmView,
    PasswordResetRequestView,
    ProcessTransferView,
    RejectMemberView,
    RemoveTeamMemberView,
    RotateTeamCodeView,
    RequestTransferView,
    ResendVerificationView,
    SendLeaderVerificationView,
    SendMemberVerificationView,
    TeamAllMembersView,
    TeamPendingRequestsView,
    TeamRejectedMembersView,
    VerifyLeaderEmailView,
    VerifyMemberEmailView,
)

urlpatterns = [
    path("password-reset/request/", PasswordResetRequestView.as_view(), name="password-reset-request"),
    path("password-reset/confirm/", PasswordResetConfirmView.as_view(), name="password-reset-confirm"),
    path("logout/", LogoutView.as_view(), name="logout"),
    path(
        "resend-verification/",
        ResendVerificationView.as_view(),
        name="resend-verification",
    ),
    path("config/", AuthConfigView.as_view(), name="auth-config"),
    # Auth & Verification
    path(
        "send-verification/",
        SendLeaderVerificationView.as_view(),
        name="send-verification",
    ),
    path("verify-email/", VerifyLeaderEmailView.as_view(), name="verify-email"),
    path(
        "send-member-verification/",
        SendMemberVerificationView.as_view(),
        name="send-member-verification",
    ),
    path(
        "verify-member-email/",
        VerifyMemberEmailView.as_view(),
        name="verify-member-email",
    ),
    path("demo/", DemoView.as_view(), name="demo"),
    path("login/", LoginView.as_view(), name="login"),
    path("me/", MeView.as_view(), name="me"),
    # Team Lists
    path(
        "team/<str:team_code>/rotate-code/",
        RotateTeamCodeView.as_view(),
        name="rotate-team-code",
    ),
    path(
        "team/<str:team_code>/all-members/",
        TeamAllMembersView.as_view(),
        name="team-all-members",
    ),
    path(
        "team/<str:team_code>/pending-requests/",
        TeamPendingRequestsView.as_view(),
        name="team-pending",
    ),
    path(
        "team/<str:team_code>/rejected-members/",
        TeamRejectedMembersView.as_view(),
        name="team-rejected",
    ),
    # Member Actions
    path("approve-member/", ApproveMemberView.as_view(), name="approve-member"),
    path("reject-member/", RejectMemberView.as_view(), name="reject-member"),
    path(
        "delete-rejected-member/<uuid:user_id>/",
        DeleteRejectedMemberView.as_view(),
        name="delete-rejected-member",
    ),
    path(
        "team/<str:team_code>/member/<uuid:user_id>/",
        RemoveTeamMemberView.as_view(),
        name="remove-team-member",
    ),
    # Team Transfer
    path("transfer/request/", RequestTransferView.as_view(), name="request-transfer"),
    path("transfer/pending/", PendingTransfersView.as_view(), name="pending-transfers"),
    path(
        "transfer/<uuid:pk>/process/",
        ProcessTransferView.as_view(),
        name="process-transfer",
    ),
]
