# Smart Building Monitor (CP400V Group Project)

A containerised IoT monitoring platform for one building. It collects temperature, humidity, and occupancy readings from 50 simulated sensors and shows building managers current readings, history, and threshold warnings.

## Documents

| Doc | Contents |
|---|---|
| [docs/requirements.md](docs/requirements.md) | Scope, roles, workload, functional, non-functional and security requirements, acceptance checks |
| [docs/architecture.md](docs/architecture.md) | Local prototype diagram, reading-to-dashboard sequence, proposed cloud architecture |
| [docs/api-contract.md](docs/api-contract.md) | Endpoints the frontend expects from the backend |

## Repository layout

```
frontend/     Nginx container: dashboard (HTML/CSS/JS) and /api reverse proxy
backend/      API container
database/     PostgreSQL schema, retention, backup/restore
scripts/      Sensor simulator
docs/         Requirements, architecture, API contract
docker-compose.yml
.env.example  Copy to .env and fill in. .env is git-ignored.
```

## Team

| Member | Area |
|---|---|
| Derek | Frontend, application requirements, architecture diagram |
| TBD | Backend API |
| TBD | Database, backups |
| TBD | Simulator, security, testing |

## Running it

Requires Docker Desktop.

```bash
cp .env.example .env
docker compose up --build -d
```

Open http://localhost:8080.

### Frontend demo mode

Until the backend is ready, open http://localhost:8080/?demo. The dashboard then runs on simulated data in the browser and implements the same API contract. Sign in with any username and password. The username `admin` gets the admin role, and anything else gets the viewer role.

You can also run demo mode without Docker:

```bash
cd frontend/public && python3 -m http.server 8000
```

Then open http://localhost:8000/?demo.

## Adding services to Compose

The frontend proxies `/api/*` to `backend:8000` on the `app` network, so the backend service should be named `backend` and listen on port 8000 (or change `BACKEND_HOST` / `BACKEND_PORT` on the frontend service). Do not publish backend or database ports. Only the frontend is published.
