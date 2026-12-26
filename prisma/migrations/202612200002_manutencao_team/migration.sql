-- Add Manutenção without enabling it in the application or changing the existing teams.
BEGIN;
ALTER TABLE "Team" DROP CONSTRAINT "Team_key_check";
ALTER TABLE "Team" ADD CONSTRAINT "Team_key_check" CHECK ("key" IN ('TI','ELETRICA','FROTA','OBRAS','MANUTENCAO'));

CREATE OR REPLACE FUNCTION create_organization_teams() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "Team" (id,"organizationId","key",name)
 SELECT 'team_' || md5(NEW.id || ':' || t.key), NEW.id, t.key, t.name
 FROM (VALUES ('TI','TI'),('ELETRICA','Elétrica'),('FROTA','Frota'),('OBRAS','Obras'),('MANUTENCAO','Manutenção')) AS t(key,name);
 RETURN NEW;
END $$;

INSERT INTO "Team" (id,"organizationId","key",name)
SELECT 'team_' || md5(o.id || ':MANUTENCAO'), o.id, 'MANUTENCAO', 'Manutenção'
FROM "Organization" o
ON CONFLICT ("organizationId","key") DO NOTHING;
COMMIT;
