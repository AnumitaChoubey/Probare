from typing import List, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, Path, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_permissions, require_project_access
from app.core.config import settings
from app.core.database import get_db
from app.schemas.auth import AuthContext
from app.services.audit_service import AuditService
from app.services.quality_event_service import QualityEventService
from app.services.rag_service import RagService

router = APIRouter(prefix="/projects/{project_id}/rag", tags=["RAG Policy Advisor"])

SOP_MANAGER_ROLES = {"QA Manager", "System Administrator"}


def _require_sop_manager(auth: AuthContext) -> None:
    if not any(r in SOP_MANAGER_ROLES for r in (auth.roles or [])):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only QA Manager or System Administrator can upload or delete project SOP documents.",
        )


class RagDocumentResponse(BaseModel):
    id: str
    project_id: str
    title: str
    sop_code: Optional[str] = None
    file_name: str
    mime_type: str
    file_size: int
    chunk_count: int
    total_tokens_estimate: int
    embedding_model: str
    status: str
    created_at: str


class RagAdviseRequest(BaseModel):
    event_id: str = Field(..., min_length=1)
    custom_question: Optional[str] = Field(None, max_length=500)


@router.get(
    "/documents",
    response_model=List[RagDocumentResponse],
    dependencies=[Depends(require_permissions(["VIEW_QUALITY_EVENT"]))],
)
async def list_rag_documents(
    project_id: str = Path(...),
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    docs = await RagService.list_documents(
        session=db,
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
    )
    return [
        RagDocumentResponse(
            id=d.id,
            project_id=d.project_id,
            title=d.title,
            sop_code=d.sop_code,
            file_name=d.file_name,
            mime_type=d.mime_type,
            file_size=d.file_size,
            chunk_count=d.chunk_count,
            total_tokens_estimate=d.total_tokens_estimate,
            embedding_model=d.embedding_model,
            status=d.status,
            created_at=d.created_at.isoformat() if d.created_at else "",
        )
        for d in docs
    ]


@router.post("/documents", response_model=RagDocumentResponse, status_code=status.HTTP_201_CREATED)
async def upload_rag_document(
    project_id: str = Path(...),
    file: UploadFile = File(...),
    title: Optional[str] = Form(None),
    sop_code: Optional[str] = Form(None),
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    _require_sop_manager(auth)
    doc = await RagService.ingest_document(
        session=db,
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
        user_id=auth.qems_user_id,
        file=file,
        title=title,
        sop_code=sop_code,
    )
    await AuditService().record_action(
        session=db,
        entity_type="RagDocument",
        entity_id=doc.id,
        action="CREATE",
        actor_id=auth.qems_user_id,
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
        new_value={
            "title": doc.title,
            "sop_code": doc.sop_code,
            "chunk_count": doc.chunk_count,
        },
    )
    await db.commit()
    return RagDocumentResponse(
        id=doc.id,
        project_id=doc.project_id,
        title=doc.title,
        sop_code=doc.sop_code,
        file_name=doc.file_name,
        mime_type=doc.mime_type,
        file_size=doc.file_size,
        chunk_count=doc.chunk_count,
        total_tokens_estimate=doc.total_tokens_estimate,
        embedding_model=doc.embedding_model,
        status=doc.status,
        created_at=doc.created_at.isoformat() if doc.created_at else "",
    )


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_rag_document(
    project_id: str = Path(...),
    document_id: str = Path(...),
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    _require_sop_manager(auth)
    await RagService.delete_document(
        session=db,
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
        document_id=document_id,
    )
    await AuditService().record_action(
        session=db,
        entity_type="RagDocument",
        entity_id=document_id,
        action="DELETE",
        actor_id=auth.qems_user_id,
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
    )
    await db.commit()
    return None


@router.post(
    "/advise",
    dependencies=[Depends(require_permissions(["VIEW_QUALITY_EVENT"]))],
)
async def advise_quality_event_from_sop(
    req: RagAdviseRequest,
    project_id: str = Path(...),
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    event = await QualityEventService().get_event(
        session=db,
        event_id=req.event_id,
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
        auth_context=auth,
    )
    if not event:
        raise HTTPException(status_code=404, detail="Quality Event not found in this project.")

    provider = None
    if getattr(settings, "AI_PROVIDER", "mock").lower() == "gemini" and getattr(settings, "AI_API_KEY", None):
        from app.integrations.ai.gemini_provider import GeminiProvider
        provider = GeminiProvider()

    result = await RagService.advise_for_event(
        session=db,
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
        user_id=auth.qems_user_id,
        event=event,
        provider_instance=provider,
        custom_question=req.custom_question,
    )
    await db.commit()
    return result
