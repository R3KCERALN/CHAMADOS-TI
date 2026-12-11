BEGIN;
ALTER TABLE "User" ADD COLUMN "releaseNotesAckedVersion" TEXT;
COMMIT;
