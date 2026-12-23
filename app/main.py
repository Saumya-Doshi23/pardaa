import secrets
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError
from sqlalchemy.orm import Session

from app import bootstrap, seed
from app.booking import SeatsTaken
from app.config import get_settings
from app.db import get_db
from app.demo import reset
from app.headers import CSP, SECURITY_HEADERS
from app.routers import admin, auth, bookings, catalog, gate, lab

if get_settings().auto_setup:
    bootstrap.run()

app = FastAPI(title="Pardaa", docs_url="/api/docs", openapi_url="/api/openapi.json")


@app.middleware("http")
async def security_headers(request: Request, call_next):
    path = request.url.path
    page = not path.startswith(("/api/", "/assets/"))
    if page:
        # Vercel gives every file the same date, so a new index.html of the same size
        # would get "304 Not Modified" and the browser would keep the old page.
        request.scope["headers"] = [
            (name, value)
            for name, value in request.scope["headers"]
            if name not in (b"if-none-match", b"if-modified-since")
        ]
    response = await call_next(request)
    response.headers.update(SECURITY_HEADERS)
    if page:
        for name in ("etag", "last-modified"):
            if name in response.headers:
                del response.headers[name]
        response.headers["Cache-Control"] = "no-store"
    # The API docs page loads its script from a CDN.
    if path != "/api/docs":
        response.headers["Content-Security-Policy"] = CSP
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(SeatsTaken)
def taken(request: Request, error: SeatsTaken) -> JSONResponse:
    return JSONResponse({"detail": str(error), "taken": error.seats}, status_code=409)


# Input the database or JSON cannot hold is the sender's mistake, not a server crash.
@app.exception_handler(DataError)
@app.exception_handler(UnicodeEncodeError)
def unstorable(request: Request, error: Exception) -> JSONResponse:
    return JSONResponse({"detail": "A value in this request is not allowed"}, status_code=422)


@app.exception_handler(RequestValidationError)
def invalid(request: Request, error: RequestValidationError) -> JSONResponse:
    # Without the input itself: echoing a NaN back would break the reply.
    problems = [{"loc": e["loc"], "msg": e["msg"], "type": e["type"]} for e in error.errors()]
    return JSONResponse({"detail": problems}, status_code=422)


app.include_router(auth.router)
app.include_router(catalog.router)
app.include_router(bookings.router)
app.include_router(gate.router)
app.include_router(admin.router)
app.include_router(lab.router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/cron/demo-reset")
def daily_job(authorization: str = Header(""), db: Session = Depends(get_db)) -> dict[str, bool]:
    """Nightly: the public demo starts over. Anywhere else it only adds new show times."""
    secret = get_settings().cron_secret
    if not secret or not secrets.compare_digest(authorization.encode(), f"Bearer {secret}".encode()):
        raise HTTPException(401, "Not allowed")
    done = reset(db)
    if not done:
        seed.ensure_shows(db)
        seed.sweep(db)
        db.commit()
    return {"reset": done}


# The built React app. API routes always take priority over these files.
dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if dist.is_dir():
    app.frontend("/", directory=str(dist))
