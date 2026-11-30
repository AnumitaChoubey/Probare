from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.api.v1.routers.projects import (
    _format_project_code,
    _merge_taxonomy,
    next_project_code,
)
from app.models.core import Project


def _mock_result(values):
    return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: values))


@pytest.mark.asyncio
async def test_next_project_code():
    s_empty = AsyncMock()
    s_empty.execute.return_value = _mock_result([])
    assert await next_project_code(s_empty) == "PRJ-10001"

    s_existing = AsyncMock()
    s_existing.execute.return_value = _mock_result(["PRJ-10001", "PRJ-10004", None])
    assert await next_project_code(s_existing) == "PRJ-10005"


def test_format_and_merge_taxonomy():
    p1 = Project(id="6ed4174f-2b89-40f6-b93c-325f280c25ca", tenant_id="t1", name="Demo")
    assert _format_project_code(p1) == "PRJ-6ED41"
    p1.project_code = "PRJ-10001"
    assert _format_project_code(p1) == "PRJ-10001"

    merged = _merge_taxonomy(None, {"teams": ["Ops", "Compliance"]})
    assert merged["teams"] == ["Ops", "Compliance"]
    assert "Payment Verification" in merged["processes"]
