from fastapi import APIRouter

# Import sub-routers here when they are created
from app.api.v1.routers import auth
from app.api.v1.routers import quality_events
from app.api.v1.routers import evidence
from app.api.v1.routers import ai_insights
from app.api.v1.routers import ai
from app.api.v1.routers import microsoft_integrations
from app.api.v1.routers import rebuttals
from app.api.v1.routers import rca
from app.api.v1.routers import capa
from app.api.v1.routers import effectiveness
from app.api.v1.routers import communications
from app.api.v1.routers import notifications
from app.api.v1.routers import projects
from app.api.v1.routers import admin

api_router = APIRouter()

api_router.include_router(auth.router, prefix="/auth", tags=["auth"])
api_router.include_router(admin.router, prefix="/admin", tags=["admin"])
api_router.include_router(projects.router, prefix="/projects", tags=["projects"])
api_router.include_router(quality_events.router, prefix="/projects", tags=["quality_events"])
api_router.include_router(evidence.router)
api_router.include_router(ai_insights.router)
api_router.include_router(ai.router)
api_router.include_router(microsoft_integrations.router)
api_router.include_router(rebuttals.router)
api_router.include_router(rca.router)
api_router.include_router(capa.router)
api_router.include_router(effectiveness.router)
api_router.include_router(communications.router, prefix="/projects", tags=["communications"])
from app.api.v1.routers import notifications
api_router.include_router(notifications.router, prefix="/notifications", tags=["notifications"])

from app.api.v1.routers import sync
api_router.include_router(sync.router, prefix="/sync", tags=["sync"])

from app.api.v1.routers import config
api_router.include_router(config.router, prefix="/config", tags=["config"])

from app.api.v1.routers import admin_sla
api_router.include_router(admin_sla.router, prefix="/admin", tags=["admin_sla"])

from app.api.v1.routers import admin_taxonomy
api_router.include_router(admin_taxonomy.router, prefix="/admin/taxonomy", tags=["admin_taxonomy"])

from app.api.v1.routers import admin_ai
api_router.include_router(admin_ai.router, prefix="/admin", tags=["admin_ai"])

from app.api.v1.routers import bulk
api_router.include_router(bulk.router)

from app.api.v1.routers import reports
api_router.include_router(reports.router)

from app.api.v1.routers import audit
api_router.include_router(audit.router)

from app.api.v1.routers import rag
api_router.include_router(rag.router)

from app.api.v1.routers import calibrations
api_router.include_router(calibrations.router)
