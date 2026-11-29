from fastapi import Depends, HTTPException, status, Request, Security
from fastapi.security import OAuth2PasswordBearer, HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
import jwt
from jwt import PyJWKClient
import uuid
import logging

from app.core.config import settings
from app.core.database import get_db
from app.models.core import User
from app.schemas.auth import AuthContext
from app.services.auth_service import AuthService
from app.domain.exceptions import ProjectAccessDeniedError, TenantAccessDeniedError, UnauthorizedWorkflowActionError
from app.models.quality import QualityEvent

logger = logging.getLogger(__name__)

security = HTTPBearer(auto_error=False)

class AuthenticationProvider:
    async def authenticate(self, request: Request, token: str, session: AsyncSession) -> AuthContext:
        raise NotImplementedError()

class ClerkAuthProvider(AuthenticationProvider):
    @staticmethod
    def _derive_issuer_from_pk(pub_key: str | None) -> str | None:
        if not pub_key:
            return None
        import base64
        parts = pub_key.split("_", 2)
        if len(parts) < 3:
            return None
        b64 = parts[2] + "=" * (-len(parts[2]) % 4)
        try:
            domain = base64.b64decode(b64).decode("utf-8").rstrip("$")
            return f"https://{domain}" if domain else None
        except Exception:
            return None

    def __init__(self):
        # The JWKS URL is derived from the issuer URL (or decoded from CLERK_PUBLISHABLE_KEY if omitted)
        issuer_url = settings.CLERK_ISSUER_URL or self._derive_issuer_from_pk(settings.CLERK_PUBLISHABLE_KEY)
        if not issuer_url:
            raise ValueError("CLERK_ISSUER_URL is required for Clerk authentication")
        
        jwks_url = f"{issuer_url.rstrip('/')}/.well-known/jwks.json"
        self.jwks_client = PyJWKClient(jwks_url)
        
    async def authenticate(self, request: Request, token: str, session: AsyncSession) -> AuthContext:
        try:
            signing_key = self.jwks_client.get_signing_key_from_jwt(token)
            
            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                # We can validate azp (authorized party) or aud if configured, but keeping generic for now
                options={"verify_aud": False},
                leeway=300  # Add 5 minutes of leeway for clock drift in Docker/WSL
            )
            
            external_subject = payload.get("sub")
            if not external_subject:
                raise ValueError("Missing required claim 'sub' in token.")
                
            # Delegate to AuthService to map this identity
            user = await AuthService.get_user_by_identity(
                session=session,
                provider="clerk",
                provider_subject=external_subject
            )
            
            if not user:
                # Auto-provision: First-time Clerk user → create QEMS account automatically
                email = payload.get("email") or payload.get("email_address")
                name = payload.get("name") or payload.get("full_name")
                if not email or not name or name.startswith("user_"):
                    clerk_email, clerk_name = await AuthService.fetch_clerk_profile(external_subject)
                    email = email or clerk_email
                    name = name if (name and not name.startswith("user_")) else clerk_name
                email = email or f"{external_subject}@clerk.local"
                if not name or name == email.split("@")[0] or name.startswith("user_"):
                    name = "New User"
                user = await AuthService.register_clerk_identity(
                    session=session,
                    provider_subject=external_subject,
                    email=email,
                    name=name
                )
                await session.commit()
            elif user.name == "New User" or user.email.endswith("@clerk.local"):
                # Self-heal legacy placeholder profile created before Clerk profile sync
                clerk_email, clerk_name = await AuthService.fetch_clerk_profile(external_subject)
                updated = False
                if clerk_name and user.name == "New User":
                    user.name = clerk_name
                    updated = True
                if clerk_email and user.email.endswith("@clerk.local"):
                    existing_email = (await session.execute(select(User).filter(User.email == clerk_email))).scalars().first()
                    if not existing_email:
                        user.email = clerk_email
                        updated = True
                if updated:
                    await session.commit()
                
            context = await AuthService.get_auth_context(session, user, external_tenant_id=user.tenant_id)
            logger.debug(f"AuthContext resolved for user_id={user.id}, roles={context.roles}")
            return context
            
        except jwt.PyJWTError as e:
            logger.error(f"JWT Validation Error (Clerk): {e}")
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Could not validate credentials",
                headers={"WWW-Authenticate": "Bearer"},
            )
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Authentication Error (Clerk): {e}", exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication failed. Please sign in again."
            )


class EntraOIDCProvider(AuthenticationProvider):
    def __init__(self):
        tenant_id = settings.MICROSOFT_TENANT_ID or "common"
        jwks_url = f"https://login.microsoftonline.com/{tenant_id}/discovery/v2.0/keys"
        self.jwks_client = PyJWKClient(jwks_url)
        
    async def authenticate(self, request: Request, token: str, session: AsyncSession) -> AuthContext:
        try:
            signing_key = self.jwks_client.get_signing_key_from_jwt(token)
            
            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                audience=settings.MICROSOFT_CLIENT_ID,
                issuer=f"https://sts.windows.net/{settings.MICROSOFT_TENANT_ID}/" if settings.MICROSOFT_TENANT_ID else None
            )
            
            external_subject = payload.get("sub")
            external_tenant_id = payload.get("tid")
            email = payload.get("preferred_username") or payload.get("email")
            name = payload.get("name")
            
            if not external_subject or not external_tenant_id:
                raise ValueError("Missing required claims (sub, tid) in token.")
                
            user = await AuthService.get_or_provision_user(
                session=session,
                external_subject=external_subject,
                external_tenant_id=external_tenant_id,
                email=email,
                name=name
            )
            
            return await AuthService.get_auth_context(session, user, external_tenant_id)
            
        except jwt.PyJWTError as e:
            logger.error(f"JWT Validation Error: {e}")
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Could not validate credentials",
                headers={"WWW-Authenticate": "Bearer"},
            )
        except Exception as e:
            logger.error(f"Authentication Error: {e}")
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication failed."
            )

class DevelopmentProvider(AuthenticationProvider):
    async def authenticate(self, request: Request, token: str, session: AsyncSession) -> AuthContext:
        if settings.APPLICATION_ENV not in ["testing", "development"]:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only for testing")
        
        user_id = token.replace("dev_", "")
        user = await session.execute(select(User).filter(User.id == user_id))
        user = user.scalar_one_or_none()
        
        if not user:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
            
        return await AuthService.get_auth_context(session, user, user.tenant_id)

_cached_auth_provider: AuthenticationProvider | None = None
_cached_provider_name: str | None = None

# Factory pattern to choose provider (cached so PyJWKClient retains its JWKS key cache across requests)
def get_auth_provider() -> AuthenticationProvider:
    global _cached_auth_provider, _cached_provider_name
    if _cached_auth_provider is None or _cached_provider_name != settings.AUTH_PROVIDER:
        if settings.AUTH_PROVIDER == "clerk":
            _cached_auth_provider = ClerkAuthProvider()
        elif settings.AUTH_PROVIDER == "development":
            _cached_auth_provider = DevelopmentProvider()
        else:
            _cached_auth_provider = EntraOIDCProvider()
        _cached_provider_name = settings.AUTH_PROVIDER
    return _cached_auth_provider

async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials = Security(security),
    session: AsyncSession = Depends(get_db)
) -> AuthContext:
    if not credentials:
        raise HTTPException(status_code=401, detail="Not authenticated")
    provider = get_auth_provider()
    return await provider.authenticate(request, credentials.credentials, session)


def require_permissions(required_permissions: list[str]):
    def permission_dependency(auth_context: AuthContext = Depends(get_current_user)):
        missing = [p for p in required_permissions if p not in auth_context.permissions]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Missing required permissions: {', '.join(missing)}"
            )
        return auth_context
    return permission_dependency


async def require_project_access(
    project_id: str,
    auth_context: AuthContext = Depends(get_current_user)
) -> AuthContext:
    """Validates that the current user has access to the requested project."""
    if project_id not in auth_context.accessible_projects:
        # We throw a standardized domain error, which our error handler will catch and map to 403
        raise ProjectAccessDeniedError(
            user_id=auth_context.qems_user_id,
            project_id=project_id
        )
    return auth_context

def check_event_access(event: QualityEvent, auth_context: AuthContext) -> bool:
    """
    Core authorization rule: A user can access an event if they have broad project review permissions,
    or if they are directly related to the event as an owner, creator, or assigned employee.
    """
    if "REVIEW_QUALITY_EVENT" in auth_context.permissions or "MANAGE_PROJECT" in auth_context.permissions:
        return True

    if auth_context.qems_user_id in (event.employee_id, event.created_by_id, event.owner_id):
        return True

    # NOTE: Team Lead logic currently relies on explicit owner/creator mapping 
    # until a formal user-team membership model is implemented in the schema.
    return False

def authorize_quality_event_access(event: QualityEvent, auth_context: AuthContext) -> QualityEvent:
    if not event:
        raise HTTPException(status_code=404, detail="Quality Event not found")
        
    if not check_event_access(event, auth_context):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access to this Quality Event is denied."
        )
    return event
