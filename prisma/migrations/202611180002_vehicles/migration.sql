-- Fleet vehicles. A ticket may point to one vehicle, and only when it belongs to the Frota team.
BEGIN;
CREATE TABLE "Vehicle" (
 "id" TEXT NOT NULL,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "code" TEXT NOT NULL CHECK ("code" ~ '^[A-Z0-9]{2,10}$'),
 "description" TEXT NOT NULL CHECK (char_length("description") BETWEEN 2 AND 40),
 "companyId" TEXT REFERENCES "Company"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "active" BOOLEAN NOT NULL DEFAULT true,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Vehicle_organizationId_code_key" ON "Vehicle"("organizationId","code");
CREATE INDEX "Vehicle_organizationId_active_idx" ON "Vehicle"("organizationId","active");
CREATE INDEX "Vehicle_companyId_idx" ON "Vehicle"("companyId");
ALTER TABLE "Ticket" ADD COLUMN "vehicleId" TEXT REFERENCES "Vehicle"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Ticket_vehicleId_createdAt_idx" ON "Ticket"("vehicleId","createdAt");
ALTER TYPE "EventType" ADD VALUE 'VEICULO_ALTERADO';
CREATE OR REPLACE FUNCTION enforce_organization_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org TEXT; parent_company TEXT; other_org TEXT; category_team TEXT; movement_type TEXT; team_key TEXT;
BEGIN
 IF TG_TABLE_NAME IN ('User','Ticket','Category','Department','Company','Team',
   'StockItem','StockMovement','StockPhoto','StockReview','StockAlert','StockItemAudit','Vehicle') THEN
  org:=NEW."organizationId";
  IF TG_OP='UPDATE' AND OLD."organizationId" IS DISTINCT FROM org THEN
   RAISE EXCEPTION 'Organization is immutable' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_TABLE_NAME='User' THEN
  PERFORM assert_org_reference(org,'Department',NEW."departmentId");
  PERFORM assert_org_reference(org,'Company',NEW."primaryCompanyId");
  PERFORM assert_org_reference(org,'Team',NEW."teamId");
  IF NEW."primaryUnitId" IS NOT NULL THEN
   SELECT "companyId" INTO parent_company FROM "Unit" WHERE id=NEW."primaryUnitId";
   IF parent_company IS DISTINCT FROM NEW."primaryCompanyId" THEN RAISE EXCEPTION 'Unit/company mismatch' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='Category' THEN
  PERFORM assert_org_reference(org,'Team',NEW."teamId");
  IF TG_OP='UPDATE' AND NEW."teamId" IS DISTINCT FROM OLD."teamId" THEN
   RAISE EXCEPTION 'Category team is immutable' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='Ticket' THEN
  PERFORM assert_org_reference(org,'User',NEW."requesterId");
  PERFORM assert_org_reference(org,'User',NEW."openedByUserId");
  PERFORM assert_org_reference(org,'User',NEW."assigneeId");
  PERFORM assert_org_reference(org,'Department',NEW."departmentId");
  PERFORM assert_org_reference(org,'Category',NEW."categoryId");
  PERFORM assert_org_reference(org,'Company',NEW."companyId");
  PERFORM assert_org_reference(org,'Team',NEW."teamId");
  PERFORM assert_org_reference(org,'Vehicle',NEW."vehicleId");
  IF NEW."vehicleId" IS NOT NULL THEN
   SELECT "key" INTO team_key FROM "Team" WHERE id=NEW."teamId";
   IF team_key IS DISTINCT FROM 'FROTA' THEN RAISE EXCEPTION 'Vehicle requires fleet team' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW."categoryId" IS NOT NULL THEN
   SELECT "teamId" INTO category_team FROM "Category" WHERE id=NEW."categoryId";
   IF category_team IS DISTINCT FROM NEW."teamId" THEN RAISE EXCEPTION 'Team/category mismatch' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW."unitId" IS NOT NULL THEN
   SELECT "companyId" INTO parent_company FROM "Unit" WHERE id=NEW."unitId";
   IF parent_company IS DISTINCT FROM NEW."companyId" THEN RAISE EXCEPTION 'Unit/company mismatch' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='Vehicle' THEN
  PERFORM assert_org_reference(org,'Company',NEW."companyId");
  IF TG_OP='UPDATE' AND NEW."code" IS DISTINCT FROM OLD."code" THEN
   RAISE EXCEPTION 'Vehicle code is immutable' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='Unit' THEN
  IF TG_OP='UPDATE' AND NEW."companyId"<>OLD."companyId" THEN
   RAISE EXCEPTION 'Unit company is immutable; deactivate and create another unit' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME IN ('TicketEvent','TicketComment','TicketParticipant') THEN
  SELECT "organizationId" INTO org FROM "Ticket" WHERE id=NEW."ticketId";
  IF TG_TABLE_NAME='TicketEvent' THEN
   PERFORM assert_org_reference(org,'User',NEW."actorId");
   PERFORM assert_org_reference(org,'User',NEW."targetUserId");
   PERFORM assert_org_reference(org,'Category',NEW."previousCategoryId");
   PERFORM assert_org_reference(org,'Category',NEW."nextCategoryId");
  ELSIF TG_TABLE_NAME='TicketComment' THEN PERFORM assert_org_reference(org,'User',NEW."authorId");
  ELSE PERFORM assert_org_reference(org,'User',NEW."userId"); END IF;
 ELSIF TG_TABLE_NAME IN ('UserCompanyAccess','UserUnitAccess') THEN
  SELECT "organizationId" INTO org FROM "User" WHERE id=NEW."userId";
  IF TG_TABLE_NAME='UserCompanyAccess' THEN parent_company:=NEW."companyId";
  ELSE SELECT "companyId" INTO parent_company FROM "Unit" WHERE id=NEW."unitId"; END IF;
  PERFORM assert_org_reference(org,'Company',parent_company);
 ELSIF TG_TABLE_NAME='UserAudit' THEN
  SELECT "organizationId" INTO org FROM "User" WHERE id=NEW."actorId";
  PERFORM assert_org_reference(org,'User',NEW."subjectId");
 ELSIF TG_TABLE_NAME='StockItem' THEN
  PERFORM assert_org_reference(org,'Team',NEW."teamId");
  PERFORM assert_org_reference(org,'User',NEW."holderId");
 ELSIF TG_TABLE_NAME='StockMovement' THEN
  PERFORM assert_org_reference(org,'StockItem',NEW."itemId");
  PERFORM assert_org_reference(org,'User',NEW."actorId");
  PERFORM assert_org_reference(org,'User',NEW."targetUserId");
  PERFORM assert_org_reference(org,'Ticket',NEW."ticketId");
  PERFORM assert_org_reference(org,'StockMovement',NEW."reversesId");
  PERFORM assert_org_reference(org,'Team',NEW."itemTeamId");
  PERFORM assert_org_reference(org,'Team',NEW."actorTeamId");
  PERFORM assert_org_reference(org,'Team',NEW."ticketTeamId");
 ELSIF TG_TABLE_NAME IN ('StockPhoto','StockReview') THEN
  SELECT "organizationId", "type"::TEXT INTO other_org, movement_type FROM "StockMovement" WHERE id=NEW."movementId";
  IF other_org IS DISTINCT FROM org THEN RAISE EXCEPTION 'Organizational reference mismatch' USING ERRCODE='23514'; END IF;
  -- Authorization photos and their reviews exist only for off-ticket use.
  IF movement_type IS DISTINCT FROM 'USO_AVULSO' THEN
   RAISE EXCEPTION 'Stock authorization requires off-ticket use' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME='StockReview' THEN PERFORM assert_org_reference(org,'User',NEW."actorId"); END IF;
 ELSIF TG_TABLE_NAME='StockAlert' THEN
  PERFORM assert_org_reference(org,'StockItem',NEW."itemId");
  PERFORM assert_org_reference(org,'StockMovement',NEW."openedByMovementId");
  PERFORM assert_org_reference(org,'StockMovement',NEW."closedByMovementId");
  PERFORM assert_org_reference(org,'User',NEW."requestedById");
 ELSIF TG_TABLE_NAME='StockItemAudit' THEN
  PERFORM assert_org_reference(org,'StockItem',NEW."itemId");
  PERFORM assert_org_reference(org,'User',NEW."actorId");
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Vehicle_organization_boundary" BEFORE INSERT OR UPDATE ON "Vehicle" FOR EACH ROW EXECUTE FUNCTION enforce_organization_boundary();
COMMIT;
