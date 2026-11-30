from app.core.config import settings
from .adapter import StorageAdapter
from .minio_adapter import MinIOStorageAdapter
from .supabase_adapter import SupabaseStorageAdapter


def is_supabase_storage_configured() -> bool:
    provider = (settings.STORAGE_PROVIDER or "auto").strip().lower()
    has_creds = bool(
        (settings.SUPABASE_URL or "").strip()
        and (settings.SUPABASE_SERVICE_ROLE_KEY or "").strip()
    )
    if provider == "supabase":
        return True
    if provider == "minio":
        return False
    return has_creds


def get_storage_adapter() -> StorageAdapter:
    """Return the configured object storage adapter (Supabase or MinIO fallback)."""
    if is_supabase_storage_configured():
        return SupabaseStorageAdapter()
    return MinIOStorageAdapter()
