-- Purchase requests record a request and its decision, without purchase execution.
BEGIN;

CREATE TYPE "PurchaseRequestStatus" AS ENUM ('SOLICITADO','APROVADO','NEGADO');
CREATE TYPE "PurchaseAttachmentKind" AS ENUM ('PDF','IMAGEM');

CREATE TABLE "PurchaseRequest" (
 "id" TEXT NOT NULL,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "requesterId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "requesterTeamId" TEXT REFERENCES "Team"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "companyId" TEXT NOT NULL REFERENCES "Company"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "unitId" TEXT REFERENCES "Unit"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "usageLocation" TEXT NOT NULL,
 "item" TEXT NOT NULL,
 "quantity" DECIMAL(12,3) NOT NULL,
 "measure" TEXT,
 "reason" TEXT NOT NULL,
 "ticketId" TEXT REFERENCES "Ticket"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "status" "PurchaseRequestStatus" NOT NULL DEFAULT 'SOLICITADO',
 "decidedById" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "decidedAt" TIMESTAMP(3),
 "decisionNote" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "PurchaseRequest_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "PurchaseRequest_quantity_positive" CHECK ("quantity">0),
 CONSTRAINT "PurchaseRequest_decision" CHECK (
   ("status"='SOLICITADO' AND "decidedById" IS NULL AND "decidedAt" IS NULL AND "decisionNote" IS NULL)
   OR ("status" IN ('APROVADO','NEGADO') AND "decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL)
 ),
 CONSTRAINT "PurchaseRequest_denial_note" CHECK (
   "status"<>'NEGADO' OR ("decisionNote" IS NOT NULL AND char_length(btrim("decisionNote")) BETWEEN 3 AND 500)
 )
);
CREATE INDEX "PurchaseRequest_organizationId_status_createdAt_idx" ON "PurchaseRequest"("organizationId","status","createdAt");
CREATE INDEX "PurchaseRequest_requesterId_createdAt_idx" ON "PurchaseRequest"("requesterId","createdAt");

CREATE TABLE "PurchaseRequestAttachment" (
 "id" TEXT NOT NULL,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "requestId" TEXT NOT NULL REFERENCES "PurchaseRequest"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "kind" "PurchaseAttachmentKind" NOT NULL,
 "mime" TEXT NOT NULL,
 "size" INTEGER NOT NULL,
 "data" BYTEA NOT NULL,
 "originalName" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "PurchaseRequestAttachment_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "PurchaseRequestAttachment_mime" CHECK (
   ("kind"='PDF' AND "mime"='application/pdf') OR ("kind"='IMAGEM' AND "mime"='image/webp')
 ),
 CONSTRAINT "PurchaseRequestAttachment_size" CHECK ("size" BETWEEN 1 AND 5242880),
 CONSTRAINT "PurchaseRequestAttachment_data_size" CHECK ("size"=octet_length("data"))
);
CREATE UNIQUE INDEX "PurchaseRequestAttachment_requestId_key" ON "PurchaseRequestAttachment"("requestId");

-- Keep the existing boundary function untouched; these tables share the same reference helper.
CREATE FUNCTION enforce_purchase_request_organization_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org TEXT; parent_company TEXT;
BEGIN
 org:=NEW."organizationId";
 IF TG_OP='UPDATE' AND OLD."organizationId" IS DISTINCT FROM org THEN
  RAISE EXCEPTION 'Organization is immutable' USING ERRCODE='23514';
 END IF;
 IF TG_TABLE_NAME='PurchaseRequest' THEN
  PERFORM assert_org_reference(org,'User',NEW."requesterId");
  PERFORM assert_org_reference(org,'User',NEW."decidedById");
  PERFORM assert_org_reference(org,'Team',NEW."requesterTeamId");
  PERFORM assert_org_reference(org,'Company',NEW."companyId");
  PERFORM assert_org_reference(org,'Ticket',NEW."ticketId");
  IF NEW."unitId" IS NOT NULL THEN
   SELECT "companyId" INTO parent_company FROM "Unit" WHERE id=NEW."unitId";
   IF parent_company IS DISTINCT FROM NEW."companyId" THEN
    RAISE EXCEPTION 'Unit/company mismatch' USING ERRCODE='23514';
   END IF;
  END IF;
 ELSE
  PERFORM assert_org_reference(org,'PurchaseRequest',NEW."requestId");
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "PurchaseRequest_organization_boundary" BEFORE INSERT OR UPDATE ON "PurchaseRequest"
 FOR EACH ROW EXECUTE FUNCTION enforce_purchase_request_organization_boundary();
CREATE TRIGGER "PurchaseRequestAttachment_organization_boundary" BEFORE INSERT OR UPDATE ON "PurchaseRequestAttachment"
 FOR EACH ROW EXECUTE FUNCTION enforce_purchase_request_organization_boundary();

COMMIT;
