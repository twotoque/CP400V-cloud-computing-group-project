CREATE TABLE IF NOT EXISTS sensors (
    sensor_id text PRIMARY KEY,
    room text NOT NULL,
    type text NOT NULL CHECK (type IN ('temperature', 'humidity', 'occupancy'))
);

CREATE TABLE IF NOT EXISTS readings (
    reading_id uuid PRIMARY KEY,
    sensor_id text NOT NULL REFERENCES sensors(sensor_id),
    value double precision NOT NULL,
    recorded_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS readings_sensor_time_idx
    ON readings (sensor_id, recorded_at DESC, received_at DESC);
CREATE INDEX IF NOT EXISTS readings_retention_idx ON readings (recorded_at);

CREATE TABLE IF NOT EXISTS thresholds (
    type text PRIMARY KEY,
    min double precision NOT NULL,
    max double precision NOT NULL,
    CHECK (min < max)
);
INSERT INTO thresholds VALUES ('temperature',18,26), ('humidity',30,60), ('occupancy',0,40)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
    username text PRIMARY KEY,
    password_hash bytea NOT NULL,
    role text NOT NULL CHECK (role IN ('viewer','admin'))
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY,
    username text NOT NULL REFERENCES users(username) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

INSERT INTO sensors (sensor_id, room, type)
SELECT prefix || '-' || lpad(n::text, 2, '0'), room, type
FROM unnest(ARRAY[
    '101 Lobby','102 Reception','103 Meeting A','104 Meeting B','105 Cafeteria','106 Office East',
    '201 Office West','202 Open Plan','203 Lab','204 Library','205 Classroom 1','206 Classroom 2',
    '301 Classroom 3','302 Lecture Hall','303 Staff Room','304 Study Area'
]) WITH ORDINALITY AS rooms(room,n)
CROSS JOIN (VALUES ('T','temperature'), ('H','humidity'), ('O','occupancy')) AS types(prefix,type)
ON CONFLICT DO NOTHING;

INSERT INTO sensors VALUES ('T-17','B01 Server Room','temperature'), ('T-18','B02 Storage','temperature')
ON CONFLICT DO NOTHING;
