"""add_rag_sop_tables

Revision ID: j0e1f2a3b4c5
Revises: i9d0e1f2a3b4
Create Date: 2026-12-03 15:05:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'j0e1f2a3b4c5'
down_revision: Union[str, None] = 'i9d0e1f2a3b4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())

    if 'rag_documents' not in tables:
        op.create_table(
            'rag_documents',
            sa.Column('id', sa.String(length=36), nullable=False),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('tenant_id', sa.String(length=36), nullable=False),
            sa.Column('project_id', sa.String(length=36), nullable=False),
            sa.Column('title', sa.String(length=255), nullable=False),
            sa.Column('sop_code', sa.String(length=100), nullable=True),
            sa.Column('file_name', sa.String(length=255), nullable=False),
            sa.Column('mime_type', sa.String(length=100), nullable=False),
            sa.Column('file_size', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('checksum', sa.String(length=64), nullable=False),
            sa.Column('storage_key', sa.String(length=1024), nullable=True),
            sa.Column('uploaded_by_id', sa.String(length=36), nullable=False),
            sa.Column('chunk_count', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('total_tokens_estimate', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('embedding_model', sa.String(length=100), nullable=False, server_default='gemini-embedding-001'),
            sa.Column('status', sa.String(length=50), nullable=False, server_default='indexed'),
            sa.Column('indexed_at', sa.DateTime(timezone=True), nullable=True),
            sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
            sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
            sa.ForeignKeyConstraint(['uploaded_by_id'], ['users.id'], ondelete='RESTRICT'),
            sa.PrimaryKeyConstraint('id'),
        )
        op.create_index(op.f('ix_rag_documents_tenant_id'), 'rag_documents', ['tenant_id'], unique=False)
        op.create_index(op.f('ix_rag_documents_project_id'), 'rag_documents', ['project_id'], unique=False)
        op.create_index(op.f('ix_rag_documents_sop_code'), 'rag_documents', ['sop_code'], unique=False)
        op.create_index(op.f('ix_rag_documents_checksum'), 'rag_documents', ['checksum'], unique=False)

    if 'rag_chunks' not in tables:
        op.create_table(
            'rag_chunks',
            sa.Column('id', sa.String(length=36), nullable=False),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('tenant_id', sa.String(length=36), nullable=False),
            sa.Column('project_id', sa.String(length=36), nullable=False),
            sa.Column('document_id', sa.String(length=36), nullable=False),
            sa.Column('chunk_index', sa.Integer(), nullable=False),
            sa.Column('section_title', sa.String(length=255), nullable=True),
            sa.Column('page_number', sa.Integer(), nullable=True),
            sa.Column('content', sa.Text(), nullable=False),
            sa.Column('token_estimate', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('embedding', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
            sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
            sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
            sa.ForeignKeyConstraint(['document_id'], ['rag_documents.id'], ondelete='CASCADE'),
            sa.PrimaryKeyConstraint('id'),
        )
        op.create_index(op.f('ix_rag_chunks_tenant_id'), 'rag_chunks', ['tenant_id'], unique=False)
        op.create_index(op.f('ix_rag_chunks_project_id'), 'rag_chunks', ['project_id'], unique=False)
        op.create_index(op.f('ix_rag_chunks_document_id'), 'rag_chunks', ['document_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_rag_chunks_document_id'), table_name='rag_chunks')
    op.drop_index(op.f('ix_rag_chunks_project_id'), table_name='rag_chunks')
    op.drop_index(op.f('ix_rag_chunks_tenant_id'), table_name='rag_chunks')
    op.drop_table('rag_chunks')
    op.drop_index(op.f('ix_rag_documents_checksum'), table_name='rag_documents')
    op.drop_index(op.f('ix_rag_documents_sop_code'), table_name='rag_documents')
    op.drop_index(op.f('ix_rag_documents_project_id'), table_name='rag_documents')
    op.drop_index(op.f('ix_rag_documents_tenant_id'), table_name='rag_documents')
    op.drop_table('rag_documents')
