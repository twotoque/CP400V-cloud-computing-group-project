# Application Requirements

IoT Smart Building Monitor, CP400V cloud computing group project.

## 1. Purpose and scope

The platform monitors **temperature, humidity, and room occupancy** in one building. Building managers use a web dashboard to view current readings, browse history, and see warnings when values go outside configured thresholds.

**In scope**

- Collecting readings from 50 simulated sensors through the backend API
- Storing 30 days of detailed history in PostgreSQL
- A login-protected dashboard with viewer and admin roles
- Threshold-based warnings
- Running locally with Docker Compose on one computer

**Out of scope**

- Controlling heating, lighting, doors, or any other equipment (monitoring only)
- Physical sensors (a script submits simulated readings)
- Identifying individuals. Occupancy is a **count** only.
- Multi-building support
- Cloud deployment. Cloud improvements are design proposals (see [architecture.md](architecture.md)).

## 2. Users and roles

| Role | Who | Can do |
|---|---|---|
| Viewer | Building manager, facilities staff | Sign in, view current readings, history, warnings, and thresholds |
| Admin | Facilities lead, system owner | Everything a viewer can do, plus change warning thresholds |
| Sensor | Simulated device (script) | Submit readings only. Cannot read data or sign in to the dashboard. |

## 3. Workload assumptions

| Item | Value | Derived |
|---|---|---|
| Sensors | 50 | 16 rooms × 3 types + 2 extra temperature sensors (simulated) |
| Reading rate | 1 per sensor per minute | 72,000 readings/day ≈ 0.83 readings/s |
| 10× scenario | 500 sensors equivalent | 720,000 readings/day ≈ 8.33 readings/s (analysis only, not tested) |
| Retention | 30 days detailed | ≈ 2.16 million rows at baseline |
| Dashboard users | ~20 concurrent | 2 s polling → ≈ 10 requests/s for latest readings |
| Display target | ≤ 5 s | Measured from the moment the backend **accepts** a reading |

The one-minute sampling interval is separate from the 5-second display target. The target covers only the path from backend acceptance to the dashboard.

## 4. Functional requirements

| ID | Requirement | Owner |
|---|---|---|
| FR-1 | Users sign in with username and password. Failed sign-ins show a generic error that does not reveal whether the username exists. | Frontend + Backend |
| FR-2 | Each user has exactly one role: `viewer` or `admin`. | Backend |
| FR-3 | The dashboard shows the latest reading for every sensor: sensor ID, room, type, value with unit, status, and time received. | Frontend |
| FR-4 | Current readings refresh automatically without a page reload. | Frontend |
| FR-5 | Readings can be filtered by type and by "only warnings". | Frontend |
| FR-6 | A reading is a **warning** when its value is below the minimum or above the maximum threshold for its type. Warnings are listed in a dedicated panel. | Frontend |
| FR-7 | A sensor with no reading received for more than 3 minutes (3 missed intervals) is shown as **No recent data**. | Frontend |
| FR-8 | Users can view a sensor's history for the last 1 hour, 24 hours, 7 days, or 30 days as a line chart, with the thresholds marked. | Frontend + Backend |
| FR-9 | History is also available as a table, so the chart is not the only way to read the values. | Frontend |
| FR-10 | Long history ranges are returned as averaged buckets, capped at about 720 points per request. | Backend |
| FR-11 | All users can see the thresholds. Only admins can change them, and the backend enforces this independently of the UI. | Frontend + Backend |
| FR-12 | Threshold changes are rejected unless `min < max`. | Frontend + Backend |
| FR-13 | When the backend cannot be reached, the dashboard shows an outage banner and marks the displayed readings as possibly out of date. It does not show them as current. | Frontend |
| FR-14 | Sensors submit readings to a separate ingestion endpoint using a sensor credential, not a user login. | Backend |
| FR-15 | Readings with an invalid type, unit, or out-of-range value are rejected and logged. | Backend |
| FR-16 | Readings older than 30 days are deleted. | Database |
| FR-17 | Users can sign out, which ends the session on the server. | Frontend + Backend |

### Valid reading ranges (FR-15)

| Type | Unit | Accepted range | Default warning thresholds |
|---|---|---|---|
| Temperature | °C | −40 to 85 | below 18 or above 26 |
| Humidity | % | 0 to 100 | below 30 or above 60 |
| Occupancy | people (integer) | 0 to 500 | above 40 |

## 5. Non-functional requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-1 | Latency | A reading accepted by the backend appears on an open dashboard within 5 s. The dashboard polls every 2 s with a 4 s request timeout, so the worst case is the 2 s poll interval plus one request. |
| NFR-2 | Capacity | Supports 50 sensors at one reading per minute and 20 concurrent dashboard users on one computer. |
| NFR-3 | Efficiency | The dashboard pauses polling while its browser tab is hidden. History is capped at about 720 points per request. |
| NFR-4 | Availability (local) | Containers use a restart policy that restarts them if they stop unexpectedly. The frontend still serves pages while the backend is down. |
| NFR-5 | Persistence | Database data lives in a named Docker volume and survives container replacement. |
| NFR-6 | Recoverability | A manual backup script and written restore steps exist. |
| NFR-7 | Usability | Status is shown with an icon and a text label, never colour alone. The layout works at 360 px wide and above. Light and dark themes are supported. |
| NFR-8 | Portability | The whole stack starts with `docker compose up --build` on one machine. |

## 6. Security requirements

These come from the security analysis in the Phase 1 report.

| ID | Control | Where |
|---|---|---|
| SR-1 | Passwords are stored as salted hashes (bcrypt or Argon2) | Backend |
| SR-2 | Sessions use an HttpOnly, SameSite=Strict cookie. The dashboard never stores tokens in JavaScript. | Backend + Frontend |
| SR-3 | Only the frontend port is published. The backend and database are reachable only on the internal Compose network. | Compose |
| SR-4 | No privileged containers. Unneeded Linux capabilities are dropped, and no host folders are mounted except where required. | Compose |
| SR-5 | Credentials live in a local `.env` file that git ignores. `.env.example` lists the variable names only. | Repo |
| SR-6 | Images come from official sources with pinned versions. The frontend runs as a non-root user. | Dockerfiles |
| SR-7 | Readings are validated for type and range, and data access is checked against the user's role on every request. | Backend |
| SR-8 | Failed logins, rejected readings, and database errors are logged. | Backend |
| SR-9 | Requests are limited to 16 KB at Nginx, and each container has CPU and memory limits. | Nginx + Compose |
| SR-10 | Nginx sends a strict Content-Security-Policy, `X-Frame-Options: DENY`, and `nosniff`. The dashboard loads no third-party scripts. | Frontend |
| SR-11 | The dashboard inserts all data as text, never as HTML, to prevent stored XSS through sensor or room names. | Frontend |

## 7. Acceptance checks

1. `docker compose up --build` starts all containers. Only the frontend port appears in `docker compose ps`.
2. Signing in as a viewer shows readings, history, and warnings, but no option to save thresholds. A direct `PUT /api/thresholds` as a viewer returns 403.
3. Signing in as an admin allows changing a threshold. Warnings update on the next refresh.
4. A reading submitted by the simulator appears on the dashboard within 5 s of the backend's `201` response.
5. Stopping the backend shows the outage banner within one poll. Starting it again clears the banner.
6. Stopping a sensor's simulator marks that sensor **No recent data** after 3 minutes.
7. `docker compose down` followed by `docker compose up` keeps the history (named volume).
