# API Contract (frontend ↔ backend)

This is what the dashboard expects from the backend. The backend framework is up to the backend owner, as long as these endpoints behave as described. Demo mode (`?demo`) implements the same endpoints in the browser, in `frontend/public/mock-api.js`.

## Conventions

- Base path `/api`. Nginx proxies `/api/*` to `backend:8000` without stripping the prefix.
- JSON in and out. Timestamps are ISO 8601 UTC strings, e.g. `2026-12-05T14:03:00Z`.
- Errors use the body `{"error": "message"}` with an appropriate status: 400, 401, 403, 404, 422, 429, or 500.
- Authentication uses a session cookie set by the login endpoint (`HttpOnly; SameSite=Strict; Path=/`). Every endpoint except login and sensor ingestion returns `401` without a valid session.
- `type` is one of `temperature`, `humidity`, `occupancy`. Units are `°C`, `%`, and `people`.

## Auth

### `POST /api/auth/login`
Request: `{"username": "alice", "password": "..."}`
`200` → `{"username": "alice", "role": "viewer"}` and sets the session cookie.
`401` for a wrong username or password (same message for both). `429` if rate limited. The backend logs failed attempts.

### `POST /api/auth/logout`
`204`. Clears the session.

### `GET /api/auth/me`
`200` → `{"username": "alice", "role": "admin"}`, or `401`.

## Readings

### `GET /api/readings/latest`
The newest reading for every sensor.
```json
[
  {
    "sensor_id": "T-01",
    "room": "101 Lobby",
    "type": "temperature",
    "value": 21.4,
    "unit": "°C",
    "recorded_at": "2026-12-05T14:03:00Z",
    "received_at": "2026-12-05T14:03:00.412Z"
  }
]
```
`recorded_at` is the sensor's own timestamp. `received_at` is when the backend accepted the reading, and the dashboard uses it for the 5-second display target and the 3-minute staleness rule.

### `GET /api/readings/history?sensor_id=T-01&hours=24`
`hours` is one of `1`, `24`, `168`, `720`. The backend should reject other values with `400`.
```json
{
  "sensor_id": "T-01",
  "room": "101 Lobby",
  "type": "temperature",
  "unit": "°C",
  "bucket_minutes": 1,
  "points": [ {"t": "2026-12-04T14:04:00Z", "value": 21.1} ]
}
```
Returns at most about 720 points, oldest first. For longer ranges, average into buckets of `ceil(hours*60/720)` minutes and report the size in `bucket_minutes`. `404` for an unknown sensor.

### `POST /api/readings` (sensor ingestion, not used by the dashboard)
Header `X-Sensor-Key: <key>`. Body:
```json
{"reading_id": "uuid", "sensor_id": "T-01", "type": "temperature", "value": 21.4, "recorded_at": "2026-12-05T14:03:00Z"}
```
`201` when stored. `200` if `reading_id` was already stored, so retries are safe. `401` for a bad key. `422` for an invalid type or range (logged).

## Thresholds

### `GET /api/thresholds`
```json
[
  {"type": "temperature", "unit": "°C", "min": 18, "max": 26},
  {"type": "humidity", "unit": "%", "min": 30, "max": 60},
  {"type": "occupancy", "unit": "people", "min": 0, "max": 40}
]
```

### `PUT /api/thresholds` (admin only)
Body: `[{"type": "temperature", "min": 17, "max": 27}, ...]`
`200` → the full updated list (same shape as GET). `403` for viewers. `422` unless `min < max`.

## Health

### `GET /api/health`
`200` → `{"status": "ok", "database": "ok"}`, or `503` with `"database": "unavailable"`. No auth required. Used by the Compose healthcheck.
