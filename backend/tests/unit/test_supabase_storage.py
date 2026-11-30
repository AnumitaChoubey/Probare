import io
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.core.config import settings
from app.integrations.storage.factory import get_storage_adapter, is_supabase_storage_configured
from app.integrations.storage.minio_adapter import MinIOStorageAdapter
from app.integrations.storage.supabase_adapter import SupabaseStorageAdapter


def test_storage_factory_selection(monkeypatch):
    monkeypatch.setattr(settings, "STORAGE_PROVIDER", "auto")
    monkeypatch.setattr(settings, "SUPABASE_URL", None)
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", None)
    assert is_supabase_storage_configured() is False
    assert isinstance(get_storage_adapter(), MinIOStorageAdapter)

    monkeypatch.setattr(settings, "SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "sb-service-key")
    assert is_supabase_storage_configured() is True
    assert isinstance(get_storage_adapter(), SupabaseStorageAdapter)

    monkeypatch.setattr(settings, "STORAGE_PROVIDER", "minio")
    assert is_supabase_storage_configured() is False
    assert isinstance(get_storage_adapter(), MinIOStorageAdapter)


@pytest.mark.asyncio
async def test_supabase_upload_creates_bucket_and_signs_url(monkeypatch):
    SupabaseStorageAdapter._verified_buckets.clear()
    calls = []

    class DummyResponse:
        def __init__(self, status_code, json_data=None, text=""):
            self.status_code = status_code
            self._json = json_data or {}
            self.text = text

        def json(self):
            return self._json

        def raise_for_status(self):
            if self.status_code >= 400:
                raise RuntimeError(f"HTTP {self.status_code}")

    class DummyClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, **kwargs):
            calls.append(("GET", url, kwargs))
            return DummyResponse(404)

        async def post(self, url, **kwargs):
            calls.append(("POST", url, kwargs))
            if url.endswith("/storage/v1/bucket"):
                return DummyResponse(201, {"name": "qems-evidence"})
            if "/storage/v1/object/sign/" in url:
                return DummyResponse(200, {"signedURL": "/object/sign/qems-evidence/tenant/a/file.pdf?token=abc"})
            return DummyResponse(200, {"Key": "qems-evidence/tenant/a/file.pdf"})

        async def request(self, method, url, **kwargs):
            calls.append((method, url, kwargs))
            return DummyResponse(200)

    monkeypatch.setattr("app.integrations.storage.supabase_adapter.httpx.AsyncClient", DummyClient)

    adapter = SupabaseStorageAdapter(
        supabase_url="https://demo.supabase.co/",
        service_role_key="service-role-secret",
        bucket="qems-evidence",
    )

    uploaded = await adapter.upload_file(io.BytesIO(b"hello-world"), "tenant/a/file.pdf", "application/pdf")
    assert uploaded == "tenant/a/file.pdf"
    assert calls[0][0] == "GET" and calls[0][1].endswith("/storage/v1/bucket/qems-evidence")
    assert calls[1][0] == "POST" and calls[1][1].endswith("/storage/v1/bucket")
    assert calls[2][0] == "POST" and "/storage/v1/object/qems-evidence/tenant/a/file.pdf" in calls[2][1]

    dl_url = await adapter.generate_presigned_url(
        "tenant/a/file.pdf",
        expiration_seconds=600,
        response_content_disposition='attachment; filename="my report.pdf"',
    )
    assert dl_url == "https://demo.supabase.co/storage/v1/object/sign/qems-evidence/tenant/a/file.pdf?token=abc&download=my%20report.pdf"

    inline_url = await adapter.generate_presigned_url("tenant/a/file.pdf", expiration_seconds=600)
    assert inline_url == "https://demo.supabase.co/storage/v1/object/sign/qems-evidence/tenant/a/file.pdf?token=abc"

    deleted = await adapter.delete_file("tenant/a/file.pdf")
    assert deleted is True
    assert calls[-1][0] == "DELETE"


def test_supabase_rejects_publishable_key():
    with pytest.raises(RuntimeError, match="sb_publishable_"):
        SupabaseStorageAdapter(
            supabase_url="https://demo.supabase.co",
            service_role_key="sb_publishable_12345",
            bucket="qems-evidence",
        )
