-- Additive model for maintenance of customers' products; no payment or purchase data.
BEGIN;

ALTER TABLE "User" ADD COLUMN "podeAbrirOS" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "WorkOrderStatus" AS ENUM ('ABERTA','EM_AVALIACAO','EM_MANUTENCAO','EM_VISITA_TECNICA','CONCLUIDA');
CREATE TYPE "WorkOrderAttachmentKind" AS ENUM ('PDF','IMAGEM');
CREATE TYPE "WorkOrderEventType" AS ENUM ('CRIADA','ETAPA_ALTERADA','ATRIBUIDA','PRIORIDADE_ALTERADA','AVALIACAO_REGISTRADA','CONCLUIDA','DADOS_PESSOAIS_REMOVIDOS');

CREATE TABLE "WorkOrder" (
 "id" TEXT NOT NULL,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "openedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "assigneeId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "productType" TEXT NOT NULL,
 "productBrand" TEXT NOT NULL,
 "productModel" TEXT NOT NULL,
 "serialNumber" TEXT,
 "reportedDefect" TEXT NOT NULL,
 "customerName" TEXT,
 "customerPhone" TEXT,
 "personalDataPurgedAt" TIMESTAMP(3),
 "status" "WorkOrderStatus" NOT NULL DEFAULT 'ABERTA',
 "assessment" TEXT,
 "conclusion" TEXT,
 "priorityPosition" INTEGER NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 "concludedAt" TIMESTAMP(3),
 CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "WorkOrder_concluded_status" CHECK (
   ("status"='CONCLUIDA' AND "concludedAt" IS NOT NULL)
   OR ("status"<>'CONCLUIDA' AND "concludedAt" IS NULL)
 ),
 CONSTRAINT "WorkOrder_priority_positive" CHECK ("priorityPosition">0),
 CONSTRAINT "WorkOrder_customer_pair" CHECK (
   ("customerName" IS NULL AND "customerPhone" IS NULL)
   OR ("customerName" IS NOT NULL AND "customerPhone" IS NOT NULL
       AND char_length(btrim("customerName"))>0 AND char_length(btrim("customerPhone"))>0)
 )
);
CREATE INDEX "WorkOrder_organizationId_status_createdAt_idx" ON "WorkOrder"("organizationId","status","createdAt");
CREATE INDEX "WorkOrder_assigneeId_status_priorityPosition_idx" ON "WorkOrder"("assigneeId","status","priorityPosition");
CREATE INDEX "WorkOrder_openedById_createdAt_idx" ON "WorkOrder"("openedById","createdAt");
CREATE INDEX "WorkOrder_status_concludedAt_idx" ON "WorkOrder"("status","concludedAt");

CREATE TABLE "WorkOrderAttachment" (
 "id" TEXT NOT NULL,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "workOrderId" TEXT NOT NULL REFERENCES "WorkOrder"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "kind" "WorkOrderAttachmentKind" NOT NULL,
 "mime" TEXT NOT NULL,
 "size" INTEGER NOT NULL,
 "data" BYTEA NOT NULL,
 "originalName" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "WorkOrderAttachment_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "WorkOrderAttachment_mime" CHECK (
   ("kind"='PDF' AND "mime"='application/pdf') OR ("kind"='IMAGEM' AND "mime"='image/webp')
 ),
 CONSTRAINT "WorkOrderAttachment_size" CHECK ("size" BETWEEN 1 AND 5242880),
 CONSTRAINT "WorkOrderAttachment_data_size" CHECK ("size"=octet_length("data"))
);
CREATE UNIQUE INDEX "WorkOrderAttachment_workOrderId_key" ON "WorkOrderAttachment"("workOrderId");

CREATE TABLE "WorkOrderEvent" (
 "id" TEXT NOT NULL,
 "workOrderId" TEXT NOT NULL REFERENCES "WorkOrder"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "actorId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "type" "WorkOrderEventType" NOT NULL,
 "fromStatus" "WorkOrderStatus",
 "toStatus" "WorkOrderStatus",
 "note" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "WorkOrderEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkOrderEvent_workOrderId_createdAt_idx" ON "WorkOrderEvent"("workOrderId","createdAt");
CREATE INDEX "WorkOrderEvent_actorId_idx" ON "WorkOrderEvent"("actorId");

-- Use a dedicated boundary function; leave the applied application triggers unchanged.
CREATE FUNCTION enforce_work_order_organization_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org TEXT; previous_org TEXT;
BEGIN
 IF TG_TABLE_NAME IN ('WorkOrder','WorkOrderAttachment') THEN
  org:=NEW."organizationId";
  IF TG_OP='UPDATE' AND OLD."organizationId" IS DISTINCT FROM org THEN
   RAISE EXCEPTION 'Organization is immutable' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_TABLE_NAME='WorkOrder' THEN
  PERFORM assert_org_reference(org,'User',NEW."openedById");
  PERFORM assert_org_reference(org,'User',NEW."assigneeId");
 ELSIF TG_TABLE_NAME='WorkOrderAttachment' THEN
  PERFORM assert_org_reference(org,'WorkOrder',NEW."workOrderId");
 ELSE
  -- Events derive their organization from the OS, including actorless retention events.
  SELECT "organizationId" INTO org FROM "WorkOrder" WHERE id=NEW."workOrderId";
  IF TG_OP='UPDATE' AND OLD."workOrderId" IS DISTINCT FROM NEW."workOrderId" THEN
   SELECT "organizationId" INTO previous_org FROM "WorkOrder" WHERE id=OLD."workOrderId";
   IF previous_org IS DISTINCT FROM org THEN
    RAISE EXCEPTION 'Organizational reference mismatch' USING ERRCODE='23514';
   END IF;
  END IF;
  PERFORM assert_org_reference(org,'User',NEW."actorId");
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "WorkOrder_organization_boundary" BEFORE INSERT OR UPDATE ON "WorkOrder"
 FOR EACH ROW EXECUTE FUNCTION enforce_work_order_organization_boundary();
CREATE TRIGGER "WorkOrderAttachment_organization_boundary" BEFORE INSERT OR UPDATE ON "WorkOrderAttachment"
 FOR EACH ROW EXECUTE FUNCTION enforce_work_order_organization_boundary();
CREATE TRIGGER "WorkOrderEvent_organization_boundary" BEFORE INSERT OR UPDATE ON "WorkOrderEvent"
 FOR EACH ROW EXECUTE FUNCTION enforce_work_order_organization_boundary();

COMMIT;
