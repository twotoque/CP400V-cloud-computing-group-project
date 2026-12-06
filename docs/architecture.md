# Architecture

GitHub renders the diagrams below directly. To export one as an image for the report, paste it into [mermaid.live](https://mermaid.live) and download it as PNG or SVG.

## 1. Local prototype (implemented)

One Docker host running three containers on a private Compose network. Only the frontend port is published.

```mermaid
flowchart LR
    subgraph Clients["Outside Docker"]
        U["Building manager<br/>browser"]
        SIM["Sensor simulator script<br/>50 sensors × 1 reading/min"]
    end

    subgraph Host["Docker host (one computer)"]
        subgraph Net["Compose network: app (internal)"]
            FE["frontend<br/>Nginx 1.27 (non-root)<br/>static dashboard + /api reverse proxy<br/>port 8080 published"]
            BE["backend<br/>API container<br/>auth, validation, thresholds<br/>port 8000 internal only"]
            DB[("database<br/>PostgreSQL<br/>port 5432 internal only")]
        end
        VOL[["Named volume<br/>pgdata"]]
        ENV[/".env (git-ignored)<br/>credentials"/]
    end

    U -- "HTTP :8080<br/>dashboard + /api/*<br/>session cookie" --> FE
    SIM -- "POST /api/readings<br/>X-Sensor-Key" --> FE
    FE -- "proxy /api/*" --> BE
    BE -- "SQL" --> DB
    DB --- VOL
    ENV -. "env vars" .-> BE
    ENV -. "env vars" .-> DB
```

| Component | Responsibility | Prototype controls |
|---|---|---|
| frontend | Serves the dashboard and is the single entry point. Proxies `/api/*` to the backend. | Non-root image, read-only filesystem, all capabilities dropped, 16 KB request limit, CSP and security headers, CPU/memory limits, restart policy |
| backend | Login and sessions, role checks, reading validation and ingestion, history queries, thresholds | Hashed passwords, viewer/admin roles, sensor key, input validation, logs failed logins, rejected readings, and DB errors |
| database | Stores readings, users, and thresholds. Deletes readings older than 30 days. | Port not published, credentials from `.env`, named volume, manual backup and restore script |
| simulator | Submits simulated readings for 50 sensors | Uses its own sensor key and retries with a unique `reading_id` |

## 2. Reading to dashboard (5-second target)

The 5-second target starts when the backend accepts a reading and ends when it is visible on an open dashboard.

```mermaid
sequenceDiagram
    autonumber
    participant S as Sensor simulator
    participant N as Nginx (frontend)
    participant B as Backend API
    participant D as PostgreSQL
    participant UI as Dashboard (browser)

    S->>N: POST /api/readings {reading_id, sensor_id, type, value}
    N->>B: proxy
    B->>B: validate key, type, range
    B->>D: INSERT ... ON CONFLICT (reading_id) DO NOTHING
    D-->>B: ok
    B-->>S: 201 Created (received_at = t0)
    Note over B,UI: 5-second display target starts at t0
    loop every 2 s while the tab is visible
        UI->>N: GET /api/readings/latest
        N->>B: proxy
        B->>D: latest reading per sensor
        D-->>B: rows
        B-->>UI: JSON
    end
    UI->>UI: compare with thresholds, render status
    Note over UI: visible by t0 + 2 s poll + request time, under 5 s
```

## 3. Proposed cloud deployment (design only, not built)

These improvements come from the Phase 1 analysis: service load balancing, dynamic scalability, redundant storage, and dynamic failure detection and recovery.

```mermaid
flowchart LR
    U["Building managers<br/>(admin MFA)"]
    GW["Building gateway<br/>buffers readings during outages"]
    SENS["Sensors<br/>per-device credentials"]

    subgraph Cloud["Cloud provider"]
        WAF["HTTPS entry point<br/>TLS + firewall rules"]
        LB["Load balancer<br/>health checks"]
        subgraph ASG["Auto-scaling group (multiple hosts / zones)"]
            B1["Backend replica 1"]
            B2["Backend replica 2"]
            BN["Backend replica n"]
        end
        Q[["Persistent queue<br/>ingestion buffer"]]
        subgraph DBHA["Managed PostgreSQL"]
            P[("Primary")]
            R[("Standby replica")]
        end
        BK[("Encrypted backups<br/>separate location")]
        SEC["Managed secrets store"]
        MON["Central monitoring<br/>watchdog + alerts"]
        CDN["Static dashboard<br/>(object storage / CDN)"]
    end

    U --> WAF
    SENS --> GW --> WAF
    WAF --> CDN
    WAF --> LB
    LB --> B1 & B2 & BN
    B1 & B2 & BN --> Q
    B1 & B2 & BN --> P
    Q --> P
    P -- "replication" --> R
    P -- "daily" --> BK
    SEC -.-> B1 & B2 & BN
    MON -.-> LB
    MON -.-> ASG
    MON -.-> DBHA
```

| Phase 1 mechanism | Where it appears | What it improves over the prototype |
|---|---|---|
| Service load balancing | Load balancer in front of backend replicas | No single backend instance, capacity can grow |
| Dynamic scalability | Auto-scaling group driven by sustained CPU and request metrics | Handles the 10× scenario without permanent over-provisioning |
| Redundant storage | Managed PostgreSQL primary and standby, plus separate backups | Survives storage or host loss. Backups cover accidental deletion. |
| Dynamic failure detection and recovery | Health checks, watchdog monitoring, alerts | Replaces failed instances automatically, which Docker restart policies cannot do across hosts |
| Security proposals | HTTPS, firewall, secrets store, per-sensor credentials, admin MFA | Closes gaps the local prototype accepts |

## 4. Prototype vs. cloud

| Concern | Local prototype | Proposed cloud |
|---|---|---|
| Entry point | Nginx on port 8080, HTTP | HTTPS entry point with firewall |
| Backend | 1 container, restart policy | n replicas behind a load balancer, auto-scaled |
| Database | 1 container + named volume | Managed primary + standby |
| Backups | Manual script | Daily, encrypted, stored separately |
| Secrets | `.env` file, git-ignored | Managed secrets store with rotation |
| Sensor auth | Shared sensor key | Per-device credentials |
| Host failure | Whole app stops | Other hosts and zones keep serving |
| Monitoring | Container logs | Central monitoring with alerts |
