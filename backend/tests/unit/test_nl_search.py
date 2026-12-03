from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock
import pytest

from app.integrations.ai.provider import AIAnalysisResult
from app.services.nl_search_service import (
    interpret_nl_search,
    parse_query_deterministic,
    rank_and_filter_events,
)


def test_parse_query_deterministic_extracts_criteria_and_dates():
    fixed_now = datetime(2026, 3, 20, 12, 0, tzinfo=timezone.utc)
    parsed = parse_query_deterministic(
        "high severity wire transfer errors from last 7 days pending rebuttal in Payment Verification SOP-PAY-014",
        today=fixed_now,
        process_areas=["Payment Verification", "Identity Authentication"],
        sops=["SOP-PAY-014", "SOP-KYC-001"],
        teams=["Fraud & Risk"],
    )

    assert parsed["severity"] == "HIGH"
    assert parsed["status"] == "Rebuttal Pending"
    assert parsed["process_area"] == "Payment Verification"
    assert parsed["sop_id"] == "SOP-PAY-014"
    assert parsed["date_from"] == "2026-03-13"
    assert parsed["date_to"] == "2026-03-20"
    assert "wire" in parsed["keywords"]
    assert "transfer" in parsed["keywords"]


def test_rank_and_filter_events_scores_and_filters():
    now = datetime.now(timezone.utc)
    events = [
        {
            "id": "e1",
            "event_number": "QE-10001",
            "title": "SWIFT wire dual approval bypassed",
            "description": "Outbound wire transfer released without secondary review",
            "severity": "CRITICAL",
            "status": "Rebuttal Pending",
            "process_id": "Payment Verification",
            "sop_id": "SOP-PAY-014",
            "team_name": "Claims Operations",
            "owner_name": "QA Manager",
            "employee_name": "Alice",
            "created_at": now - timedelta(days=2),
            "sla_due_at": now - timedelta(hours=2),
        },
        {
            "id": "e2",
            "event_number": "QE-10002",
            "title": "KYC document blurry",
            "description": "Uploaded passport scan unreadable",
            "severity": "MEDIUM",
            "status": "Closed",
            "process_id": "Identity Authentication",
            "sop_id": "SOP-KYC-002",
            "team_name": "Fraud & Risk",
            "owner_name": "QA Auditor",
            "employee_name": "Bob",
            "created_at": now - timedelta(days=20),
            "sla_due_at": now + timedelta(hours=36),
        },
    ]

    parsed = parse_query_deterministic(
        "breached SLA critical wire approval",
        today=now,
        process_areas=["Payment Verification", "Identity Authentication"],
        sops=["SOP-PAY-014", "SOP-KYC-002"],
        teams=["Claims Operations", "Fraud & Risk"],
    )
    ranked = rank_and_filter_events(events, parsed)
    assert [item["id"] for item in ranked] == ["e1"]
    assert ranked[0]["relevance_score"] >= 70
    assert "wire" in ranked[0]["matched_terms"]


@pytest.mark.asyncio
async def test_interpret_nl_search_falls_back_cleanly_when_provider_unavailable():
    session = AsyncMock()
    provider = AsyncMock()
    provider.analyze = AsyncMock(
        return_value=AIAnalysisResult(
            structured_output={},
            provider="gemini",
            model="gemini-2.5-flash",
            error_info="OFFLINE",
        )
    )

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(
            "app.services.nl_search_service.check_capability_gate",
            AsyncMock(return_value=None),
        )
        parsed, used_ai = await interpret_nl_search(
            session=session,
            tenant_id="t1",
            user_id="u1",
            query="critical payment errors today",
            process_areas=["Payment Verification"],
            sops=["SOP-PAY-014"],
            teams=[],
            provider_instance=provider,
        )

    assert used_ai is False
    assert parsed["severity"] == "CRITICAL"
    assert "payment" in parsed["keywords"]
