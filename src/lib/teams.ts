import { db } from './db';
import { AppError } from './errors';
import type { Prisma } from '@/generated/prisma/client';
type Tx = Prisma.TransactionClient;
export const TEAM_KEYS = ['TI', 'ELETRICA', 'FROTA', 'OBRAS'] as const;
export type TeamKey = (typeof TEAM_KEYS)[number];
// Frota/Obras ficam ocultas até o planejamento ser concluído; para ligar, acrescente a chave aqui.
export const ENABLED_TEAM_KEYS: readonly TeamKey[] = ['TI', 'ELETRICA'];
export function enabledTeamKeys(env: NodeJS.ProcessEnv = process.env): readonly TeamKey[] {
  if (env.APP_ENV !== 'production' && env.ENABLED_TEAMS_OVERRIDE !== undefined) {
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
