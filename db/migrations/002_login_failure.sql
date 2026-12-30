-- Failed driver logins, kept for a day to slow down guessing. subject is a keyed hash, so no name is stored.
CREATE TABLE login_failure (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subject   text NOT NULL,
  failed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON login_failure (subject, failed_at);
CREATE INDEX ON login_failure (failed_at);
