-- Schedule data read from the source files. Written for PostgreSQL 18.
--
-- Every import is a new version and nothing is overwritten: readers pick the newest confirmed version that is in
-- effect on the date they show. Times are minutes after midnight of the service day, Pacific wall-clock time, so
-- 1493 is 12:53 a.m. the next day.

CREATE TYPE source_kind AS ENUM ('runbook', 'seniority', 'markup', 'board');
CREATE TYPE day_type AS ENUM ('weekday', 'saturday', 'sunday');
CREATE TYPE service_level AS ENUM ('sunday', 'weekday', 'blended');
CREATE TYPE segment_kind AS ENUM ('report', 'sign_on', 'turn_in', 'trip', 'deadhead', 'car', 'ride', 'das');
CREATE TYPE bid_group AS ENUM ('regular', 'group_relief', 'extra_board');
CREATE TYPE show_up_status AS ENUM ('show_up', 'off', 'unavailable', 'blank');
CREATE TYPE board_state AS ENUM ('available', 'hold_down', 'nights', 'other_division', 'unavailable');

CREATE TABLE source_file (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind           source_kind NOT NULL,
  sha256         text NOT NULL UNIQUE CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  effective_date date NOT NULL,
  imported_at    timestamptz NOT NULL DEFAULT now(),
  -- Null while the import is a draft. Drivers only ever see confirmed imports.
  confirmed_at   timestamptz
);
COMMENT ON COLUMN source_file.effective_date IS 'First day of the sign-up, day of the mark-up, or date of the hold-down list';
CREATE INDEX ON source_file (kind, effective_date DESC, confirmed_at DESC) WHERE confirmed_at IS NOT NULL;

CREATE TABLE import_issue (
  source_file_id bigint NOT NULL REFERENCES source_file ON DELETE CASCADE,
  seq            integer NOT NULL,
  location       text NOT NULL,
  message        text NOT NULL,
  PRIMARY KEY (source_file_id, seq)
);
COMMENT ON TABLE import_issue IS 'What a person should compare with the source file';

-- Runbook ---------------------------------------------------------------------------------------------------------

CREATE TABLE signup (
  source_file_id bigint PRIMARY KEY REFERENCES source_file ON DELETE CASCADE,
  book_code      text NOT NULL,
  effective_date date NOT NULL,
  printed_on     date
);

CREATE TABLE holiday (
  signup_id bigint NOT NULL REFERENCES signup ON DELETE CASCADE,
  day       date NOT NULL,
  name      text NOT NULL,
  service   service_level NOT NULL,
  PRIMARY KEY (signup_id, day)
);

CREATE TABLE place (
  signup_id bigint NOT NULL REFERENCES signup ON DELETE CASCADE,
  code      text NOT NULL,
  name      text NOT NULL,
  PRIMARY KEY (signup_id, code)
);

CREATE TABLE run_day (
  id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  signup_id               bigint NOT NULL REFERENCES signup ON DELETE CASCADE,
  run_no                  integer NOT NULL,
  day_type                day_type NOT NULL,
  weekdays                smallint[] NOT NULL,
  operated_by_extra_board boolean NOT NULL,
  start_min               integer NOT NULL,
  end_min                 integer NOT NULL,
  start_place             text NOT NULL,
  end_place               text NOT NULL,
  start_division          smallint,
  end_division            smallint,
  on_duty_min             integer NOT NULL,
  spread_min              integer NOT NULL,
  spread_extra_min        integer,
  driving_min             integer NOT NULL,
  paid_min                integer NOT NULL,
  pay_1                   numeric(8, 2),
  pay_2                   numeric(8, 2),
  pay_3                   numeric(8, 2),
  pay_4                   numeric(8, 2),
  -- Highest rate step. Null means the book gives no pay, shown as N/A.
  cost                    numeric(8, 2) GENERATED ALWAYS AS (greatest(pay_1, pay_2, pay_3, pay_4)) STORED,
  UNIQUE (signup_id, run_no, day_type),
  CHECK (end_min > start_min)
);
COMMENT ON COLUMN run_day.weekdays IS 'Days it operates, 0 for Sunday. Most extra board runs do not operate on Friday';
COMMENT ON COLUMN run_day.spread_extra_min IS 'Second figure printed under Spread. Its meaning is not confirmed';
COMMENT ON COLUMN run_day.driving_min IS 'As printed. For many weekend runs it is a little less than the sum of the segments';

CREATE TABLE run_segment (
  run_day_id bigint NOT NULL REFERENCES run_day ON DELETE CASCADE,
  seq        smallint NOT NULL,
  kind       segment_kind NOT NULL,
  block      text,
  route      text,
  trip       text,
  places     text[] NOT NULL,
  leave_min  integer NOT NULL,
  arrive_min integer NOT NULL,
  PRIMARY KEY (run_day_id, seq)
);
COMMENT ON COLUMN run_segment.places IS 'Codes as printed, see place. Parentheses mean the driver is relieved of the bus there';

CREATE TABLE roster (
  signup_id    bigint NOT NULL REFERENCES signup ON DELETE CASCADE,
  roster_no    integer NOT NULL,
  division     smallint,
  group_relief boolean NOT NULL,
  -- Run on each weekday, Sunday first. Null is a day off.
  week         integer[] NOT NULL CHECK (cardinality(week) = 7),
  PRIMARY KEY (signup_id, roster_no)
);

CREATE TABLE roster_holiday (
  signup_id bigint NOT NULL,
  roster_no integer NOT NULL,
  day       date NOT NULL,
  run_no    integer,
  PRIMARY KEY (signup_id, roster_no, day),
  FOREIGN KEY (signup_id, roster_no) REFERENCES roster ON DELETE CASCADE
);

-- Drivers ---------------------------------------------------------------------------------------------------------

CREATE TABLE driver (
  id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL
);

-- Every way a driver's name is written in the files. Unconfirmed rows are suggestions and match nobody yet.
CREATE TABLE driver_alias (
  name_key     text PRIMARY KEY,
  printed_name text NOT NULL,
  driver_id    bigint NOT NULL REFERENCES driver ON DELETE CASCADE,
  confirmed    boolean NOT NULL
);
CREATE INDEX ON driver_alias (driver_id);

CREATE TABLE driver_bid (
  source_file_id bigint NOT NULL REFERENCES source_file ON DELETE CASCADE,
  seniority_no   integer NOT NULL,
  driver_id      bigint NOT NULL REFERENCES driver,
  seniority_date date NOT NULL,
  bid_no         integer NOT NULL,
  days_off       text,
  division       smallint,
  bid_group      bid_group NOT NULL,
  PRIMARY KEY (source_file_id, seniority_no),
  UNIQUE (source_file_id, driver_id),
  UNIQUE (source_file_id, bid_no)
);
COMMENT ON COLUMN driver_bid.seniority_date IS 'Personal. Never send it to the browser';
COMMENT ON COLUMN driver_bid.bid_no IS 'Run, group relief roster (99xx) or extra board place (10xx, 20xx, 30xx)';

-- Extra board (hold-down) list -------------------------------------------------------------------------------------

CREATE TABLE board_status (
  source_file_id       bigint NOT NULL REFERENCES source_file ON DELETE CASCADE,
  division             smallint NOT NULL,
  night_board          boolean NOT NULL,
  position             integer NOT NULL,
  printed_name         text NOT NULL,
  name_key             text NOT NULL,
  days_off             text,
  state                board_state NOT NULL,
  hold_down_run        integer,
  other_division       smallint,
  until_date           date,
  until_further_notice boolean NOT NULL,
  PRIMARY KEY (source_file_id, division, night_board, position)
);
COMMENT ON TABLE board_status IS 'position is the place on that board, not the seniority number. Reasons for absence are never stored';

-- Mark-up ---------------------------------------------------------------------------------------------------------

CREATE TABLE show_up (
  source_file_id bigint NOT NULL REFERENCES source_file ON DELETE CASCADE,
  division       smallint NOT NULL,
  position       integer NOT NULL,
  section        smallint NOT NULL,
  printed_name   text NOT NULL,
  name_key       text NOT NULL,
  status         show_up_status NOT NULL,
  code           text,
  start_min      integer,
  end_min        integer,
  PRIMARY KEY (source_file_id, division, position),
  CHECK (status <> 'show_up' OR (start_min IS NOT NULL AND end_min > start_min))
);

CREATE TABLE open_run (
  source_file_id bigint NOT NULL REFERENCES source_file ON DELETE CASCADE,
  run_no         integer NOT NULL,
  from_division  smallint NOT NULL,
  to_division    smallint NOT NULL,
  start_min      integer NOT NULL,
  end_min        integer NOT NULL CHECK (end_min > start_min),
  PRIMARY KEY (source_file_id, run_no)
);

-- Reading ---------------------------------------------------------------------------------------------------------

-- The confirmed import in effect on a day. A mark-up is only for its own day; the others last until the next one.
CREATE FUNCTION source_for(wanted source_kind, on_day date) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT id FROM source_file
  WHERE kind = wanted AND confirmed_at IS NOT NULL
    AND CASE WHEN wanted = 'markup' THEN effective_date = on_day ELSE effective_date <= on_day END
  ORDER BY effective_date DESC, confirmed_at DESC, id DESC
  LIMIT 1
$$;

-- Which service runs on a day, from the holiday table of the book in effect and not from the calendar.
-- day_type is null for blended service, because the books read so far do not show how its runs are listed.
CREATE FUNCTION service_on(on_day date)
RETURNS TABLE (signup_id bigint, day_type day_type, holiday text)
LANGUAGE sql STABLE AS $$
  SELECT s.source_file_id,
    CASE
      WHEN h.service = 'blended' THEN NULL
      WHEN h.service = 'sunday' THEN 'sunday'
      WHEN h.service = 'weekday' THEN 'weekday'
      WHEN extract(dow FROM on_day) = 0 THEN 'sunday'
      WHEN extract(dow FROM on_day) = 6 THEN 'saturday'
      ELSE 'weekday'
    END::day_type,
    h.name
  FROM signup s LEFT JOIN holiday h ON h.signup_id = s.source_file_id AND h.day = on_day
  WHERE s.source_file_id = source_for('runbook', on_day)
$$;

-- Every run of a day, with the open ones marked. Open runs that are not in the book have no detail and no cost.
-- extra_board: marked for the extra board in the book, unless a driver holds it as a regular bid, which wins.
CREATE FUNCTION runs_on(on_day date)
RETURNS TABLE (
  run_day_id bigint, run_no integer, start_min integer, end_min integer, start_division smallint, end_division smallint,
  on_duty_min integer, cost numeric, extra_board boolean, is_open boolean
)
LANGUAGE sql STABLE AS $$
  WITH book AS (
    SELECT r.* FROM service_on(on_day) s JOIN run_day r ON r.signup_id = s.signup_id AND r.day_type = s.day_type
    WHERE s.day_type <> 'weekday' OR extract(dow FROM on_day)::smallint = ANY (r.weekdays)
  ), opened AS (
    SELECT * FROM open_run WHERE source_file_id = source_for('markup', on_day)
  )
  SELECT b.id, coalesce(b.run_no, o.run_no), coalesce(o.start_min, b.start_min), coalesce(o.end_min, b.end_min),
    coalesce(o.from_division, b.start_division), coalesce(o.to_division, b.end_division), b.on_duty_min, b.cost,
    coalesce(b.operated_by_extra_board, false) AND NOT EXISTS (
      SELECT FROM driver_bid d
      WHERE d.source_file_id = source_for('seniority', on_day) AND d.bid_group = 'regular' AND d.bid_no = b.run_no
    ),
    o.run_no IS NOT NULL
  FROM book b FULL JOIN opened o ON o.run_no = b.run_no
  ORDER BY 3, 2
$$;
COMMENT ON FUNCTION runs_on IS 'Times of an open run come from the mark-up, which is newer than the book';
