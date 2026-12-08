import asyncio
from collections import deque
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import hmac
import logging
import os
from pathlib import Path
import secrets
from threading import Lock
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID

import bcrypt
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg import Error
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout
from pydantic import AwareDatetime, BaseModel, Field

log = logging.getLogger("uvicorn.error")
SensorType = Literal["temperature", "humidity", "occupancy"]
MEASUREMENTS = {
    "temperature": ("°C", -40, 85),
    "humidity": ("%", 0, 100),
    "occupancy": ("people", 0, 500),
}
COOKIE = "building_session"
SESSION_HOURS = 8
DUMMY_HASH = bcrypt.hashpw(secrets.token_bytes(32), bcrypt.gensalt())
login_times = deque()
login_lock = Lock()


def maintain(pool):
    with pool.connection() as conn:
        conn.execute("DELETE FROM readings WHERE recorded_at < now() - interval '30 days'")
        conn.execute("DELETE FROM sessions WHERE expires_at <= now()")


async def maintenance_loop(pool):
    while True:
        await asyncio.sleep(3600)
        try:
            await asyncio.to_thread(maintain, pool)
        except (Error, PoolTimeout):
            log.error("Database maintenance failed", exc_info=True)


@asynccontextmanager
async def lifespan(app):
    sensor_key = os.environ["SENSOR_API_KEY"]
    session_secret = os.environ["SESSION_SECRET"]
    if min(len(sensor_key), len(session_secret)) < 24:
        raise ValueError("SENSOR_API_KEY and SESSION_SECRET must each have at least 24 characters")
    passwords = {role: os.environ[f"{role.upper()}_PASSWORD"].encode() for role in ("admin", "viewer")}
    if any(not 12 <= len(password) <= 72 for password in passwords.values()):
        raise ValueError("Dashboard passwords must be 12–72 bytes")

    with ConnectionPool(
        kwargs={
            "host": os.getenv("POSTGRES_HOST", "db"),
            "dbname": os.environ["POSTGRES_DB"],
            "user": os.environ["POSTGRES_USER"],
            "password": os.environ["POSTGRES_PASSWORD"],
            "options": "-c timezone=UTC -c statement_timeout=3000",
            "row_factory": dict_row,
        },
        min_size=1, max_size=8, timeout=2, open=False,
    ) as pool:
        schema = Path(__file__).with_name("init.sql")
        if not schema.exists():
            schema = Path(__file__).resolve().parent.parent / "database" / "init.sql"
        with pool.connection(timeout=15) as conn:
            conn.execute(schema.read_text())
            for role, password in passwords.items():
                conn.execute(
                    "INSERT INTO users VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                    (role, bcrypt.hashpw(password, bcrypt.gensalt()), role),
                )
        maintain(pool)
        app.state.pool = pool
        app.state.sensor_key = sensor_key.encode()
        app.state.session_secret = session_secret.encode()
        task = asyncio.create_task(maintenance_loop(pool))
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(HTTPException)
async def http_error(request, exc):
    return JSONResponse({"error": exc.detail}, status_code=exc.status_code, headers=exc.headers)


@app.exception_handler(RequestValidationError)
async def invalid_request(request, exc):
    if request.url.path == "/api/readings" and request.method == "POST":
        log.warning("Rejected malformed sensor reading")
    if request.url.path == "/api/auth/login":
        log.warning("Rejected malformed login")
    return JSONResponse({"error": "Invalid request fields"}, status_code=422)


@app.exception_handler(Error)
@app.exception_handler(PoolTimeout)
async def database_error(request, exc):
    log.error("Database error on %s: %s", request.url.path, type(exc).__name__)
    return JSONResponse({"error": "Database unavailable"}, status_code=503)


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=72)


class Reading(BaseModel):
    reading_id: UUID
    sensor_id: str = Field(min_length=1, max_length=32)
    type: SensorType
    value: float = Field(strict=True, allow_inf_nan=False)
    recorded_at: AwareDatetime
    unit: str | None = None


class Threshold(BaseModel):
    type: SensorType
    min: float = Field(strict=True, allow_inf_nan=False)
    max: float = Field(strict=True, allow_inf_nan=False)


def token_hash(request, token):
    return hmac.new(request.app.state.session_secret, token.encode(), sha256).hexdigest()


def current_user(request: Request):
    token = request.cookies.get(COOKIE)
    if token:
        with request.app.state.pool.connection() as conn:
            user = conn.execute(
                """SELECT u.username, u.role FROM sessions s JOIN users u USING (username)
                   WHERE s.token_hash = %s AND s.expires_at > now()""",
                (token_hash(request, token),),
            ).fetchone()
        if user:
            return user
    raise HTTPException(401, "Not signed in")


User = Annotated[dict, Depends(current_user)]


def require_sensor_key(request: Request):
    supplied = request.headers.get("X-Sensor-Key", "").encode()
    if not hmac.compare_digest(supplied, request.app.state.sensor_key):
        log.warning("Rejected sensor submission with invalid credential")
        raise HTTPException(401, "Invalid sensor credential")


@app.post("/api/auth/login")
def login(credentials: Credentials, request: Request, response: Response):
    # Bound bcrypt work for this single-instance prototype.
    with login_lock:
        now = monotonic()
        while login_times and login_times[0] <= now - 60:
            login_times.popleft()
        if len(login_times) >= 30:
            log.warning("Dashboard sign-in rate limit reached")
            raise HTTPException(429, "Too many login attempts", headers={"Retry-After": "60"})
        login_times.append(now)
    with request.app.state.pool.connection() as conn:
        user = conn.execute(
            "SELECT username, role, password_hash FROM users WHERE username = %s",
            (credentials.username,),
        ).fetchone()
    password = credentials.password.encode()
    password_hash = user.pop("password_hash") if user else DUMMY_HASH
    if len(password) > 72 or not bcrypt.checkpw(password, bytes(password_hash)) or not user:
        log.warning("Failed dashboard sign-in")
        raise HTTPException(401, "Invalid username or password")

    token = secrets.token_urlsafe(32)
    expiry = datetime.now(timezone.utc) + timedelta(hours=SESSION_HOURS)
    with request.app.state.pool.connection() as conn:
        old_token = request.cookies.get(COOKIE)
        if old_token:
            conn.execute("DELETE FROM sessions WHERE token_hash = %s", (token_hash(request, old_token),))
        conn.execute(
            "INSERT INTO sessions VALUES (%s, %s, %s)",
            (token_hash(request, token), user["username"], expiry),
        )
    response.set_cookie(
        COOKIE, token, httponly=True, samesite="strict", path="/",
        secure=os.getenv("COOKIE_SECURE", "false").lower() == "true",
        max_age=SESSION_HOURS * 3600,
    )
    return user


@app.post("/api/auth/logout", status_code=204)
def logout(request: Request, user: User):
    with request.app.state.pool.connection() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = %s", (token_hash(request, request.cookies[COOKIE]),))
    response = Response(status_code=204)
    response.delete_cookie(COOKIE, path="/", httponly=True, samesite="strict")
    return response


@app.get("/api/auth/me")
def me(user: User):
    return user


@app.get("/api/readings/latest")
def latest(request: Request, user: User):
    with request.app.state.pool.connection() as conn:
        rows = conn.execute(
            """SELECT s.sensor_id, s.room, s.type, r.value, r.recorded_at, r.received_at
               FROM sensors s JOIN LATERAL (
                   SELECT value, recorded_at, received_at FROM readings
                   WHERE sensor_id = s.sensor_id AND recorded_at >= now() - interval '30 days'
                   ORDER BY recorded_at DESC, received_at DESC LIMIT 1
               ) r ON true ORDER BY s.sensor_id"""
        ).fetchall()
    return [with_unit(row) for row in rows]


def with_unit(row):
    return {**row, "unit": MEASUREMENTS[row["type"]][0]}


@app.get("/api/readings/history")
def history(request: Request, user: User, sensor_id: str, hours: str):
    if hours not in {"1", "24", "168", "720"}:
        raise HTTPException(400, "Hours must be 1, 24, 168, or 720")
    duration = timedelta(hours=int(hours))
    bucket_minutes = (int(hours) * 60 + 719) // 720
    with request.app.state.pool.connection() as conn:
        sensor = conn.execute("SELECT * FROM sensors WHERE sensor_id = %s", (sensor_id,)).fetchone()
        if sensor is None:
            raise HTTPException(404, "Unknown sensor")
        points = conn.execute(
            """SELECT date_bin(%s, recorded_at, now() - %s) AS t, avg(value) AS value
               FROM readings WHERE sensor_id = %s
                 AND recorded_at >= now() - %s AND recorded_at < now()
               GROUP BY 1 ORDER BY 1""",
            (timedelta(minutes=bucket_minutes), duration, sensor_id, duration),
        ).fetchall()
    return {**with_unit(sensor), "bucket_minutes": bucket_minutes, "points": points}


def reject_reading(message):
    log.warning("Rejected sensor reading: %s", message)
    raise HTTPException(422, message)


@app.post("/api/readings", status_code=201, dependencies=[Depends(require_sensor_key)])
def ingest(reading: Reading, request: Request, response: Response):
    unit, low, high = MEASUREMENTS[reading.type]
    if reading.unit is not None and reading.unit != unit:
        reject_reading("Invalid reading unit")
    if not low <= reading.value <= high or (reading.type == "occupancy" and not reading.value.is_integer()):
        reject_reading("Reading is out of range or invalid for its type")

    with request.app.state.pool.connection() as conn:
        sensor = conn.execute("SELECT type FROM sensors WHERE sensor_id = %s", (reading.sensor_id,)).fetchone()
        if sensor is None or sensor["type"] != reading.type:
            reject_reading("Unknown sensor or mismatched sensor type")
        existing = conn.execute("SELECT 1 FROM readings WHERE reading_id = %s", (reading.reading_id,)).fetchone()
        if existing:
            response.status_code = 200
            return {"status": "duplicate"}
        now = datetime.now(timezone.utc)
        if not now - timedelta(days=30) <= reading.recorded_at <= now + timedelta(minutes=1):
            reject_reading("Reading timestamp is outside the allowed window")
        inserted = conn.execute(
            """INSERT INTO readings (reading_id, sensor_id, value, recorded_at)
               VALUES (%s, %s, %s, %s) ON CONFLICT (reading_id) DO NOTHING RETURNING reading_id""",
            (reading.reading_id, reading.sensor_id, reading.value, reading.recorded_at),
        ).fetchone()
    if inserted is None:
        response.status_code = 200
        return {"status": "duplicate"}
    return {"status": "stored"}


def read_thresholds(conn):
    rows = conn.execute("SELECT type, min, max FROM thresholds ORDER BY type").fetchall()
    return [with_unit(row) for row in rows]


@app.get("/api/thresholds")
def thresholds(request: Request, user: User):
    with request.app.state.pool.connection() as conn:
        return read_thresholds(conn)


@app.put("/api/thresholds")
def update_thresholds(request: Request, user: User, updates: Annotated[list[Threshold], Field(min_length=1, max_length=3)]):
    if user["role"] != "admin":
        raise HTTPException(403, "Admin permission required")
    if len({item.type for item in updates}) != len(updates) or any(item.min >= item.max for item in updates):
        raise HTTPException(422, "Use unique types and a minimum below the maximum")
    with request.app.state.pool.connection() as conn:
        for item in sorted(updates, key=lambda item: item.type):
            conn.execute("UPDATE thresholds SET min = %s, max = %s WHERE type = %s", (item.min, item.max, item.type))
        return read_thresholds(conn)


@app.get("/api/health")
def health(request: Request):
    try:
        with request.app.state.pool.connection() as conn:
            conn.execute("SELECT 1")
    except (Error, PoolTimeout):
        log.error("Database health check failed")
        return JSONResponse({"status": "error", "database": "unavailable"}, status_code=503)
    return {"status": "ok", "database": "ok"}
