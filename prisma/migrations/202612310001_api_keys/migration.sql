-- Keys for the read-only API. Only the SHA-256 of each key is stored.
BEGIN;

CREATE TABLE "ApiKey" (
 "id" TEXT NOT NULL,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "name" TEXT NOT NULL,
 "keyHash" TEXT NOT NULL,
 "prefix" TEXT NOT NULL,
 "createdByUserId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "revokedAt" TIMESTAMP(3),
 "revokedByUserId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "lastUsedAt" TIMESTAMP(3),
 "windowStartedAt" TIMESTAMP(3),
 "windowCount" INTEGER NOT NULL DEFAULT 0,
 CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "ApiKey_name_length" CHECK (char_length(btrim("name")) BETWEEN 2 AND 60),
 CONSTRAINT "ApiKey_keyHash_hex" CHECK ("keyHash" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "ApiKey_keyHash_key" ON "ApiKey"("keyHash");
CREATE INDEX "ApiKey_organizationId_createdAt_idx" ON "ApiKey"("organizationId","createdAt");

-- Use a dedicated boundary function; leave the applied application triggers unchanged.
CREATE FUNCTION enforce_api_key_organization_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD."organizationId" IS DISTINCT FROM NEW."organizationId" THEN
  RAISE EXCEPTION 'Organization is immutable' USING ERRCODE='23514';
 END IF;
 PERFORM assert_org_reference(NEW."organizationId",'User',NEW."createdByUserId");
 PERFORM assert_org_reference(NEW."organizationId",'User',NEW."revokedByUserId");
 RETURN NEW;
END $$;
CREATE TRIGGER "ApiKey_organization_boundary" BEFORE INSERT OR UPDATE ON "ApiKey"
 FOR EACH ROW EXECUTE FUNCTION enforce_api_key_organization_boundary();

COMMIT;
