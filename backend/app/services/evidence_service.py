import uuid
import hashlib
import os
try:
    import magic
except Exception:
    magic = None
from fastapi import UploadFile
from typing import List, Optional
from loguru import logger
from fastapi.exceptions import HTTPException

from app.models.quality import Evidence
from app.repositories.evidence_repository import EvidenceRepository
from app.repositories.quality_event_repository import QualityEventRepository
from app.integrations.storage.adapter import StorageAdapter
from app.services.audit_service import AuditService
from app.services.timeline_service import TimelineService
from sqlalchemy.ext.asyncio import AsyncSession

# Constants
MAX_FILE_SIZE = 25 * 1024 * 1024  # 25 MB (enforced per spec Section 9)
ALLOWED_EXTENSIONS = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".csv": "text/csv",
    ".txt": "text/plain",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".webm": "audio/webm",
}

ALLOWED_MIME_ALIASES = {
    ".png": {"image/png", "image/x-png"},
    ".jpg": {"image/jpeg", "image/jpg", "image/pjpeg"},
    ".jpeg": {"image/jpeg", "image/jpg", "image/pjpeg"},
    ".csv": {"text/csv", "text/plain", "application/csv", "text/x-csv", "application/vnd.ms-excel"},
    ".wav": {"audio/wav", "audio/x-wav", "audio/wave"},
    ".mp3": {"audio/mpeg", "audio/mp3", "audio/x-mpeg", "audio/x-mp3"},
    ".m4a": {"audio/mp4", "audio/x-m4a", "audio/m4a", "video/mp4"},
    ".ogg": {"audio/ogg", "application/ogg"},
    ".webm": {"audio/webm", "video/webm"},
    ".docx": {"application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/zip"},
    ".xlsx": {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/zip"},
    ".doc": {"application/msword", "application/x-ole-storage"},
}

def _detect_signature_mime(header: bytes, ext: str, expected_mime: str) -> Optional[str]:
    if header.startswith(b"%PDF-"):
        return "application/pdf"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if header.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if header.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(header) >= 12 and header[:4] == b"RIFF":
        if header[8:12] == b"WEBP":
            return "image/webp"
        if header[8:12] == b"WAVE":
            return "audio/wav"
    if header.startswith(b"PK\x03\x04"):
        return "application/zip"
    if header.startswith(b"\xd0\xcf\x11\xe0"):
        return "application/msword"
    if header.startswith(b"ID3") or (len(header) >= 2 and header[0] == 0xFF and (header[1] & 0xE0) == 0xE0):
        return "audio/mpeg"
    if header.startswith(b"OggS"):
        return "audio/ogg"
    if header.startswith(b"\x1a\x45\xdf\xa3"):
        return "audio/webm"
    if len(header) >= 8 and header[4:8] == b"ftyp":
        return "audio/mp4"
    if ext in (".csv", ".txt") and b"\x00" not in header:
        return expected_mime
    return None

class EvidenceService:
    def __init__(self, 
                 db: AsyncSession, 
                 storage_adapter: StorageAdapter,
                 evidence_repo: EvidenceRepository,
                 event_repo: QualityEventRepository,
                 audit_service: AuditService,
                 timeline_service: TimelineService):
        self.db = db
        self.storage = storage_adapter
        self.evidence_repo = evidence_repo
        self.event_repo = event_repo
        self.audit_service = audit_service
        self.timeline_service = timeline_service

    def _sanitize_filename(self, filename: str) -> str:
        # Prevent path traversal and null bytes
        if '\0' in filename:
            raise HTTPException(status_code=400, detail="Invalid filename")
        sanitized = os.path.basename(filename)
        return sanitized

    async def _validate_file(self, file: UploadFile) -> (str, int, str):
        # 1. Size Validation (Stream based validation could also be done at the router/middleware level)
        file.file.seek(0, os.SEEK_END)
        size = file.file.tell()
        file.file.seek(0)
        if size > MAX_FILE_SIZE:
            raise HTTPException(status_code=400, detail="File exceeds maximum allowed size")
        if size == 0:
            raise HTTPException(status_code=400, detail="File is empty")

        # 2. Filename sanitization
        original_filename = file.filename or "unknown"
        if "\0" in original_filename:
            raise HTTPException(status_code=400, detail="Invalid filename")
            
        sanitized = self._sanitize_filename(original_filename)

        # 3. Extension allowlist
        ext = os.path.splitext(sanitized)[1].lower()
        if ext not in ALLOWED_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"File type {ext} is not allowed")

        # 4. Content / Signature / Magic-byte inspection
        header_chunk = file.file.read(2048)
        file.file.seek(0)
        
        expected_mime = ALLOWED_EXTENSIONS[ext]
        detected_mime = None
        if magic is not None:
            try:
                detected_mime = magic.from_buffer(header_chunk, mime=True)
            except Exception as e:
                logger.warning(f"libmagic detection failed ({e}); falling back to signature check")
        if not detected_mime:
            detected_mime = _detect_signature_mime(header_chunk, ext, expected_mime)
        if not detected_mime:
            raise HTTPException(status_code=400, detail="Could not determine file type securely")

        # 5. MIME consistency validation (Declared vs Extension vs Magic)
        allowed_mimes = ALLOWED_MIME_ALIASES.get(ext, {expected_mime})
        declared_mime = (file.content_type or "").split(";")[0].strip().lower()

        if declared_mime and declared_mime not in allowed_mimes:
            raise HTTPException(status_code=400, detail="Declared content type does not match file extension")

        if detected_mime not in allowed_mimes:
            raise HTTPException(status_code=400, detail="File content does not match its extension (magic byte mismatch)")

        # 6. SHA-256 Checksum Calculation
        sha256 = hashlib.sha256()
        while chunk := file.file.read(8192):
            sha256.update(chunk)
        file.file.seek(0)
        checksum = sha256.hexdigest()

        return sanitized, size, expected_mime, checksum

    async def upload_evidence(self, 
                              tenant_id: str, 
                              project_id: str, 
                              event_id: str, 
                              user_id: str, 
                              file: UploadFile,
                              title: str,
                              description: Optional[str] = None) -> Evidence:
        
        # Validate Project and Event Authorization
        event = await self.event_repo.get(self.db, event_id, project_id=project_id)
        if not event:
            raise HTTPException(status_code=404, detail="Quality Event not found")

        # Validate file
        sanitized_filename, size, mime_type, checksum = await self._validate_file(file)

        evidence_id = str(uuid.uuid4())
        # Never use the client filename to construct the object storage key
        object_key = f"tenant/{tenant_id}/project/{project_id}/event/{event_id}/evidence/{evidence_id}/blob"

        # Upload to Storage
        try:
            await self.storage.upload_file(file.file, object_key, mime_type, metadata={"checksum": checksum})
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Failed to upload file to storage: {e}")
            raise HTTPException(status_code=500, detail=f"Storage upload failed: {str(e)[:180]}")

        # Persist DB Record
        try:
            evidence = Evidence(
                id=evidence_id,
                tenant_id=tenant_id,
                project_id=project_id,
                quality_event_id=event_id,
                title=title,
                file_name=sanitized_filename,
                file_size=size,  # Integer, not str
                mime_type=mime_type,
                storage_path=object_key,
                storage_key=object_key,  # Both populated for transition period
                uploaded_by_id=user_id,
                description=description,
                checksum=checksum,
                status="active"
            )
            self.db.add(evidence)
            
            # Flush is necessary to ensure it's in the session before audit log
            await self.db.flush()

            # Create Timeline and Audit Events
            await self.timeline_service.record_event(
                session=self.db,
                quality_event_id=event_id,
                project_id=project_id,
                tenant_id=tenant_id,
                event_type="EVIDENCE_UPLOADED",
                description=f"Uploaded evidence: {sanitized_filename}",
                actor_id=user_id
            )

            await self.audit_service.record_action(
                session=self.db,
                tenant_id=tenant_id,
                project_id=project_id,
                entity_type="Evidence",
                entity_id=evidence_id,
                action="CREATE",
                actor_id=user_id,
                new_value={
                    "file_name": sanitized_filename,
                    "mime_type": mime_type,
                    "size": size,
                    "checksum": checksum
                }
            )
            
            await self.db.commit()
            return evidence

        except Exception as db_err:
            logger.error(f"Failed to persist Evidence DB record: {db_err}")
            await self.db.rollback()
            # Object upload succeeded but DB failed. Attempt cleanup.
            try:
                await self.storage.delete_file(object_key)
            except Exception as cleanup_err:
                logger.error(f"Orphaned object in storage! Key: {object_key}. Error: {cleanup_err}")
                # Future: Could insert an OutboxEvent (with a new DB session) to guarantee cleanup later.
            raise HTTPException(status_code=500, detail="Failed to save evidence metadata")

    async def get_evidence_list(self, project_id: str, event_id: str) -> List[Evidence]:
        return await self.evidence_repo.get_all_by_event_and_project(self.db, event_id, project_id)
        
    async def get_evidence(self, project_id: str, event_id: str, evidence_id: str) -> Evidence:
        evidence = await self.evidence_repo.get_by_event_and_project(self.db, evidence_id, event_id, project_id)
        if not evidence:
            raise HTTPException(status_code=404, detail="Evidence not found")
        return evidence

    async def get_download_url(self, project_id: str, event_id: str, evidence_id: str, inline: bool = False) -> str:
        evidence = await self.get_evidence(project_id, event_id, evidence_id)
        content_disposition = None if inline else f'attachment; filename="{evidence.file_name}"'
        url = await self.storage.generate_presigned_url(
            evidence.storage_path, 
            expiration_seconds=3600,
            response_content_disposition=content_disposition
        )
        return url

    async def delete_evidence(self, tenant_id: str, project_id: str, event_id: str, evidence_id: str, user_id: str):
        evidence = await self.get_evidence(project_id, event_id, evidence_id)
        
        if evidence.status == "soft_deleted":
            raise HTTPException(status_code=410, detail="Evidence already deleted")
        
        from datetime import datetime, timezone
        # Soft delete ONLY — file stays in storage, access log is preserved (spec Section 9)
        try:
            evidence.status = "soft_deleted"
            evidence.soft_deleted_at = datetime.now(timezone.utc)
            evidence.soft_deleted_by = user_id
            
            await self.timeline_service.record_event(
                session=self.db,
                quality_event_id=event_id,
                project_id=project_id,
                tenant_id=tenant_id,
                event_type="EVIDENCE_DELETED",
                description=f"Soft-deleted evidence: {evidence.file_name}",
                actor_id=user_id
            )

            await self.audit_service.record_action(
                session=self.db,
                tenant_id=tenant_id,
                project_id=project_id,
                entity_type="Evidence",
                entity_id=evidence_id,
                action="SOFT_DELETE",
                actor_id=user_id,
                old_value={"status": "active"},
                new_value={"status": "soft_deleted", "soft_deleted_at": evidence.soft_deleted_at.isoformat()}
            )
            
            await self.db.commit()
        except Exception as e:
            logger.error(f"Failed to soft-delete Evidence: {e}")
            await self.db.rollback()
            raise HTTPException(status_code=500, detail="Could not delete evidence")
