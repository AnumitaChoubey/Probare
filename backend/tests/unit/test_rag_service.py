import io
import zipfile
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
import pytest
from fastapi import HTTPException

from app.api.v1.routers.rag import _require_sop_manager
from app.models.rag import RagChunk, RagDocument
from app.schemas.auth import AuthContext
from app.services.rag_service import (
    RagService,
    _local_hash_embedding,
    chunk_extracted_pages,
    extract_pages_from_bytes,
)


def test_extract_and_chunk_txt_preserves_sections():
    raw = (
        b"# SOP-PAY-014 Dual Approval Policy\n"
        b"All outbound wire transfers exceeding $10,000 require secondary supervisor approval.\n\n"
        b"## 2.1 Escalation Rules\n"
        b"Any single-approver release must be halted immediately and logged as CRITICAL.\n"
    )
    pages = extract_pages_from_bytes("payment_sop.md", raw)
    assert len(pages) == 1
    chunks = chunk_extracted_pages(pages, target_words=40, overlap_words=10)
    assert len(chunks) >= 1
    assert any("Dual Approval" in (c["section_title"] or "") for c in chunks)
    assert all(c["page_number"] == 1 for c in chunks)


def test_extract_docx_reads_paragraphs():
    buf = io.BytesIO()
    xml_doc = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body><w:p><w:r><w:t>SOP-KYC-002 Identity Verification Standard</w:t></w:r></w:p></w:body>"
        "</w:document>"
    )
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/document.xml", xml_doc)
    pages = extract_pages_from_bytes("kyc.docx", buf.getvalue())
    assert "SOP-KYC-002 Identity Verification Standard" in pages[0][1]


def test_require_sop_manager_allows_only_qa_manager_and_sysadmin():
    for allowed_role in ("QA Manager", "System Administrator"):
        auth = AuthContext(
            external_subject="s",
            external_tenant_id="t",
            qems_user_id="u",
            qems_tenant_id="t",
            roles=[allowed_role],
            permissions=[],
            accessible_projects=["p1"],
        )
        _require_sop_manager(auth)

    for blocked_role in ("Frontline Employee", "QA Auditor", "Quality Governance"):
        auth = AuthContext(
            external_subject="s",
            external_tenant_id="t",
            qems_user_id="u",
            qems_tenant_id="t",
            roles=[blocked_role],
            permissions=[],
            accessible_projects=["p1"],
        )
        with pytest.raises(HTTPException) as exc:
            _require_sop_manager(auth)
        assert exc.value.status_code == 403


@pytest.mark.asyncio
async def test_rag_advise_retrieves_top_clauses_and_computes_token_savings(monkeypatch):
    monkeypatch.setattr("app.services.rag_service.RagService.ensure_tables", AsyncMock(return_value=None))
    monkeypatch.setattr("app.core.config.settings.AI_PROVIDER", "mock")

    doc_pay = RagDocument(
        id="doc-pay",
        tenant_id="t1",
        project_id="proj-pay",
        title="Wire Transfer Control Policy",
        sop_code="SOP-PAY-014",
        file_name="wire.pdf",
        mime_type="application/pdf",
        file_size=1024,
        checksum="abc",
        uploaded_by_id="u1",
    )
    chunks_rows = []
    for idx in range(8):
        text = (
            "Mandatory secondary supervisor authorization required for outbound wire transfers above $10,000 under SOP-PAY-014."
            if idx == 0
            else f"General archival retention schedule clause number {idx} regarding quarterly cold storage backups."
        )
        c = RagChunk(
            id=f"c-{idx}",
            tenant_id="t1",
            project_id="proj-pay",
            document_id=doc_pay.id,
            chunk_index=idx,
            section_title="Dual Authorization" if idx == 0 else f"Archive Clause {idx}",
            page_number=idx + 1,
            content=text,
            token_estimate=25,
            embedding=_local_hash_embedding(text),
        )
        chunks_rows.append((c, doc_pay))

    exec_res = MagicMock()
    exec_res.all.return_value = chunks_rows
    session = AsyncMock()
    session.execute = AsyncMock(return_value=exec_res)

    event = SimpleNamespace(
        id="ev-1",
        event_number="QE-10018",
        title="Outbound wire released under single approver",
        description="Wire $32,500 released without secondary supervisor sign-off",
        process_id="Payment Verification",
        error_type_id="Missing Secondary Auth",
        sop_id="SOP-PAY-014",
        expected_outcome="Dual authorization required",
        actual_outcome="Single approver only",
        severity="HIGH",
    )

    advice = await RagService.advise_for_event(
        session=session,
        tenant_id="t1",
        project_id="proj-pay",
        user_id="u1",
        event=event,
        provider_instance=None,
    )

    assert advice["grounded"] is True
    assert advice["rag_metrics"]["total_project_chunks"] == 8
    assert advice["rag_metrics"]["retrieved_chunks"] == 5
    assert advice["rag_metrics"]["token_savings_pct"] > 30.0
    assert advice["citations"][0]["sop_code"] == "SOP-PAY-014"
    assert len(advice["corrective_actions"]) >= 1
