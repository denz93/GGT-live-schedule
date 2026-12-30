-- A sign-up starts on a Sunday and lasts until its end date, or until the day before the next one starts.

ALTER TABLE source_file ADD CONSTRAINT signup_starts_on_sunday
  CHECK (kind NOT IN ('runbook', 'seniority') OR extract(dow FROM effective_date) = 0);

-- The files do not print an end date, so the coordinator can enter it. Kept by start date, because a file can be loaded again.
CREATE TABLE signup_end (
  start_date date PRIMARY KEY CHECK (extract(dow FROM start_date) = 0),
  end_date   date NOT NULL,
  CHECK (end_date >= start_date)
);

-- The sign-up of a day, or no row if none covers it. end_date is null while it is not known.
-- A runbook or a seniority list announces a sign-up. If only one has arrived, the other of the old sign-up does not stay on.
CREATE FUNCTION signup_on(on_day date) RETURNS TABLE (start_date date, end_date date)
LANGUAGE sql STABLE AS $$
  WITH starts AS (
    SELECT DISTINCT effective_date AS day FROM source_file WHERE kind IN ('runbook', 'seniority') AND confirmed_at IS NOT NULL
  ), found AS (
    SELECT s.day AS start_date, least((SELECT min(n.day) - 1 FROM starts n WHERE n.day > s.day), e.end_date) AS end_date
    FROM starts s LEFT JOIN signup_end e ON e.start_date = s.day
    WHERE s.day <= on_day ORDER BY s.day DESC LIMIT 1
  )
  SELECT f.start_date, f.end_date FROM found f WHERE f.end_date IS NULL OR on_day <= f.end_date
$$;

-- The confirmed import in effect on a day. Every file belongs to one sign-up, and nothing counts on a day that no
-- sign-up covers. A mark-up is only for its own day. A runbook and a seniority list count for
-- their own sign-up. A hold-down list lasts until the next one, but not into another sign-up.
CREATE OR REPLACE FUNCTION source_for(wanted source_kind, on_day date) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT id FROM source_file
  WHERE kind = wanted AND confirmed_at IS NOT NULL
    AND CASE wanted
      WHEN 'markup' THEN effective_date = on_day AND EXISTS (SELECT FROM signup_on(on_day))
      WHEN 'board' THEN effective_date BETWEEN (SELECT start_date FROM signup_on(on_day)) AND on_day
      ELSE effective_date = (SELECT start_date FROM signup_on(on_day))
    END
  ORDER BY effective_date DESC, confirmed_at DESC, id DESC
  LIMIT 1
$$;
