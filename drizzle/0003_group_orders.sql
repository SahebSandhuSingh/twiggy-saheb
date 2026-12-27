CREATE TABLE group_invites (
    user_id text PRIMARY KEY REFERENCES carts(user_id) ON DELETE CASCADE,
    restaurant_id text NOT NULL REFERENCES restaurants(id),
    digest text NOT NULL UNIQUE,
    ceiling integer NOT NULL CHECK (ceiling BETWEEN 1 AND 1000000),
    additions jsonb NOT NULL DEFAULT '[]',
    expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 minutes'
);
