import { db } from './db';
import { AppError } from './errors';
import { Prisma } from '@/generated/prisma/client';
type Tx = Prisma.TransactionClient;
export const TEAM_KEYS = ['TI', 'ELETRICA', 'FROTA', 'OBRAS', 'MANUTENCAO'] as const;
export type TeamKey = (typeof TEAM_KEYS)[number];
// Frota/Obras/Manutenção ficam ocultas até a habilitação explícita de cada equipe.
export const ENABLED_TEAM_KEYS: readonly TeamKey[] = ['TI', 'ELETRICA'];
export function enabledTeamKeys(env: NodeJS.ProcessEnv = process.env): readonly TeamKey[] {
  if (
    env.APP_ENV !== 'production' &&
    env.VERCEL_ENV !== 'production' &&
    env.ENABLED_TEAMS_OVERRIDE !== undefined
  ) {
    const override = env.ENABLED_TEAMS_OVERRIDE.split(',').map((key) => key.trim());
    return TEAM_KEYS.filter((key) => override.includes(key));
  }
  return ENABLED_TEAM_KEYS;
}
export function fleetEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return enabledTeamKeys(env).includes('FROTA');
}

export const teamLabels: Record<TeamKey, string> = {
  TI: 'TI',
  ELETRICA: 'Elétrica',
  FROTA: 'Frota',
  OBRAS: 'Obras',
  MANUTENCAO: 'Manutenção',
};
const isTeamKey = (key: string): key is TeamKey => (TEAM_KEYS as readonly string[]).includes(key);
export async function teamOptions(
  client: Tx | typeof db,
  organizationId: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const teams = await client.team.findMany({
    where: { organizationId, active: true, key: { in: [...enabledTeamKeys(env)] } },
    select: { id: true, key: true, name: true },
  });
  return teams
    .filter((t): t is { id: string; key: TeamKey; name: string } => isTeamKey(t.key))
    .sort((a, b) => TEAM_KEYS.indexOf(a.key) - TEAM_KEYS.indexOf(b.key));
}
export async function requireTeam(
  client: Tx,
  organizationId: string,
  teamId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ id: string; key: TeamKey }> {
  const team = teamId
    ? await client.team.findFirst({
        where: { id: teamId, organizationId, active: true },
        select: { id: true, key: true },
      })
    : null;
  if (!team || !isTeamKey(team.key) || !enabledTeamKeys(env).includes(team.key))
    throw new AppError('Selecione a equipe.');
  return { id: team.id, key: team.key };
}

// Only the current server-read team may bypass enablement during an edit.
export async function requireTeamForUpdate(
  client: Tx,
  organizationId: string,
  teamId: string | null | undefined,
  currentTeamId: string | null,
) {
  if (!teamId || teamId !== currentTeamId) return requireTeam(client, organizationId, teamId);
  const team = await client.team.findFirst({
    where: { id: teamId, organizationId, active: true },
    select: { id: true, key: true },
  });
  if (!team || !isTeamKey(team.key)) throw new AppError('Selecione a equipe.');
  return { id: team.id, key: team.key };
}
export async function teamOptionsForEdit(
  client: Tx | typeof db,
  organizationId: string,
  currentTeamId: string | null,
) {
  const teams = await teamOptions(client, organizationId);
  if (!currentTeamId || teams.some((team) => team.id === currentTeamId)) return teams;
  const current = await client.team.findFirst({
    where: { id: currentTeamId, organizationId, active: true },
    select: { id: true, key: true, name: true },
  });
  if (current && isTeamKey(current.key)) {
    teams.push({ ...current, key: current.key });
    teams.sort((a, b) => TEAM_KEYS.indexOf(a.key) - TEAM_KEYS.indexOf(b.key));
  }
  return teams;
}
export function enabledTeamFilterSql(column: Prisma.Sql, env: NodeJS.ProcessEnv = process.env) {
  const keys = enabledTeamKeys(env);
  // An empty test override must match nothing, without calling Prisma.join([]).
  if (!keys.length) return Prisma.sql`FALSE`;
  return Prisma.sql`EXISTS (SELECT 1 FROM "Team" filter_team
    WHERE filter_team.id=${column} AND filter_team.active AND filter_team.key IN (${Prisma.join([...keys])}))`;
}
