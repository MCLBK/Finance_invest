import json
import logging
import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from . import worker
from .api import auth, companies, intelligence, portfolios, workspaces
from .config import get_settings
from .deps import COOKIE
from .i18n import COOKIE as LANGUAGE_COOKIE
from .i18n import set_language, shown, tr

log = logging.getLogger("cadran.request")


class JsonFormatter(logging.Formatter):
    def format(self, r: logging.LogRecord) -> str:
        out = {"time": self.formatTime(r), "level": r.levelname, "logger": r.name, "message": r.getMessage(), **getattr(r, "fields", {})}
        if r.exc_info:
            out["exception"] = self.formatException(r.exc_info)
        return json.dumps(out, ensure_ascii=False)


def configure_logging() -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    logging.getLogger("httpx").setLevel(logging.WARNING)  # its INFO lines contain request URLs, and so API keys


@asynccontextmanager
async def lifespan(_: FastAPI):
    stop = threading.Event()
    if get_settings().worker_in_process:
        worker.start(stop)
    yield
    stop.set()


configure_logging()
_prod = get_settings().is_production
app = FastAPI(title=f"{get_settings().product_name} API", version="0.1.0", lifespan=lifespan,
              docs_url=None if _prod else "/api/docs", openapi_url=None if _prod else "/api/openapi.json")
for module in (auth, companies, intelligence, portfolios, workspaces):
    app.include_router(module.router, prefix="/api")


@app.middleware("http")
async def guard(request: Request, call_next):
    started = time.perf_counter()
    set_language(request.cookies.get(LANGUAGE_COOKIE))
    # Browsers always send Origin on cross-site writes, so a foreign one is refused.
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD", "OPTIONS") and origin and origin not in get_settings().origins and COOKIE in request.cookies:
        return JSONResponse({"detail": tr("Request origin is not allowed.")}, 403)
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Cache-Control", "private, no-store")
    log.info("request", extra={"fields": {"method": request.method, "path": request.url.path, "status": response.status_code,
                                          "ms": round((time.perf_counter() - started) * 1000)}})
    return response


@app.exception_handler(RequestValidationError)
async def invalid(_: Request, exc: RequestValidationError):
    """One readable sentence plus per-field messages; submitted values are never echoed."""
    fields = {str(e["loc"][-1]): shown(e["msg"].removeprefix("Value error, ")) for e in exc.errors()}
    return JSONResponse({"detail": "; ".join(f"{k}: {v}" for k, v in fields.items()), "fields": fields}, 422)


@app.get("/api/health")
def health():
    return {"status": "ok"}
