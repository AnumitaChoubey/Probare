from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.api.v1.routers.calibrations import _format_session_code, next_calibration_code
from app.models.calibration import CalibrationSession


def _mock_result(values):
    return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: values))


@pytest.mark.asyncio
async def test_next_calibration_code():
    s_empty = AsyncMock()
    s_empty.execute.return_value = _mock_result([])
    assert await next_calibration_code(s_empty) == "CAL-10001"

    s_existing = AsyncMock()
    s_existing.execute.return_value = _mock_result(["CAL-10001", "CAL-10008", None])
    assert await next_calibration_code(s_existing) == "CAL-10009"


def test_format_session_code():
    sess = CalibrationSession(
        id="a49981b7-20c0-43fb-9215-c49857f8a486",
        tenant_id="t1",
        project_id="p1",
        title="Wire Check",
        scheduled_date=datetime.now(timezone.utc),
        process_id="Payment Verification",
        status="Scheduled",
    )
    assert _format_session_code(sess) == "CAL-A4998"
    sess.session_code = "CAL-10002"
    assert _format_session_code(sess) == "CAL-10002"
