BEGIN;
CREATE TYPE "TicketPhotoKind" AS ENUM ('CHAT','RESOLUCAO');

CREATE TABLE "TicketPhoto" (
 "id" TEXT NOT NULL,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "ticketId" TEXT NOT NULL REFERENCES "Ticket"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "commentId" TEXT REFERENCES "TicketComment"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "kind" "TicketPhotoKind" NOT NULL,
 "uploadedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "mime" TEXT NOT NULL,
 "size" INTEGER NOT NULL,
 "data" BYTEA NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "TicketPhoto_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "TicketPhoto_mime_check" CHECK (mime IN ('image/jpeg','image/png','image/webp')),
 CONSTRAINT "TicketPhoto_size_check" CHECK (size BETWEEN 1 AND 2097152),
 CONSTRAINT "TicketPhoto_kind_comment_check" CHECK (
   (kind='CHAT' AND "commentId" IS NOT NULL) OR (kind='RESOLUCAO' AND "commentId" IS NULL)
 )
);
CREATE INDEX "TicketPhoto_ticketId_createdAt_idx" ON "TicketPhoto"("ticketId","createdAt");
CREATE INDEX "TicketPhoto_kind_createdAt_idx" ON "TicketPhoto"("kind","createdAt");

CREATE FUNCTION enforce_ticket_photo_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE comment_ticket TEXT;
BEGIN
 IF TG_OP='UPDATE' AND OLD."organizationId" IS DISTINCT FROM NEW."organizationId" THEN
  RAISE EXCEPTION 'Organization is immutable' USING ERRCODE='23514';
 END IF;
 PERFORM assert_org_reference(NEW."organizationId",'Ticket',NEW."ticketId");
 PERFORM assert_org_reference(NEW."organizationId",'User',NEW."uploadedById");
 IF NEW."commentId" IS NOT NULL THEN
  SELECT "ticketId" INTO comment_ticket FROM "TicketComment" WHERE id=NEW."commentId";
  IF comment_ticket IS DISTINCT FROM NEW."ticketId" THEN
   RAISE EXCEPTION 'Photo comment/ticket mismatch' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "TicketPhoto_organization_boundary" BEFORE INSERT OR UPDATE ON "TicketPhoto"
 FOR EACH ROW EXECUTE FUNCTION enforce_ticket_photo_boundary();
COMMIT;
