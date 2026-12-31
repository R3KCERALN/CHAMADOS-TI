import { randomBytes } from 'node:crypto';
import { syntheticCnpj, teamId } from './fixtures';
import { db } from '../src/lib/db';
import { createApiKey } from '../src/lib/api-key';
import type { Prisma, Role } from '../src/generated/prisma/client';
import { GET as listRoute } from '../src/app/api/v1/chamados/route';
import { GET as detailRoute } from '../src/app/api/v1/chamados/[numero]/route';
import { GET as indicatorsRoute } from '../src/app/api/v1/indicadores/route';
import { GET as teamsRoute } from '../src/app/api/v1/equipes/route';

export async function apiFixture() {
  const { id: organizationId } = await db.organization.create({
    data: { name: 'Organização da API' },
  });
  const teams = {
    ti: await teamId(organizationId, 'TI'),
    eletrica: await teamId(organizationId, 'ELETRICA'),
    frota: await teamId(organizationId, 'FROTA'),
  };
  const department = await db.department.create({ data: { organizationId, name: 'Financeiro' } });
  const company = await db.company.create({
    data: { organizationId, displayName: 'Filial Centro', cnpj: syntheticCnpj() },
  });
  const unit = await db.unit.create({ data: { companyId: company.id, name: 'Galpão' } });
  const category = await db.category.create({
    data: { organizationId, teamId: teams.ti, name: 'Impressora' },
  });
  const user = (role: Role, name: string, extra: Partial<Prisma.UserUncheckedCreateInput> = {}) =>
    db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        primaryCompanyId: company.id,
        role,
        name,
        username: `api.${randomBytes(10).toString('hex')}`,
        passwordHash: 'unused-read-api-hash',
        mustChangePassword: false,
        teamId: role === 'TI' ? teams.ti : null,
        ...extra,
      },
    });
  const admin = await user('ADMIN', 'Ana Admin');
  const tech = await user('TI', 'Bia Técnica');
  const electrician = await user('TI', 'Caio Eletricista', { teamId: teams.eletrica });
  const manager = await user('GESTOR', 'Gil Gestor');
  const employee = await user('FUNCIONARIO', 'Fábio Funcionário');
  const { key, id: keyId } = await createApiKey(admin.id, 'Integração');
  const ticket = (data: Partial<Prisma.TicketUncheckedCreateInput> = {}) =>
    db.ticket.create({
      data: {
        organizationId,
        teamId: teams.ti,
        requesterName: 'Solicitante',
        description: 'Impressora não imprime.',
        impact: 'PARCIAL',
        ...data,
      },
    });
  return {
    organizationId,
    teams,
    department,
    company,
    unit,
    category,
    user,
    admin,
    tech,
    electrician,
    manager,
    employee,
    key,
    keyId,
    ticket,
  };
}
export type ApiFixture = Awaited<ReturnType<typeof apiFixture>>;

// Dispatches to the real route handlers, the way Next resolves the path.
export async function call(path: string, key?: string, authorization?: string) {
  const header = authorization ?? (key ? `Bearer ${key}` : undefined);
  const request = new Request(`http://localhost:3100/api/v1/${path}`, {
    headers: header ? { authorization: header } : {},
  });
  const route = new URL(request.url).pathname.slice('/api/v1/'.length);
  if (route === 'chamados') return listRoute(request);
  if (route.startsWith('chamados/'))
    return detailRoute(request, {
      params: Promise.resolve({ numero: decodeURIComponent(route.slice('chamados/'.length)) }),
    });
  if (route === 'indicadores') return indicatorsRoute(request);
  if (route === 'equipes') return teamsRoute(request);
  throw new Error(`Rota desconhecida: ${route}`);
}
