import time
from collections import defaultdict, deque
from typing import Deque, Dict

from fastapi import HTTPException, Request, status
from app.core.config import settings


class RateLimiter:
    """
    Request rate limiter backed by Redis (via FastAPILimiter.redis when initialized),
    with an in-process sliding-window fallback when Redis is unavailable.
    Bypassed automatically when APPLICATION_ENV == 'testing'.
    """

    _local_buckets: Dict[str, Deque[float]] = defaultdict(deque)

    def __init__(self, times: int, seconds: int):
        self.times = times
        self.seconds = seconds

    def _client_key(self, request: Request) -> str:
        forwarded = request.headers.get("x-forwarded-for")
        client_ip = (
            forwarded.split(",")[0].strip()
            if forwarded
            else (request.client.host if request.client else "unknown")
        )
        route_path = request.scope.get("path", request.url.path)
        return f"qems:rl:{route_path}:{client_ip}"

    async def __call__(self, request: Request):
        if getattr(settings, "APPLICATION_ENV", "").lower() == "testing":
            return

        key = self._client_key(request)

        try:
            from fastapi_limiter import FastAPILimiter

            redis_client = getattr(FastAPILimiter, "redis", None)
        except Exception:
            redis_client = None

        if redis_client is not None:
            try:
                count = await redis_client.incr(key)
                if count == 1:
                    await redis_client.expire(key, self.seconds)
                if count > self.times:
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail=f"Rate limit exceeded: max {self.times} requests per {self.seconds}s.",
                        headers={"Retry-After": str(self.seconds)},
                    )
                return
            except HTTPException:
                raise
            except Exception:
                # Fall through to local sliding-window limiter if Redis fails mid-request.
                pass

        now = time.monotonic()
        cutoff = now - self.seconds
        bucket = self._local_buckets[key]
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= self.times:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Rate limit exceeded: max {self.times} requests per {self.seconds}s.",
                headers={"Retry-After": str(self.seconds)},
            )
        bucket.append(now)
