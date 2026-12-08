# Smart Building Monitor (CP400V Final Project)

**README — Setup and Verification Instructions**  
**Team:** Derek Song, Justin Schrattner, Jude Truong, Jayden Graneta

A containerized IoT monitoring platform for a single building. It collects temperature, humidity, and room occupancy counts from 50 simulated sensors (1 reading/min, ~72,000 readings/day, 30-day retention) and displays current readings, historical trends, and threshold warnings to building managers. The platform is monitoring-only and does not control physical building equipment.

---

## Repository Layout

```plaintext
frontend/           Nginx container: dashboard (HTML/CSS/JS) and /api reverse proxy
backend/            FastAPI container: auth, RBAC, ingestion, 30-day retention loop
database/           PostgreSQL schema, indexes, and 50-sensor seed script (init.sql)
scripts/            Sensor simulator (simulate.py), backup (backup.sh), restore (restore.sh)
docs/               Requirements, architecture, and API contract
docker-compose.yml  Three-container stack (frontend, backend, db) on app & internal data networks
.env.example        Environment variable template (copy to local .env; git-ignored)
```

---

## Architecture Overview (Local Prototype)

| Service | Image / Stack | Network(s) | Published Port | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `frontend` | `nginxinc/nginx-unprivileged:1.27.3-alpine` | `app` | `${FRONTEND_PORT:-8080}:8080` | Serves UI, enforces security headers & 16 KB limit, proxies `/api/` to `backend:8000` |
| `backend` | FastAPI + Uvicorn (`python:3.12-slim-bookworm`) | `app`, `data` | None | Auth (bcrypt), viewer/admin RBAC, sensor validation, and logging |
| `db` | `postgres:16.13-bookworm` | `data` (`internal: true`) | None | Persists sensors, readings, thresholds, users, and sessions (`pgdata` volume) |

---

## Prerequisites

- **Docker Desktop** (with Docker Compose v2)
- **Python 3.10+** (to run `scripts/simulate.py`)
- **POSIX shell or Git Bash** (to run `scripts/backup.sh` and `scripts/restore.sh`)

---

## Quick Start

1. **Create a local `.env` file** from the template (never commit `.env` to Git):
   ```bash
   cp .env.example .env
   ```

2. **Fill in all values in `.env`.** The backend enforces these minimum lengths on startup:
   - `SESSION_SECRET` and `SENSOR_API_KEY`: at least 24 characters
   - `ADMIN_PASSWORD` and `VIEWER_PASSWORD`: 12–72 bytes

3. **Build and start the containers:**
   ```bash
   docker compose up -d --build
   docker compose ps
   ```

4. **Wait for health checks:** Confirm `frontend`, `backend`, and `db` all report `Up (healthy)`.

5. **Send simulated sensor readings:**
   - Single batch (50 readings):
     ```bash
     python scripts/simulate.py --once
     ```
   - Continuous simulation (50 readings every minute):
     ```bash
     python scripts/simulate.py
     ```

6. **Open the dashboard:** Navigate to `http://localhost:8080` (or your configured `FRONTEND_PORT`) and sign in:
   - `admin` / `<ADMIN_PASSWORD>` — view readings, history, warnings, and update warning thresholds.
   - `viewer` / `<VIEWER_PASSWORD>` — read-only access to readings, history, and warnings.

---

## Verification Checklist

1. **Port Isolation & Container Health**
   ```bash
   docker compose ps
   ```
   *Expected:* Only `frontend` publishes a host port (`0.0.0.0:8080->8080/tcp`); `db` has no published host port.

2. **End-to-End Health Check (Nginx → Backend → PostgreSQL)**
   ```bash
   curl -i http://localhost:8080/api/health
   ```
   *Expected:* HTTP `200 OK` with `{"status":"ok","database":"ok"}` and Nginx security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Content-Security-Policy`).

3. **Data Persistence Across Container Recreation**
   ```bash
   docker compose down
   docker compose up -d
   docker compose exec db psql -U smartbuilding -d smartbuilding -c "SELECT count(*) FROM readings;"
   ```
   *Expected:* The reading count persists via the `pgdata` volume.

4. **Security Logging (Rejected Readings & Failed Logins)**
   ```bash
   curl -s -X POST http://localhost:8080/api/readings \
     -H "Content-Type: application/json" \
     -H "X-Sensor-Key: invalid-key" -d "{}"
   docker compose logs --tail=20 backend
   ```
   *Expected:* HTTP `401` and a `WARNING: Rejected sensor submission with invalid credential` entry in the backend logs.

---

## Manual Backup & Restore

- **Create a backup** (writes a custom-format PostgreSQL `.dump` file, excluded by `.gitignore`):
  ```bash
  sh scripts/backup.sh smart-building-backup.dump
  ```
- **Restore from a backup** (stops `backend`, runs `pg_restore --clean`, and restarts `backend`):
  ```bash
  sh scripts/restore.sh smart-building-backup.dump
  ```
- *Windows PowerShell:* Invoke via Git Bash using `& "C:\Program Files\Git\bin\bash.exe" scripts/backup.sh <file.dump>` (and `restore.sh` similarly).