CREATE TABLE assistant_clients (
    id text PRIMARY KEY,
    encrypted_metadata text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE assistant_grants (
    id uuid PRIMARY KEY,
    client_id text NOT NULL REFERENCES assistant_clients(id) ON DELETE CASCADE,
    user_id text REFERENCES users(id) ON DELETE CASCADE,
    provider text NOT NULL,
    resource text NOT NULL,
    params jsonb,
    request_digest text UNIQUE,
    code_digest text UNIQUE,
    access_digest text UNIQUE,
    refresh_digest text UNIQUE,
    access_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    CHECK (num_nonnulls(request_digest, code_digest, access_digest)=1),
    CHECK ((access_digest IS NULL) = (refresh_digest IS NULL)),
    CHECK (request_digest IS NOT NULL OR user_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX assistant_by_user ON assistant_grants(user_id);
--> statement-breakpoint
CREATE INDEX assistant_expiry ON assistant_grants(expires_at);
