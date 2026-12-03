import hashlib
import io
import logging
import math
import os
import re
import uuid
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
from fastapi import HTTPException, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.core.config import settings
from app.integrations.ai.provider import AIAnalysisRequest
from app.models.rag import RagChunk, RagDocument
from app.services.ai_capability_service import (
    AIUnavailableError,
    check_capability_gate,
    log_invocation,
)

logger = logging.getLogger(__name__)

ALLOWED_RAG_EXTENSIONS = {".pdf", ".docx", ".txt", ".md", ".csv"}
MAX_RAG_FILE_SIZE = 25 * 1024 * 1024
DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001"
FALLBACK_EMBEDDING_MODEL = "text-embedding-004"

_QUERY_STOPWORDS = frozenset({
    "the", "and", "for", "with", "that", "this", "from", "into", "when", "what",
    "where", "which", "have", "has", "had", "was", "were", "are", "not", "but",
    "can", "will", "should", "must", "only", "during", "under", "about", "error",
})


def estimate_tokens(text: str) -> int:
    words = len((text or "").split())
    return max(1, int(round(words * 1.33))) if words else 0


def _local_hash_embedding(text: str, dim: int = 256) -> List[float]:
    """Deterministic unit vector fallback using token + character trigram hashing."""
    vec = [0.0] * dim
    tokens = re.findall(r"[a-z0-9][a-z0-9\-_]{1,}", (text or "").lower())
    if not tokens:
        return vec
    for tok in tokens:
        idx = int(hashlib.sha256(tok.encode("utf-8")).hexdigest(), 16) % dim
        vec[idx] += 1.0
        if len(tok) >= 4:
            for i in range(len(tok) - 2):
                tri = tok[i : i + 3]
                t_idx = int(hashlib.sha256(tri.encode("utf-8")).hexdigest(), 16) % dim
                vec[t_idx] += 0.35
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def cosine_similarity(vec_a: List[float], vec_b: List[float]) -> float:
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    na = math.sqrt(sum(a * a for a in vec_a))
    nb = math.sqrt(sum(b * b for b in vec_b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (na * nb)))


def extract_pages_from_bytes(filename: str, data: bytes) -> List[Tuple[int, str]]:
    """Extract ordered (page_number, text) tuples from PDF, DOCX, TXT, MD, or CSV."""
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in ALLOWED_RAG_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported SOP document type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_RAG_EXTENSIONS))}",
        )

    if ext == ".pdf":
        try:
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(data))
            pages: List[Tuple[int, str]] = []
            for idx, page in enumerate(reader.pages, start=1):
                txt = (page.extract_text() or "").strip()
                if txt:
                    pages.append((idx, txt))
            if not pages:
                raise HTTPException(status_code=400, detail="PDF contains no extractable text.")
            return pages
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Could not parse PDF: {exc}")

    if ext == ".docx":
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                xml_bytes = zf.read("word/document.xml")
            root = ET.fromstring(xml_bytes)
            paragraphs: List[str] = []
            for p_elem in root.iter():
                if p_elem.tag.endswith("}p"):
                    texts = [
                        t.text
                        for t in p_elem.iter()
                        if t.tag.endswith("}t") and t.text
                    ]
                    line = "".join(texts).strip()
                    if line:
                        paragraphs.append(line)
            combined = "\n".join(paragraphs).strip()
            if not combined:
                raise HTTPException(status_code=400, detail="DOCX contains no extractable text.")
            return [(1, combined)]
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Could not parse DOCX: {exc}")

    text = data.decode("utf-8", errors="replace").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Document is empty.")
    return [(1, text)]


def _looks_like_heading(line: str) -> Optional[str]:
    clean = (line or "").strip()
    if not clean or len(clean) > 110:
        return None
    if clean.startswith("#"):
        return clean.lstrip("#").strip()
    if re.match(r"^(?:SOP[-_][A-Z0-9\-]+|Section\s+\d+(?:\.\d+)*|Clause\s+\d+(?:\.\d+)*|\d+(?:\.\d+){0,2}[.)]\s+[A-Z])", clean, re.IGNORECASE):
        return clean
    if clean.isupper() and 2 <= len(clean.split()) <= 10:
        return clean.title()
    return None


def chunk_extracted_pages(
    pages: List[Tuple[int, str]],
    *,
    target_words: int = 280,
    overlap_words: int = 50,
) -> List[Dict[str, Any]]:
    """Split extracted pages into overlapping section-aware policy chunks."""
    chunks: List[Dict[str, Any]] = []
    current_section = "General Policy"
    chunk_index = 0

    for page_num, page_text in pages:
        lines = [ln.strip() for ln in page_text.splitlines() if ln.strip()]
        buffer_words: List[str] = []

        def _flush_buffer():
            nonlocal chunk_index, buffer_words
            if not buffer_words:
                return
            content = " ".join(buffer_words).strip()
            if content:
                chunks.append({
                    "chunk_index": chunk_index,
                    "section_title": current_section,
                    "page_number": page_num,
                    "content": content,
                    "token_estimate": estimate_tokens(content),
                })
                chunk_index += 1
            buffer_words = buffer_words[-overlap_words:] if len(buffer_words) > overlap_words else []

        for line in lines:
            heading = _looks_like_heading(line)
            if heading:
                if len(buffer_words) >= 60:
                    _flush_buffer()
                    buffer_words = []
                current_section = heading[:250]

            words = line.split()
            buffer_words.extend(words)
            while len(buffer_words) >= target_words:
                slice_words = buffer_words[:target_words]
                content = " ".join(slice_words).strip()
                chunks.append({
                    "chunk_index": chunk_index,
                    "section_title": current_section,
                    "page_number": page_num,
                    "content": content,
                    "token_estimate": estimate_tokens(content),
                })
                chunk_index += 1
                step = max(1, target_words - overlap_words)
                buffer_words = buffer_words[step:]

        if buffer_words:
            content = " ".join(buffer_words).strip()
            if content:
                chunks.append({
                    "chunk_index": chunk_index,
                    "section_title": current_section,
                    "page_number": page_num,
                    "content": content,
                    "token_estimate": estimate_tokens(content),
                })
                chunk_index += 1

    return chunks


async def generate_embeddings(texts: List[str]) -> Tuple[List[List[float]], str]:
    """Generate embeddings via Gemini REST API when configured, else local hash vectors."""
    if not texts:
        return [], "none"

    api_key = (settings.AI_API_KEY or "").strip()
    if settings.AI_PROVIDER.lower() == "gemini" and api_key.startswith("AIza"):
        for model_name in (DEFAULT_EMBEDDING_MODEL, FALLBACK_EMBEDDING_MODEL):
            try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:batchEmbedContents?key={api_key}"
                requests_payload = [
                    {
                        "model": f"models/{model_name}",
                        "content": {"parts": [{"text": t[:6000]}]},
                    }
                    for t in texts
                ]
                async with httpx.AsyncClient(timeout=25.0) as client:
                    resp = await client.post(url, json={"requests": requests_payload})
                    if resp.status_code == 404:
                        continue
                    resp.raise_for_status()
                    data = resp.json()
                embeddings_raw = data.get("embeddings") or []
                vectors = [item.get("values") for item in embeddings_raw if isinstance(item, dict) and item.get("values")]
                if len(vectors) == len(texts):
                    return vectors, model_name
            except Exception as exc:
                logger.warning(f"Gemini embedding '{model_name}' failed ({exc}); falling back.")

    return [_local_hash_embedding(t) for t in texts], "local-hash-256"


class RagService:
    """Project-scoped RAG document indexer and grounded RCA/CAPA advisor."""

    @staticmethod
    async def ensure_tables(session: AsyncSession) -> None:
        """Idempotently create rag_documents and rag_chunks if Alembic hasn't been run."""
        def _create_sync(sync_conn):
            RagDocument.__table__.create(bind=sync_conn, checkfirst=True)
            RagChunk.__table__.create(bind=sync_conn, checkfirst=True)

        conn = await session.connection()
        await conn.run_sync(_create_sync)

    @classmethod
    async def ingest_document(
        cls,
        *,
        session: AsyncSession,
        tenant_id: str,
        project_id: str,
        user_id: str,
        file: UploadFile,
        title: Optional[str] = None,
        sop_code: Optional[str] = None,
    ) -> RagDocument:
        await cls.ensure_tables(session)
        original_name = os.path.basename((file.filename or "sop_document.txt").strip())
        if "\0" in original_name:
            raise HTTPException(status_code=400, detail="Invalid filename.")

        data = await file.read()
        if not data:
            raise HTTPException(status_code=400, detail="Uploaded document is empty.")
        if len(data) > MAX_RAG_FILE_SIZE:
            raise HTTPException(status_code=400, detail="Document exceeds 25 MB limit.")

        pages = extract_pages_from_bytes(original_name, data)
        chunks = chunk_extracted_pages(pages)
        if not chunks:
            raise HTTPException(status_code=400, detail="Could not extract indexable clauses from document.")

        checksum = hashlib.sha256(data).hexdigest()
        doc_id = str(uuid.uuid4())
        clean_title = (title or "").strip() or os.path.splitext(original_name)[0]
        clean_sop = (sop_code or "").strip() or None

        # Best-effort archival of raw file to configured object storage
        storage_key: Optional[str] = None
        try:
            from app.integrations.storage.factory import get_storage_adapter
            storage = get_storage_adapter()
            storage_key = f"tenant/{tenant_id}/project/{project_id}/rag/{doc_id}/{original_name}"
            await storage.upload_file(
                io.BytesIO(data),
                storage_key,
                file.content_type or "application/octet-stream",
                metadata={"checksum": checksum},
            )
        except Exception as storage_err:
            logger.info(f"RAG raw storage upload skipped ({storage_err}); indexed chunks remain active.")
            storage_key = None

        chunk_texts = [
            f"{clean_title} {clean_sop or ''} {c['section_title']} {c['content']}".strip()
            for c in chunks
        ]
        # Batch embed up to 50 chunks per API call
        all_vectors: List[List[float]] = []
        used_model = "local-hash-256"
        for i in range(0, len(chunk_texts), 50):
            vecs, used_model = await generate_embeddings(chunk_texts[i : i + 50])
            all_vectors.extend(vecs)

        total_tokens = sum(c["token_estimate"] for c in chunks)
        doc = RagDocument(
            id=doc_id,
            tenant_id=tenant_id,
            project_id=project_id,
            title=clean_title,
            sop_code=clean_sop,
            file_name=original_name,
            mime_type=file.content_type or "application/octet-stream",
            file_size=len(data),
            checksum=checksum,
            storage_key=storage_key,
            uploaded_by_id=user_id,
            chunk_count=len(chunks),
            total_tokens_estimate=total_tokens,
            embedding_model=used_model,
            status="indexed",
            indexed_at=datetime.now(timezone.utc),
        )
        session.add(doc)
        await session.flush()

        for c, vec in zip(chunks, all_vectors):
            session.add(
                RagChunk(
                    id=str(uuid.uuid4()),
                    tenant_id=tenant_id,
                    project_id=project_id,
                    document_id=doc.id,
                    chunk_index=c["chunk_index"],
                    section_title=c["section_title"],
                    page_number=c["page_number"],
                    content=c["content"],
                    token_estimate=c["token_estimate"],
                    embedding=vec,
                )
            )

        await session.flush()
        return doc

    @classmethod
    async def list_documents(
        cls,
        *,
        session: AsyncSession,
        tenant_id: str,
        project_id: str,
    ) -> List[RagDocument]:
        await cls.ensure_tables(session)
        stmt = (
            select(RagDocument)
            .filter_by(tenant_id=tenant_id, project_id=project_id)
            .order_by(RagDocument.created_at.desc())
        )
        return list((await session.execute(stmt)).scalars().all())

    @classmethod
    async def delete_document(
        cls,
        *,
        session: AsyncSession,
        tenant_id: str,
        project_id: str,
        document_id: str,
    ) -> None:
        await cls.ensure_tables(session)
        doc = (
            await session.execute(
                select(RagDocument).filter_by(
                    id=document_id, tenant_id=tenant_id, project_id=project_id
                )
            )
        ).scalars().first()
        if not doc:
            raise HTTPException(status_code=404, detail="SOP document not found in this project.")

        if doc.storage_key:
            try:
                from app.integrations.storage.factory import get_storage_adapter
                await get_storage_adapter().delete_file(doc.storage_key)
            except Exception:
                pass

        await session.delete(doc)
        await session.flush()

    @classmethod
    async def retrieve_relevant_chunks(
        cls,
        *,
        session: AsyncSession,
        tenant_id: str,
        project_id: str,
        query_text: str,
        sop_id: Optional[str] = None,
        top_k: int = 5,
    ) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
        await cls.ensure_tables(session)
        rows = (
            await session.execute(
                select(RagChunk, RagDocument)
                .join(RagDocument, RagChunk.document_id == RagDocument.id)
                .filter(
                    RagChunk.tenant_id == tenant_id,
                    RagChunk.project_id == project_id,
                )
            )
        ).all()

        if not rows:
            return [], {
                "total_project_documents": 0,
                "total_project_chunks": 0,
                "retrieved_chunks": 0,
                "full_corpus_tokens_estimate": 0,
                "retrieved_tokens_estimate": 0,
                "token_savings_pct": 0.0,
            }

        # Embed query using same strategy; compute hash vector alongside for mixed-model safety
        query_vecs, _ = await generate_embeddings([query_text])
        query_vec = query_vecs[0] if query_vecs else _local_hash_embedding(query_text)
        query_hash_vec = _local_hash_embedding(query_text)

        query_terms = {
            t for t in re.findall(r"[a-z0-9][a-z0-9\-_]{2,}", (query_text or "").lower())
            if t not in _QUERY_STOPWORDS
        }
        sop_low = (sop_id or "").strip().lower()

        scored_items: List[Tuple[float, Dict[str, Any]]] = []
        full_tokens = 0
        doc_ids = set()

        for chunk, doc in rows:
            doc_ids.add(doc.id)
            full_tokens += int(chunk.token_estimate or estimate_tokens(chunk.content))
            chunk_vec = chunk.embedding if isinstance(chunk.embedding, list) else []

            if len(chunk_vec) == len(query_vec):
                vec_sim = cosine_similarity(query_vec, chunk_vec)
            else:
                vec_sim = cosine_similarity(query_hash_vec, _local_hash_embedding(chunk.content))

            haystack = f"{doc.title} {doc.sop_code or ''} {chunk.section_title or ''} {chunk.content}".lower()
            kw_hits = sum(1 for t in query_terms if t in haystack)
            kw_score = (kw_hits / max(len(query_terms), 1)) if query_terms else 0.0

            sop_boost = 0.0
            if sop_low and sop_low in f"{doc.sop_code or ''} {doc.title} {chunk.content}".lower():
                sop_boost = 0.20

            hybrid_score = min(1.0, 0.60 * vec_sim + 0.30 * kw_score + sop_boost)
            scored_items.append(
                (
                    hybrid_score,
                    {
                        "chunk_id": chunk.id,
                        "document_id": doc.id,
                        "document_title": doc.title,
                        "sop_code": doc.sop_code,
                        "section_title": chunk.section_title,
                        "page_number": chunk.page_number,
                        "content": chunk.content,
                        "token_estimate": chunk.token_estimate,
                        "relevance_score": round(hybrid_score * 100, 1),
                    },
                )
            )

        scored_items.sort(key=lambda pair: pair[0], reverse=True)
        selected = [item for _, item in scored_items[: max(1, top_k)]]
        retrieved_tokens = sum(int(item["token_estimate"]) for item in selected)
        savings_pct = (
            round(max(0.0, (1.0 - (retrieved_tokens / max(full_tokens, 1))) * 100.0), 1)
            if full_tokens > 0
            else 0.0
        )

        metrics = {
            "total_project_documents": len(doc_ids),
            "total_project_chunks": len(rows),
            "retrieved_chunks": len(selected),
            "full_corpus_tokens_estimate": full_tokens,
            "retrieved_tokens_estimate": retrieved_tokens,
            "token_savings_pct": savings_pct,
        }
        return selected, metrics

    @classmethod
    async def advise_for_event(
        cls,
        *,
        session: AsyncSession,
        tenant_id: str,
        project_id: str,
        user_id: str,
        event: Any,
        provider_instance: Any = None,
        custom_question: Optional[str] = None,
    ) -> Dict[str, Any]:
        query_parts = [
            getattr(event, "title", "") or "",
            getattr(event, "description", "") or "",
            getattr(event, "process_id", "") or "",
            getattr(event, "error_type_id", "") or "",
            getattr(event, "sop_id", "") or "",
            getattr(event, "expected_outcome", "") or "",
            getattr(event, "actual_outcome", "") or "",
            custom_question or "",
        ]
        retrieval_query = " ".join(p for p in query_parts if p).strip()

        clauses, metrics = await cls.retrieve_relevant_chunks(
            session=session,
            tenant_id=tenant_id,
            project_id=project_id,
            query_text=retrieval_query,
            sop_id=getattr(event, "sop_id", None),
            top_k=5,
        )

        if not clauses:
            return {
                "event_id": event.id,
                "event_number": getattr(event, "event_number", None) or event.id,
                "grounded": False,
                "used_ai": False,
                "summary": (
                    "No SOP or requirement documents are indexed for this project yet. "
                    "Ask a QA Manager or System Administrator to upload project SOP documents "
                    "so recommendations can be grounded in official policies."
                ),
                "probable_root_causes": [],
                "fishbone_category": "Process Gap",
                "recommended_five_whys": [],
                "corrective_actions": [],
                "preventive_solutions": [],
                "policy_gap_notes": "",
                "citations": [],
                "rag_metrics": metrics,
            }

        citations = [
            {
                "document_id": c["document_id"],
                "document_title": c["document_title"],
                "sop_code": c["sop_code"],
                "section_title": c["section_title"],
                "page_number": c["page_number"],
                "relevance_score": c["relevance_score"],
                "excerpt": c["content"][:420] + ("..." if len(c["content"]) > 420 else ""),
            }
            for c in clauses
        ]

        clauses_text = "\n\n".join(
            f"[Clause {idx}] Document: {c['document_title']} "
            f"(SOP: {c['sop_code'] or 'N/A'} | Section: {c['section_title']} | Page: {c['page_number']})\n"
            f"{c['content']}"
            for idx, c in enumerate(clauses, start=1)
        )
        event_context_str = (
            f"Event Number: {getattr(event, 'event_number', event.id)}\n"
            f"Title: {getattr(event, 'title', '')}\n"
            f"Severity: {getattr(event, 'severity', '')}\n"
            f"Process Area: {getattr(event, 'process_id', '')}\n"
            f"Error Type: {getattr(event, 'error_type_id', '')}\n"
            f"SOP ID: {getattr(event, 'sop_id', '')}\n"
            f"Description: {(getattr(event, 'description', '') or '')[:1000]}\n"
            f"Expected Outcome: {getattr(event, 'expected_outcome', '') or 'N/A'}\n"
            f"Actual Outcome: {getattr(event, 'actual_outcome', '') or 'N/A'}"
        )

        ai_output: Optional[Dict[str, Any]] = None
        used_ai = False
        if provider_instance:
            try:
                await check_capability_gate(session, tenant_id, "rca_extraction")
                req = AIAnalysisRequest(
                    analysis_type="rag_grounded_advisor",
                    structured_input={
                        "event_context": event_context_str,
                        "retrieved_clauses": clauses_text,
                        "custom_question": (custom_question or "Recommend grounded root causes, corrective actions, and preventive controls.").strip(),
                    },
                    tenant_id=tenant_id,
                    project_id=project_id,
                    entity_id=event.id,
                    user_id=user_id,
                )
                res = await provider_instance.analyze(req)
                if not res.error_info and res.structured_output and res.provider != "mock":
                    ai_output = res.structured_output
                    used_ai = True
                    await log_invocation(
                        session=session,
                        tenant_id=tenant_id,
                        capability="rag_grounded_advisor",
                        provider=res.provider,
                        entity_type="QualityEvent",
                        entity_id=event.id,
                        prompt_data={
                            "event_id": event.id,
                            "chunk_ids": [c["chunk_id"] for c in clauses],
                        },
                        response_summary=str(ai_output.get("summary", ""))[:220],
                        tokens_used=res.usage.total_tokens if res.usage else None,
                        cost_estimate=res.usage.estimated_cost if res.usage else None,
                        invoked_by=user_id,
                    )
            except AIUnavailableError:
                pass
            except Exception as exc:
                logger.warning(f"RAG AI generation failed, using clause-grounded synthesis fallback: {exc}")

        if not ai_output:
            top_clause = clauses[0]
            doc_ref = f"{top_clause['document_title']} ({top_clause['section_title']})"
            ai_output = {
                "summary": (
                    f"Retrieved {len(clauses)} matching policy clause(s) from {top_clause['document_title']} "
                    f"(saved ~{metrics['token_savings_pct']}% tokens vs full SOP corpus)."
                ),
                "probable_root_causes": [
                    f"Control execution departed from {doc_ref}: {getattr(event, 'error_type_id', 'procedural step')} was not enforced.",
                    "Verification checklist or secondary sign-off gate did not block submission before policy conditions were satisfied.",
                ],
                "fishbone_category": "Process",
                "recommended_five_whys": [
                    f"Why 1: Finding '{getattr(event, 'title', '')}' violated requirements in {doc_ref}.",
                    "Why 2: Mandatory validation step defined in the SOP was skipped or manually overridden.",
                    "Why 3: Operational workflow lacked a pre-submission verification gate tied to SOP criteria.",
                ],
                "corrective_actions": [
                    {
                        "title": f"Remediate case against {top_clause['sop_code'] or top_clause['document_title']}",
                        "type": "Corrective",
                        "verification_method": "QA Manager audit sign-off confirming compliance with cited SOP section.",
                    },
                    {
                        "title": f"Enforce checklist verification for {getattr(event, 'process_id', 'process')}",
                        "type": "Preventive",
                        "verification_method": "Sample 10 consecutive cases after rollout with zero repeat deviations.",
                    },
                ],
                "preventive_solutions": [
                    f"Add a mandatory system/checklist validation referencing {doc_ref}.",
                    "Conduct targeted refresher briefing for team members handling this process area.",
                ],
                "policy_gap_notes": f"Grounded in {doc_ref} (Page {top_clause['page_number']}).",
            }

        return {
            "event_id": event.id,
            "event_number": getattr(event, "event_number", None) or event.id,
            "grounded": True,
            "used_ai": used_ai,
            "summary": ai_output.get("summary", ""),
            "probable_root_causes": ai_output.get("probable_root_causes") or [],
            "fishbone_category": ai_output.get("fishbone_category") or "Process",
            "recommended_five_whys": ai_output.get("recommended_five_whys") or [],
            "corrective_actions": ai_output.get("corrective_actions") or [],
            "preventive_solutions": ai_output.get("preventive_solutions") or [],
            "policy_gap_notes": ai_output.get("policy_gap_notes") or "",
            "citations": citations,
            "rag_metrics": metrics,
        }
