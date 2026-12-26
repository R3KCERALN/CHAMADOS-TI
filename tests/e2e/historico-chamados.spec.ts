import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { db } from '../../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../../src/lib/config';
import { hashPassword } from '../../src/lib/auth-service';
import { createTicket, claimTicket, changeStatus, setSupport } from '../../src/lib/services';
import { syntheticCnpj, teamId } from '../fixtures';
import type { Role } from '../../src/generated/prisma/client';

type Account = 'tech' | 'support' | 'admin' | 'employee' | 'manager';
const users = {} as Record<Account, { id: string; username: string; name: string }>;
const suffix = randomBytes(6).toString('hex');
let companyId: string;
let tickets: Record<'shared' | 'other' | 'open', Awaited<ReturnType<typeof createTicket>>>;

function requireTestDatabase() {
  if (!/^central_test_\d+_[a-f0-9]{8}$/.test(process.env.TEST_DATABASE_NAME || ''))
    throw new Error('Banco de teste obrigatório');
}

test.beforeAll(async () => {
  requireTestDatabase();
  companyId = (
    await db.company.create({
      data: {
        organizationId,
        displayName: `Filial histórico ${suffix}`,
        cnpj: syntheticCnpj(),
      },
    })
  ).id;
  const department = await db.department.create({
    data: { organizationId, name: `Histórico E2E ${suffix}` },
  });
  const ti = await teamId(organizationId, 'TI');
  const passwordHash = await hashPassword(process.env.TEST_PASSWORD!);
  for (const [account, role] of [
    ['tech', 'TI'],
    ['support', 'TI'],
    ['admin', 'ADMIN'],
    ['employee', 'FUNCIONARIO'],
    ['manager', 'GESTOR'],
  ] as [Account, Role][]) {
    users[account] = await db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        primaryCompanyId: companyId,
        name: `Histórico ${account} ${suffix}`,
        username: `hist.e2e.${account}.${suffix}`,
        role,
        teamId: role === 'TI' ? ti : null,
        passwordHash,
        mustChangePassword: false,
      },
      select: { id: true, username: true, name: true },
    });
  }
  tickets = {} as typeof tickets;
  for (const key of ['shared', 'other', 'open'] as const)
    tickets[key] = await createTicket(users.employee.id, {
      companyId,
      teamId: ti,
      impact: 'BAIXO',
      description: `Atendimento exclusivo histórico ${key} ${suffix}`,
    });
  // Every scenario is ready in beforeAll, without depending on another UI test.
  await claimTicket(users.tech.id, tickets.shared.id);
  await setSupport(users.tech.id, tickets.shared.id, users.support.id, true);
  await changeStatus(users.tech.id, tickets.shared.id, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Conexão restaurada e validada com o apoio do segundo técnico.',
  });
  await claimTicket(users.support.id, tickets.other.id);
  await changeStatus(users.support.id, tickets.other.id, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Equipamento configurado e funcionamento confirmado no teste.',
  });
});

test.afterAll(async () => {
  try {
    if (companyId) {
      requireTestDatabase();
      // Remove only this file's tickets so the open fixture cannot affect other queue tests.
      await db.$transaction(async (tx) => {
        await tx.pushDelivery.deleteMany({ where: { event: { ticket: { companyId } } } });
        await tx.ticketParticipant.deleteMany({ where: { ticket: { companyId } } });
        await tx.ticketEvent.deleteMany({ where: { ticket: { companyId } } });
        await tx.ticket.deleteMany({ where: { companyId } });
      });
    }
  } finally {
    await db.$disconnect();
  }
});

async function login(page: Page, account: Account) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(users[account].username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}

const tabs = (page: Page) =>
  page.getByRole('navigation', { name: 'Visualização dos chamados', exact: true });
const rows = (page: Page) => page.locator('table tbody').getByRole('row');
const row = (page: Page, key: keyof typeof tickets) =>
  rows(page).filter({ hasText: tickets[key].description });
const number = (key: keyof typeof tickets) => `CS-${String(tickets[key].number).padStart(4, '0')}`;

async function openHistory(page: Page) {
  await page.goto(`/chamados?companyId=${companyId}`);
  await tabs(page).getByRole('link', { name: 'Histórico', exact: true }).click();
  await expect(page).toHaveURL(/aba=historico/);
  await expect(tabs(page).getByRole('link', { name: 'Histórico', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(
    page.getByRole('heading', { name: 'Histórico de chamados', exact: true }),
  ).toBeVisible();
}

test('TI encontra sua resolução como Responsável; Em aberto não mistura chamados resolvidos', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'tech');
  await page.goto(`/chamados?companyId=${companyId}`);
  await expect(tabs(page).getByRole('link', { name: 'Em aberto', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.locator(`.ticket-row[href="/chamados/${tickets.open.id}"]`)).toBeVisible();
  for (const key of ['shared', 'other'] as const)
    await expect(page.locator(`.ticket-row[href="/chamados/${tickets[key].id}"]`)).toHaveCount(0);

  await tabs(page).getByRole('link', { name: 'Histórico', exact: true }).click();
  await expect(page).toHaveURL(/aba=historico/);
  await expect(rows(page)).toHaveCount(1);
  await expect(
    row(page, 'shared').getByRole('cell', { name: 'Responsável', exact: true }),
  ).toBeVisible();
  await expect(row(page, 'shared')).toContainText(users.tech.name);
  await expect(
    row(page, 'shared').getByRole('link', { name: number('shared'), exact: true }),
  ).toHaveAttribute('href', `/chamados/${tickets.shared.id}`);
  await expect(row(page, 'other')).toHaveCount(0);
  await expect(row(page, 'open')).toHaveCount(0);
  await expect(page.getByLabel('Técnico', { exact: true })).toHaveCount(0);

  await tabs(page).getByRole('link', { name: 'Em aberto', exact: true }).click();
  await expect(page.locator(`.ticket-row[href="/chamados/${tickets.open.id}"]`)).toBeVisible();
  await expect(page.locator(`.ticket-row[href="/chamados/${tickets.shared.id}"]`)).toHaveCount(0);
});

test('segundo TI encontra o trabalho em apoio e distingue sua própria resolução', async ({
  page,
}) => {
  await login(page, 'support');
  await openHistory(page);
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, 'shared').getByRole('cell', { name: 'Apoio', exact: true })).toBeVisible();
  await expect(row(page, 'shared')).toContainText(users.tech.name);
  await expect(
    row(page, 'shared').getByRole('link', { name: number('shared'), exact: true }),
  ).toHaveAttribute('href', `/chamados/${tickets.shared.id}`);
  await expect(
    row(page, 'other').getByRole('cell', { name: 'Responsável', exact: true }),
  ).toBeVisible();
  await expect(row(page, 'open')).toHaveCount(0);
  await expect(page.getByLabel('Técnico', { exact: true })).toHaveCount(0);
});

test('ADMIN filtra por técnico, incluindo responsabilidade e apoio sem trazer outros chamados', async ({
  page,
}) => {
  await login(page, 'admin');
  await openHistory(page);
  const form = page.getByRole('form', { name: 'Filtrar histórico', exact: true });
  await form.getByLabel('Técnico', { exact: true }).selectOption(users.tech.id);
  await form.getByRole('button', { name: 'Filtrar', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`technician=${users.tech.id}`));
  await expect(rows(page)).toHaveCount(1);
  await expect(
    row(page, 'shared').getByRole('cell', { name: 'Responsável', exact: true }),
  ).toBeVisible();
  await expect(row(page, 'other')).toHaveCount(0);

  await form.getByLabel('Técnico', { exact: true }).selectOption(users.support.id);
  await form.getByRole('button', { name: 'Filtrar', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`technician=${users.support.id}`));
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, 'shared').getByRole('cell', { name: 'Apoio', exact: true })).toBeVisible();
  await expect(
    row(page, 'other').getByRole('cell', { name: 'Responsável', exact: true }),
  ).toBeVisible();
  await expect(row(page, 'open')).toHaveCount(0);
});

for (const [account, role] of [
  ['employee', 'FUNCIONARIO'],
  ['manager', 'GESTOR'],
] as const) {
  test(`${role} não vê a aba nem o link Histórico e não acessa a URL direta`, async ({ page }) => {
    await login(page, account);
    await page.goto('/chamados');
    await expect(page.getByRole('heading', { name: 'Meus chamados', exact: true })).toBeVisible();
    await expect(tabs(page)).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Histórico', exact: true, includeHidden: true }),
    ).toHaveCount(0);
    await expect(page.locator('a[href*="aba=historico"]')).toHaveCount(0);

    await page.goto('/chamados?aba=historico');
    // The page's notFound may run after streaming starts; assert the denial, not an HTTP 404.
    await expect(
      page.getByRole('heading', { name: 'Não encontramos este registro.', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Histórico', exact: true, includeHidden: true }),
    ).toHaveCount(0);
    const html = await (await page.request.get('/chamados?aba=historico')).text();
    expect(html).not.toContain(tickets.shared.description);
    expect(html).not.toContain(tickets.other.description);
  });
}
