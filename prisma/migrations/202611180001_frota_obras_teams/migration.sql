-- Additive migration. Adds the Frota and Obras teams beside TI and Elétrica for every organization.
BEGIN;
ALTER TABLE "Team" DROP CONSTRAINT "Team_key_check";
ALTER TABLE "Team" ADD CONSTRAINT "Team_key_check" CHECK ("key" IN ('TI','ELETRICA','FROTA','OBRAS'));
CREATE OR REPLACE FUNCTION create_organization_teams() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "Team" (id,"organizationId","key",name)
 SELECT 'team_' || md5(NEW.id || ':' || t.key), NEW.id, t.key, t.name
 FROM (VALUES ('TI','TI'),('ELETRICA','Elétrica'),('FROTA','Frota'),('OBRAS','Obras')) AS t(key,name);
 RETURN NEW;
END $$;
INSERT INTO "Team" (id,"organizationId","key",name)
SELECT 'team_' || md5(o.id || ':' || t.key), o.id, t.key, t.name
FROM "Organization" o CROSS JOIN (VALUES ('FROTA','Frota'),('OBRAS','Obras')) AS t(key,name)
ON CONFLICT ("organizationId","key") DO NOTHING;
COMMIT;
