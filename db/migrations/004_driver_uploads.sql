-- Every driver can upload files. A file counts at once, but the coordinator has the last word on it.

ALTER TABLE source_file
  -- True once the coordinator has uploaded, corrected, approved or removed it. Everything from before this change was theirs.
  ADD COLUMN checked     boolean NOT NULL DEFAULT true,
  ADD COLUMN uploaded_by bigint REFERENCES driver ON DELETE SET NULL,
  ADD COLUMN made_from   text CHECK (made_from ~ '^[0-9a-f]{64}$');
COMMENT ON COLUMN source_file.checked IS 'False with confirmed_at null: another version waits for the coordinator to look at it';
COMMENT ON COLUMN source_file.uploaded_by IS 'The driver who sent it, null for the coordinator. Only the coordinator sees this';
COMMENT ON COLUMN source_file.made_from IS 'Fingerprint of the PDF or the version that was corrected, so that sending that one again changes nothing';
CREATE INDEX ON source_file (made_from);
CREATE INDEX ON source_file (uploaded_by, imported_at);
