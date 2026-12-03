from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
import pytest

from fastapi import HTTPException

from app.api.deps.rate_limiter import RateLimiter
from app.core.config import settings
from app.integrations.microsoft.graph_api_provider import GraphAPIProvider
from app.models.integration import (
    IntegrationEvent,
    NotificationDelivery,
    NotificationEvent,
)
from app.services.notification_service import NotificationService
from app.workers.inbox_worker import InboxWorker


@pytest.mark.asyncio
async def test_rate_limiter_enforces_limit_outside_testing(monkeypatch):
    monkeypatch.setattr(settings, "APPLICATION_ENV", "development")
    RateLimiter._local_buckets.clear()
    limiter = RateLimiter(times=2, seconds=60)
    req = SimpleNamespace(
        headers={},
        client=SimpleNamespace(host="10.0.0.5"),
        scope={"path": "/api/v1/projects/p1/quality-events"},
        url=SimpleNamespace(path="/api/v1/projects/p1/quality-events"),
    )

    await limiter(req)
    await limiter(req)
    with pytest.raises(HTTPException) as exc:
        await limiter(req)
    assert exc.value.status_code == 429


@pytest.mark.asyncio
async def test_graph_outlook_uses_sender_email_not_client_id(monkeypatch):
    monkeypatch.setattr(settings, "MICROSOFT_CLIENT_ID", "00000000-app-client-id")
    monkeypatch.setattr(settings, "MICROSOFT_SENDER_EMAIL", "qems-alerts@company.com")

    provider = GraphAPIProvider()
    provider.get_app_token = AsyncMock(return_value="tok-123")

    mock_resp = MagicMock()
    mock_resp.raise_for_status = MagicMock(return_value=None)

    with patch("httpx.AsyncClient.post", new=AsyncMock(return_value=mock_resp)) as mock_post:
        ok = await provider.send_outlook_email("user@company.com", "Alert", "<p>Body</p>")

    assert ok is True
    called_url = mock_post.call_args.args[0]
    assert "/users/qems-alerts@company.com/sendMail" in called_url
    assert "00000000-app-client-id" not in called_url


@pytest.mark.asyncio
async def test_notification_process_deliveries_dispatches_email_and_in_app():
    ev = NotificationEvent(
        id="ne-1",
        tenant_id="t-1",
        event_type="EVALUATION_LOGGED",
        entity_type="quality_error",
        entity_id="qe-1",
        payload={"title": "Defect QE-1", "body": "Please review."},
    )
    user = SimpleNamespace(id="u-1", email="real.user@gmail.com", name="Anumita")
    d_in_app = NotificationDelivery(
        id="d-1",
        tenant_id="t-1",
        notification_event_id="ne-1",
        recipient_user_id="u-1",
        channel="in_app",
        status="pending",
        attempt_count=0,
    )
    d_email = NotificationDelivery(
        id="d-2",
        tenant_id="t-1",
        notification_event_id="ne-1",
        recipient_user_id="u-1",
        channel="email",
        status="pending",
        attempt_count=0,
    )

    session = AsyncMock()
    session.execute.side_effect = [
        SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [d_in_app, d_email])),
        SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [ev])),
        SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [user])),
    ]

    with patch(
        "app.services.email_service.EmailService.send_email",
        new=AsyncMock(return_value=(True, "resend")),
    ) as mock_send:
        await NotificationService.process_deliveries(session)

    assert d_in_app.status == "sent"
    assert d_email.status == "sent"
    mock_send.assert_awaited_once()


@pytest.mark.asyncio
async def test_inbox_worker_processes_ms_graph_event():
    ev = IntegrationEvent(
        id="ie-1",
        source="MICROSOFT_GRAPH",
        payload={"subscriptionId": "sub-1", "changeType": "updated", "resource": "chats/1"},
        status="PENDING",
        subscription_id="sub-1",
        external_event_id="ext-1",
        retry_count=0,
    )
    session = AsyncMock()
    session.execute.side_effect = [
        SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [ev])),
        SimpleNamespace(scalars=lambda: SimpleNamespace(first=lambda: None)),
        SimpleNamespace(scalars=lambda: SimpleNamespace(first=lambda: None)),
    ]

    worker = InboxWorker()
    await worker.process_inbox_queue(session)

    assert ev.status == "PROCESSED"


@pytest.mark.asyncio
async def test_submit_rca_truncates_long_primary_category_and_maps_problem_statement():
    from app.schemas.workflows import RCACreate
    from app.services.workflow_service import WorkflowService

    long_cause = "Control execution departed from PROJECT_MASTER_DOCUMENT (TABLE OF CONTENTS): Security Answer Hinting was not enforced."
    assert len(long_cause) > 100

    schema = RCACreate(
        problemStatement="Finding summary statement",
        primaryCategory=long_cause,
        fiveWhys=[{"step": 1, "question": "Why 1", "answer": "Missing gate"}],
        contributingFactors=[long_cause],
        fishboneCategory="Process",
        recurrenceRisk="4",
    )
    dumped = schema.model_dump(by_alias=True)
    assert dumped["problemStatement"] == "Finding summary statement"

    event = SimpleNamespace(
        id="qe-100",
        tenant_id="t-1",
        project_id="p-1",
    )
    session = AsyncMock()
    session.execute.return_value = SimpleNamespace(scalars=lambda: SimpleNamespace(first=lambda: None))
    session.add = MagicMock()

    audit = SimpleNamespace(record_action=AsyncMock())
    timeline = SimpleNamespace(record_event=AsyncMock())
    svc = WorkflowService(
        event_service=SimpleNamespace(),
        audit_service=audit,
        timeline_service=timeline,
        outbox_service=SimpleNamespace(),
    )

    res = await svc.submit_rca(session=session, event=event, rca_data=dumped, actor_id="u-1")
    assert len(res["primary_category"]) <= 100
    added_rca = session.add.call_args.args[0]
    assert added_rca.problem_statement == "Finding summary statement"
    assert len(added_rca.primary_category) <= 100

