CREATE TABLE agent_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    source text NOT NULL,
    action text NOT NULL,
    outcome text NOT NULL CHECK (outcome IN ('ok','filtered','blocked','error')),
    code text NOT NULL,
    duration_ms integer NOT NULL CHECK (duration_ms >= 0)
);
--> statement-breakpoint
CREATE INDEX agent_events_recent ON agent_events(user_id, id DESC);
--> statement-breakpoint
CREATE TABLE agent_windows (
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope text NOT NULL,
    started timestamptz NOT NULL DEFAULT clock_timestamp(),
    hits integer NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id,scope)
);
