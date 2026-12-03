from sqlalchemy import Column, String, Integer, Text, ForeignKey, DateTime
from sqlalchemy.dialects.postgresql import JSONB
from .base import Base, UUIDMixin, TimestampMixin, ProjectMixin


class RagDocument(Base, UUIDMixin, TimestampMixin, ProjectMixin):
    """Project-scoped official SOP or compliance requirement document indexed for RAG."""
    __tablename__ = "rag_documents"

    title = Column(String(255), nullable=False)
    sop_code = Column(String(100), nullable=True, index=True)
    file_name = Column(String(255), nullable=False)
    mime_type = Column(String(100), nullable=False)
    file_size = Column(Integer, nullable=False, default=0)
    checksum = Column(String(64), nullable=False, index=True)
    storage_key = Column(String(1024), nullable=True)
    uploaded_by_id = Column(String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    chunk_count = Column(Integer, nullable=False, default=0)
    total_tokens_estimate = Column(Integer, nullable=False, default=0)
    embedding_model = Column(String(100), nullable=False, default="gemini-embedding-001")
    status = Column(String(50), nullable=False, default="indexed")
    indexed_at = Column(DateTime(timezone=True), nullable=True)


class RagChunk(Base, UUIDMixin, TimestampMixin, ProjectMixin):
    """Chunked, embedded policy clause strictly scoped to one tenant + project + document."""
    __tablename__ = "rag_chunks"

    document_id = Column(
        String(36),
        ForeignKey("rag_documents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    chunk_index = Column(Integer, nullable=False)
    section_title = Column(String(255), nullable=True)
    page_number = Column(Integer, nullable=True)
    content = Column(Text, nullable=False)
    token_estimate = Column(Integer, nullable=False, default=0)
    embedding = Column(JSONB, nullable=False)
