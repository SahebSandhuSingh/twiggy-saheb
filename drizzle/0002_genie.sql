CREATE TABLE genie_threads (
    session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    revision integer NOT NULL DEFAULT 0,
    state jsonb NOT NULL DEFAULT '{}',
    messages jsonb NOT NULL DEFAULT '[]',
    busy_until timestamptz
);
