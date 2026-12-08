# Smart Building Monitor (CP400V Final Project)

A containerized IoT monitoring platform for one building. It collects temperature, humidity, and room occupancy counts from 50 simulated sensors (1 reading/min, ~72,000 readings/day, 30-day retention) and displays current readings, historical trends, and threshold warnings to building managers. The platform is monitoring-only and does not control physical building equipment.

## Documents

| Doc | Contents |
| :--- | :--- |
| [docs/requirements.md](docs/requirements.md) | Scope, roles, workload, functional, non-functional and security requirements, acceptance checks |
| [docs/architecture.md](docs/architecture.md) | Local prototype diagram, reading-to-dashboard sequence, proposed cloud architecture |
| [docs/api-contract.md](docs/api-contract.md) | Endpoints and payloads between the frontend, backend, and sensor simulator |

## Team

| Member | Area |
| :--- | :--- |
| Derek Song | Frontend UI/Nginx, application requirements, architecture diagram |
| Justin Schrattner | Backend API (FastAPI), authentication/RBAC, sensor validation |
| Jude Truong | Architecture investigation (Phase 1), security & failure analysis (Phase 4) |
| Jayden Graneta | PostgreSQL database, Docker Compose, service integration, backup/restore, README |

## Repository Layout

```text
frontend/          Nginx container: dashboard (HTML/CSS/JS) and /api reverse proxy
backend/           FastAPI container: auth, RBAC, ingestion, 30-day retention loop
database/          PostgreSQL schema, indexes, and 50-sensor seed script (init.sql)
scripts/           Sensor simulator (simulate.py), backup (backup.sh), restore (restore.sh)
docs/              Requirements, architecture, and API contract
docker-compose.yml Three-container stack (frontend, backend, db) on app & internal data networks
.env.example       Environment variable template (copy to local .env; .env is git-ignored)
```

## Architecture Overview (Local Prototype)

| Service | Image / Stack | Network(s) | Published Port | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `frontend` | `nginxinc/nginx-unprivileged:1.27.3-alpine` | `app` | `${FRONTEND_PORT:-8080}:8080` | Serves dashboard UI, enforces security headers & 16 KB body limit, proxies `/api/` to `backend:8000` |
| `backend` | FastAPI + Uvicorn (`python:3.12-slim-bookworm`) | `app`, `data` | None | Handles login, `bcrypt` hashing, `viewer`/`admin` RBAC, sensor validation, and logging |
| `db` | `postgres:16.13-bookworm` | `data` (`internal: true`) | None | Persists sensors, readings, thresholds, users, and sessions on the `pgdata` volume |

## Prerequisites

- **Docker Desktop** (with Docker Compose v2)
- **Python 3.10+** (to run `scripts/simulate.py`)
- **POSIX shell or Git Bash** (to run `scripts/backup.sh` and `scripts/restore.sh`)

## Quick Start

1. **Create a local `.env` file** from the template (never commit `.env` to Git):
   ```sh
   cp .env.example .env
   ```
   Fill in all values in `.env`. The backend enforces these minimum lengths on startup:
   - `SESSION_SECRET` and `SENSOR_API_KEY`: **at least 24 characters**
   - `ADMIN_PASSWORD` and `VIEWER_PASSWORD`: **12–72 bytes**

2. **Build and start the three containers:**
   ```sh
   docker compose up -d --build
   docker compose ps
   ```
   Wait until `frontend`, `backend`, and `db` all report `Up (healthy)`.

3. **Send simulated sensor readings:**
   - Single batch (50 readings):
     ```sh
     python scripts/simulate.py --once
     ```
   - Continuous simulation (50 readings every minute):
     ```sh
     python scripts/simulate.py
     ```

4. **Open the dashboard:**
   Go to `http://localhost:8080` (or your configured `FRONTEND_PORT`) and sign in with:
   - `admin` / `<ADMIN_PASSWORD>` — view readings, history, warnings, and update warning thresholds.
   - `viewer` / `<VIEWER_PASSWORD>` — read-only access to readings, history, and warnings.

## Verification Checklist

1. **Port isolation & container health:**
   ```sh
   docker compose ps
   ```
   Confirm only `frontend` publishes a host port (`0.0.0.0:8080->8080/tcp`) and `db` has no published host port.

2. **End-to-end health check (Nginx → Backend → PostgreSQL):**
   ```sh
   curl -i http://localhost:8080/api/health
   ```
   Expect `200 OK` with `{"status":"ok","database":"ok"}` and Nginx security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Content-Security-Policy`).

3. **Data persistence across container recreation:**
   ```sh
   docker compose down
   docker compose up -d
   docker compose exec db psql -U smartbuilding -d smartbuilding -c "SELECT count(*) FROM readings;"
   ```
   Confirm the reading count persists via the `pgdata` volume.

4. **Security logging (rejected readings & failed logins):**
   ```sh
   curl -s -X POST http://localhost:8080/api/readings \
     -H "Content-Type: application/json" \
     -H "X-Sensor-Key: invalid-key" -d "{}"
   docker compose logs --tail=20 backend
   ```
   Expect HTTP `401` and a `WARNING: Rejected sensor submission with invalid credential` entry in the backend logs.

## Manual Backup & Restore

- **Create a backup** (writes a custom-format PostgreSQL `.dump` file, excluded by `.gitignore`):
  ```sh
  sh scripts/backup.sh smart-building-backup.dump
  ```
- **Restore from a backup** (stops `backend`, runs `pg_restore --clean`, and restarts `backend`):
  ```sh
  sh scripts/restore.sh smart-building-backup.dump
  ```
  *(On Windows PowerShell, invoke via Git Bash: `& "C:\Program Files\Git\bin\bash.exe" scripts/backup.sh <file.dump>` and `& "C:\Program Files\Git\bin\bash.exe" scripts/restore.sh <file.dump>`.)*

## Implemented Prototype Controls vs. Proposed Cloud Improvements

| Area | Implemented in Local Prototype | Proposed for Cloud Deployment |
| :--- | :--- | :--- |
| **Access & Auth** | `bcrypt` password hashing, `HttpOnly` sessions, `viewer`/`admin` RBAC, shared `X-Sensor-Key` | Per-sensor device credentials, administrator MFA |
| **Network & Exposure** | Only `frontend` port published; `db` isolated on `internal: true` network | HTTPS/TLS termination, firewall rules, private VPC subnets |
| **Container Hardening** | Pinned official images, non-root users, `read_only` filesystems, `cap_drop: [ALL]`, `no-new-privileges`, CPU/memory & 16 KB body limits | Automated image vulnerability scanning, per-device rate limits |
| **Availability & Scaling** | Single host, `restart: unless-stopped`, persistent `pgdata` volume, manual backup/restore | Multiple hosts with orchestration, load-balanced autoscaling backends, standby DB replica, automated off-host backups, persistent ingestion queue |
| **Secrets & Logging** | Local `.env` (git-ignored) + `.env.example`; stdout logs for failed logins, rejected readings, and DB errors | Managed secrets store with rotation, centralized monitoring and alerting |