-- Run by run.sh against a scratch database. Any unexpected accept or reject aborts the script.
INSERT INTO "Document" (id, type, title) VALUES ('d', 'invoice', 't');
INSERT INTO "DocumentVersion" (id, "documentId", "versionNumber", pdf) VALUES ('v', 'd', 1, '');

CREATE FUNCTION expect(label text, should_pass boolean, stmt text) RETURNS text AS $$
DECLARE passed boolean := true;
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN check_violation OR unique_violation THEN
    passed := false;
  END;
  IF passed <> should_pass THEN
    RAISE EXCEPTION 'constraint check failed: %', label;
  END IF;
  RETURN 'ok  ' || label || CASE WHEN should_pass THEN ' accepted' ELSE ' rejected' END;
END $$ LANGUAGE plpgsql;

SELECT expect('new version has attempts 0 / maxAttempts 3', true,
  $q$DO $d$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM "DocumentVersion" WHERE id='v' AND attempts=0 AND "maxAttempts"=3)
    THEN RAISE check_violation; END IF;
  END $d$$q$);
SELECT expect('value with evidence', true,
  $q$INSERT INTO "ExtractedValue" (id,"versionId",field,value,evidence) VALUES ('a','v','f1','x','line x')$q$);
SELECT expect('gap with reason', true,
  $q$INSERT INTO "ExtractedValue" (id,"versionId",field,"gapReason") VALUES ('b','v','f2','not found')$q$);
SELECT expect('value without evidence', false,
  $q$INSERT INTO "ExtractedValue" (id,"versionId",field,value) VALUES ('c','v','f3','x')$q$);
SELECT expect('value with blank evidence', false,
  $q$INSERT INTO "ExtractedValue" (id,"versionId",field,value,evidence) VALUES ('c','v','f3','x',E' \n ')$q$);
SELECT expect('gap without reason', false,
  $q$INSERT INTO "ExtractedValue" (id,"versionId",field) VALUES ('c','v','f3')$q$);
SELECT expect('gap that keeps evidence', false,
  $q$INSERT INTO "ExtractedValue" (id,"versionId",field,evidence,"gapReason") VALUES ('c','v','f3','line','why')$q$);
SELECT expect('duplicate field on version', false,
  $q$INSERT INTO "ExtractedValue" (id,"versionId",field,value,evidence) VALUES ('c','v','f1','y','line y')$q$);
SELECT expect('approval', true,
  $q$INSERT INTO "Review" ("valueId",action) VALUES ('a','approved')$q$);
SELECT expect('correction with value', true,
  $q$INSERT INTO "Review" ("valueId",action,"correctedValue") VALUES ('a','corrected','y')$q$);
SELECT expect('correction without value', false,
  $q$INSERT INTO "Review" ("valueId",action) VALUES ('a','corrected')$q$);
SELECT expect('approval with a value', false,
  $q$INSERT INTO "Review" ("valueId",action,"correctedValue") VALUES ('a','approved','y')$q$);
SELECT expect('extracting without claimedAt', false,
  $q$UPDATE "DocumentVersion" SET status='extracting' WHERE id='v'$q$);
SELECT expect('duplicate version number', false,
  $q$INSERT INTO "DocumentVersion" (id,"documentId","versionNumber",pdf) VALUES ('v2','d',1,'')$q$);
SELECT expect('first extraction attempt', true,
  $q$INSERT INTO "ExtractionAttempt" ("versionId",attempt) VALUES ('v',1)$q$);
SELECT expect('same attempt number twice', false,
  $q$INSERT INTO "ExtractionAttempt" ("versionId",attempt) VALUES ('v',1)$q$);
