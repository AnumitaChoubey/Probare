import re
from typing import BinaryIO, Dict, Optional
from urllib.parse import quote

import httpx
from loguru import logger

from app.core.config import settings
from .adapter import StorageAdapter


class SupabaseStorageAdapter(StorageAdapter):
    """Async Supabase Storage adapter using the Storage REST API."""

    _verified_buckets: set[tuple[str, str]] = set()

    def __init__(
        self,
        supabase_url: Optional[str] = None,
        service_role_key: Optional[str] = None,
        bucket: Optional[str] = None,
    ):
        raw_url = (supabase_url or settings.SUPABASE_URL or "").strip().rstrip("/")
        raw_key = (service_role_key or settings.SUPABASE_SERVICE_ROLE_KEY or "").strip()
        raw_bucket = (
            bucket
            or settings.SUPABASE_STORAGE_BUCKET
            or settings.STORAGE_BUCKET
            or "qems-evidence"
        ).strip().strip("/")

        if not raw_url or not raw_key:
            raise RuntimeError(
                "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured for Supabase Storage."
            )
        if raw_key.startswith("sb_publishable_"):
            raise RuntimeError(
                "SUPABASE_SERVICE_ROLE_KEY is a public 'sb_publishable_' key. Use your Supabase Secret key ('sb_secret_...') or legacy 'service_role' key instead."
            )

        self.supabase_url = raw_url
        self.service_key = raw_key
        self.bucket = raw_bucket

    def _headers(self, extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self.service_key}",
            "apikey": self.service_key,
        }
        if extra:
            headers.update(extra)
        return headers

    def _encode_path(self, object_name: str) -> str:
        clean_name = object_name.lstrip("/")
        return quote(clean_name, safe="/")

    async def _ensure_bucket_exists(self, client: httpx.AsyncClient) -> None:
        cache_key = (self.supabase_url, self.bucket)
        if cache_key in self._verified_buckets:
            return

        bucket_url = f"{self.supabase_url}/storage/v1/bucket/{quote(self.bucket, safe='')}"
        resp = await client.get(bucket_url, headers=self._headers())
        if resp.status_code == 200:
            self._verified_buckets.add(cache_key)
            return

        if resp.status_code in (400, 404):
            logger.info(f"Supabase bucket '{self.bucket}' not found. Creating private bucket...")
            create_url = f"{self.supabase_url}/storage/v1/bucket"
            create_resp = await client.post(
                create_url,
                headers=self._headers({"Content-Type": "application/json"}),
                json={
                    "id": self.bucket,
                    "name": self.bucket,
                    "public": False,
                    "file_size_limit": 26214400,
                },
            )
            if create_resp.status_code in (200, 201, 409):
                self._verified_buckets.add(cache_key)
                return
            logger.error(
                f"Failed to create Supabase bucket '{self.bucket}' ({create_resp.status_code}): {create_resp.text}"
            )
            create_resp.raise_for_status()

        resp.raise_for_status()

    async def upload_file(
        self,
        file_obj: BinaryIO,
        object_name: str,
        content_type: str,
        metadata: Optional[Dict[str, str]] = None,
    ) -> str:
        clean_name = object_name.lstrip("/")
        if hasattr(file_obj, "seek"):
            file_obj.seek(0)
        payload = file_obj.read()

        encoded_path = self._encode_path(clean_name)
        upload_url = f"{self.supabase_url}/storage/v1/object/{quote(self.bucket, safe='')}/{encoded_path}"

        async with httpx.AsyncClient(timeout=60.0) as client:
            await self._ensure_bucket_exists(client)
            headers = self._headers(
                {
                    "Content-Type": content_type or "application/octet-stream",
                    "x-upsert": "true",
                }
            )
            logger.debug(f"Uploading object {clean_name} to Supabase bucket '{self.bucket}'")
            resp = await client.post(upload_url, headers=headers, content=payload)
            if resp.status_code not in (200, 201):
                logger.error(f"Supabase upload failed ({resp.status_code}): {resp.text}")
                resp.raise_for_status()

        return clean_name

    async def delete_file(self, object_name: str) -> bool:
        clean_name = object_name.lstrip("/")
        delete_url = f"{self.supabase_url}/storage/v1/object/{quote(self.bucket, safe='')}"

        async with httpx.AsyncClient(timeout=30.0) as client:
            logger.debug(f"Deleting object {clean_name} from Supabase bucket '{self.bucket}'")
            resp = await client.request(
                "DELETE",
                delete_url,
                headers=self._headers({"Content-Type": "application/json"}),
                json={"prefixes": [clean_name]},
            )
            if resp.status_code not in (200, 204, 404):
                logger.error(f"Supabase delete failed ({resp.status_code}): {resp.text}")
                resp.raise_for_status()

        return True

    async def generate_presigned_url(
        self,
        object_name: str,
        expiration_seconds: int = 3600,
        response_content_disposition: Optional[str] = None,
    ) -> str:
        clean_name = object_name.lstrip("/")
        encoded_path = self._encode_path(clean_name)
        sign_url = f"{self.supabase_url}/storage/v1/object/sign/{quote(self.bucket, safe='')}/{encoded_path}"

        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                sign_url,
                headers=self._headers({"Content-Type": "application/json"}),
                json={"expiresIn": int(expiration_seconds)},
            )
            if resp.status_code != 200:
                logger.error(f"Supabase sign failed ({resp.status_code}): {resp.text}")
                resp.raise_for_status()
            data = resp.json()

        signed_path = data.get("signedURL") or data.get("signedUrl") or ""
        if not signed_path:
            raise RuntimeError("Supabase Storage did not return a signedURL")

        if signed_path.startswith("http://") or signed_path.startswith("https://"):
            full_url = signed_path
        elif signed_path.startswith("/storage/v1/"):
            full_url = f"{self.supabase_url}{signed_path}"
        else:
            suffix = signed_path if signed_path.startswith("/") else f"/{signed_path}"
            full_url = f"{self.supabase_url}/storage/v1{suffix}"

        if response_content_disposition and "attachment" in response_content_disposition.lower():
            match = re.search(r'filename="?([^";]+)"?', response_content_disposition)
            sep = "&" if "?" in full_url else "?"
            if match:
                full_url = f"{full_url}{sep}download={quote(match.group(1))}"
            else:
                full_url = f"{full_url}{sep}download="

        return full_url
