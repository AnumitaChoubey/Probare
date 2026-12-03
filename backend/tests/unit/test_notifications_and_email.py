from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
import pytest

from app.core.config import settings
from app.models.integration import Notification, NotificationPreference
from app.services.email_service import (
    EmailService,
    build_evaluation_email,
    is_deliverable_email,
)
from app.services.notification_service import NotificationService


def test_is_deliverable_email_filters_synthetic_domains():
    assert is_deliverable_email("evaluated.user@gmail.com") is True
    assert is_deliverable_email("qa@company.co.in") is True
    assert is_deliverable_email("user_123@clerk.local") is False
    assert is_deliverable_email("someone@demo.internal") is False
    assert is_deliverable_email("abc@example.com") is False
    assert is_deliverable_email("") is False
    assert is_deliverable_email(None) is False


def test_build_evaluation_email_escapes_html_and_includes_fields():
    html_body, text_body = build_evaluation_email(
        recipient_name="Anumita",
        heading="New Quality Evaluation Finding",
        intro="Charan logged a finding.",
        event_number="QE-10025",
        title="<script>alert(1)</script> Missing Dual Signoff",
        severity="HIGH",
        process_area="Payment Verification",
        sop_id="SOP-PAY-014",
        status="Logged",
        evaluator_name="Charan",
        sla_text="Due in 24h",
        details="Line 1\nLine 2",
        action_note="Review or submit a rebuttal.",
    )
    assert "<script>" not in html_body
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in html_body
    assert "QE-10025" in html_body
    assert "Payment Verification" in html_body
    assert "SOP-PAY-014" in html_body
    assert "Anumita" in text_body
    assert "QE-10025" in text_body


@pytest.mark.asyncio
async def test_email_service_uses_resend_when_configured(monkeypatch):
    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_123")
    monkeypatch.setattr(settings, "EMAIL_FROM", "Probare <alerts@probare.app>")

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.text = '{"id":"email_1"}'

    with patch("httpx.AsyncClient.post", new=AsyncMock(return_value=mock_resp)) as mock_post:
        sent, provider = await EmailService.send_email(
            to_email="evaluated@gmail.com",
            subject="Subject",
            html_body="<p>Body</p>",
            text_body="Body",
        )

    assert sent is True
    assert provider == "resend"
    mock_post.assert_awaited_once()
    call_kwargs = mock_post.call_args.kwargs
    assert call_kwargs["json"]["to"] == ["evaluated@gmail.com"]


def test_resolve_from_address_appends_address_for_display_name_only(monkeypatch):
    monkeypatch.setattr(settings, "EMAIL_FROM", "Probare QEMS")
    monkeypatch.setattr(settings, "SMTP_USER", "sender@gmail.com")
    assert EmailService._resolve_from_address(for_smtp=False) == "Probare QEMS <onboarding@resend.dev>"
    assert EmailService._resolve_from_address(for_smtp=True) == "Probare QEMS <sender@gmail.com>"

    monkeypatch.setattr(settings, "EMAIL_FROM", "Probare <alerts@mydomain.com>")
    assert EmailService._resolve_from_address(for_smtp=False) == "Probare <alerts@mydomain.com>"


@pytest.mark.asyncio
async def test_email_service_uses_smtp_fallback(monkeypatch):
    monkeypatch.setattr(settings, "RESEND_API_KEY", None)
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.gmail.com")
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_USER", "sender@gmail.com")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", "app-pass")
    monkeypatch.setattr(settings, "MS_GRAPH_PROVIDER", "mock")

    with patch.object(EmailService, "_send_via_smtp_sync", return_value=True) as mock_smtp:
        sent, provider = await EmailService.send_email(
            to_email="evaluated@gmail.com",
            subject="Subject",
            html_body="<p>Body</p>",
            text_body="Body",
        )

    assert sent is True
    assert provider == "smtp"
    mock_smtp.assert_called_once()


@pytest.mark.asyncio
async def test_notify_evaluated_employee_targets_only_employee_id():
    evaluated_user = SimpleNamespace(
        id="emp-uuid-1",
        name="Anumita",
        email="anumita@gmail.com",
        entra_id_sub="user_abc",
    )
    event = SimpleNamespace(
        id="event-uuid-1",
        event_number="QE-10030",
        title="Missed Secondary Verification",
        severity="HIGH",
        process_id="Payment Verification",
        sop_id="SOP-PAY-014",
        status="Logged",
        employee_id="emp-uuid-1",
        owner_id="auditor-uuid-99",
        created_by_id="auditor-uuid-99",
        sla_due_at=None,
        description="Secondary verification was skipped.",
    )

    user_res = MagicMock()
    user_res.scalars.return_value.first.return_value = evaluated_user
    pref_res = MagicMock()
    pref_res.scalars.return_value.first.return_value = None

    session = AsyncMock()
    session.add = MagicMock()
    session.flush = AsyncMock()
    session.execute = AsyncMock(side_effect=[user_res, pref_res, MagicMock(scalars=MagicMock(return_value=MagicMock(all=MagicMock(return_value=[]))))])

    svc = NotificationService()
    email_payload = await svc.notify_evaluated_employee(
        session=session,
        event=event,
        tenant_id="tenant-1",
        evaluator_name="Charan",
        heading="New Quality Evaluation Finding",
        intro="Charan logged a finding.",
        action_note="Review or rebut.",
        in_app_title="Quality Error Logged • QE-10030 (HIGH)",
        in_app_body="Details",
    )

    added_notifs = [call.args[0] for call in session.add.call_args_list if isinstance(call.args[0], Notification)]
    assert len(added_notifs) == 1
    assert added_notifs[0].user_id == "emp-uuid-1"
    assert email_payload is not None
    assert email_payload["user_id"] == "emp-uuid-1"
    assert email_payload["to_email"] == "anumita@gmail.com"


@pytest.mark.asyncio
async def test_notify_evaluated_employee_respects_email_disabled_pref():
    evaluated_user = SimpleNamespace(
        id="emp-uuid-1",
        name="Anumita",
        email="anumita@gmail.com",
        entra_id_sub="user_abc",
    )
    pref = NotificationPreference(
        user_id="emp-uuid-1",
        tenant_id="tenant-1",
        in_app_enabled=True,
        email_enabled=False,
        teams_enabled=False,
    )
    event = SimpleNamespace(
        id="event-uuid-1",
        event_number="QE-10030",
        title="Missed Secondary Verification",
        severity="HIGH",
        process_id="Payment Verification",
        sop_id="SOP-PAY-014",
        status="Logged",
        employee_id="emp-uuid-1",
        sla_due_at=None,
        description="Details",
    )

    user_res = MagicMock()
    user_res.scalars.return_value.first.return_value = evaluated_user
    pref_res = MagicMock()
    pref_res.scalars.return_value.first.return_value = pref

    session = AsyncMock()
    session.add = MagicMock()
    session.flush = AsyncMock()
    session.execute = AsyncMock(side_effect=[user_res, pref_res, MagicMock(scalars=MagicMock(return_value=MagicMock(all=MagicMock(return_value=[]))))])

    svc = NotificationService()
    email_payload = await svc.notify_evaluated_employee(
        session=session,
        event=event,
        tenant_id="tenant-1",
        evaluator_name="Charan",
        heading="Heading",
        intro="Intro",
        action_note="Next",
        in_app_title="Title",
        in_app_body="Body",
    )

    added_notifs = [call.args[0] for call in session.add.call_args_list if isinstance(call.args[0], Notification)]
    assert len(added_notifs) == 1
    assert email_payload is None
