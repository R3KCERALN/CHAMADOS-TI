import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { db } from '../../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../../src/lib/config';
import { hashPassword } from '../../src/lib/auth-service';
import { createTicket, claimTicket, changeStatus, addComment } from '../../src/lib/services';
import { localDate } from '../../src/lib/period';
import { syntheticCnpj, teamId } from '../fixtures';
import type { Role } from '../../src/generated/prisma/client';

test.use({ actionTimeout: 10000 });
let companyId: string;
let ti: string;
let users: Record<'admin' | 'tech' | 'manager' | 'employee' | 'otherManager', string>;
let tickets: Record<keyof typeof users, Awaited<ReturnType<typeof createTicket>>>;
let pendingId: string;
const companyName = 'Filial exclusiva abrir chamado';
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Seções do chamado' });
const missing = (page: Page) =>
  page.getByRole('heading', { name: 'Não encontramos este registro.' });

test.beforeAll(async () => {
  if (!process.env.TEST_DATABASE_NAME?.startsWith('central_test_'))
    throw new Error('Banco de teste obrigatório');
  companyId = (
    await db.company.create({
      data: { organizationId, displayName: companyName, cnpj: syntheticCnpj() },
    })
  ).id;
  // Two fixture-owned companies keep the selector visible even in an otherwise empty database.
  await db.company.create({
    data: {
      organizationId,
      displayName: 'Outra filial exclusiva abrir chamado',
      cnpj: syntheticCnpj(),
    },
  });
  const department = await db.department.create({
    data: { organizationId, name: `Abertura ${randomUUID()}` },
  });
  ti = await teamId(organizationId, 'TI');
  const passwordHash = await hashPassword(process.env.TEST_PASSWORD!);
  const user = async (role: Role) =>
    (
      await db.user.create({
        data: {
          organizationId,
          name: `Abertura ${role}`,
          username: `abrir.${randomUUID().replaceAll('-', '')}`,
          role,
          passwordHash,
          mustChangePassword: false,
          departmentId: department.id,
          primaryCompanyId: companyId,
          ...(role === 'TI' ? { teamId: ti } : {}),
        },
      })
    ).id;
  users = {
    admin: await user('ADMIN'),
    tech: await user('TI'),
    manager: await user('GESTOR'),
    employee: await user('FUNCIONARIO'),
    otherManager: await user('GESTOR'),
  };
  tickets = {} as typeof tickets;
  for (const role of Object.keys(users) as (keyof typeof users)[])
    tickets[role] = await createTicket(users[role], {
      companyId,
      teamId: ti,
      impact: 'PARCIAL',
      description: `Solicitação exclusiva abertura ${role}`,
    });
  pendingId = (
    await createTicket(users.manager, {
      companyId,
      teamId: ti,
      impact: 'BAIXO',
      description: 'Confirmação visual exclusiva do Gestor',
    })
  ).id;
  await claimTicket(users.tech, pendingId);
  await changeStatus(users.tech, pendingId, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Conexão restaurada e validada com sucesso.',
  });
  await mkdir('test-results/screenshots', { recursive: true });
});

test.afterAll(async () => {
  if (companyId) {
    if (!process.env.TEST_DATABASE_NAME?.startsWith('central_test_'))
      throw new Error('Banco de teste obrigatório');
    await db.$transaction(async (tx) => {
      await tx.pushDelivery.deleteMany({ where: { event: { ticket: { companyId } } } });
      await tx.ticketComment.deleteMany({ where: { ticket: { companyId } } });
      await tx.ticketParticipant.deleteMany({ where: { ticket: { companyId } } });
      await tx.ticketEvent.deleteMany({ where: { ticket: { companyId } } });
      await tx.ticket.deleteMany({ where: { companyId } });
    });
  }
  await db.$disconnect();
});

async function login(page: Page, role: keyof typeof users, destination = '/chamados') {
  const user = await db.user.findUniqueOrThrow({ where: { id: users[role] } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
  await page.goto(destination);
}

async function requesterDetail(page: Page) {
  await expect(tabs(page).getByRole('link')).toHaveCount(2);
  await expect(tabs(page).locator('[aria-current="page"]')).toContainText('Atendimento');
  await expect(page.locator('.ticket-action-bar, .more-actions, .ticket-summary')).toHaveCount(0);
  await expect(page.getByLabel('Adicionar comentário')).toBeVisible();
  await expect(page.locator('.ticket-context')).toContainText(companyName);
  expect((await page.locator('.ticket-context').boundingBox())!.y).toBeGreaterThan(
    (await page.locator('.comments').boundingBox())!.y,
  );
  const html = await (await page.request.get(page.url())).text();
  for (const text of [
    'Classificação técnica',
    'Salvar classificação',
    'Corrigir localização',
    'Materiais usados',
  ])
    expect(html).not.toContain(text);
  expect(html).not.toMatch(/<a\b[^>]*href="[^"]*aba=detalhes[^"]*"/);
}

async function createFromForm(page: Page, role: 'admin' | 'manager') {
  await expect(page.getByRole('heading', { name: 'Abrir chamado', exact: true })).toBeVisible();
  const teams = page.locator('input[name="teamId"]');
  await expect(teams).toHaveCount(2);
  for (const [index, name] of ['TI', 'Elétrica'].entries())
    await expect(teams.nth(index)).toHaveAccessibleName(new RegExp(`^${name}`));
  await expect(page.locator('input[name="teamId"]:checked')).toHaveCount(0);
  for (const input of await teams.all()) await expect(input).toHaveAttribute('required', '');
  await page.getByLabel('Onde está o problema?', { exact: true }).selectOption(companyId);
  const description = `Chamado comum criado pela interface ${role}`;
  await page.getByLabel('O que aconteceu?', { exact: true }).fill(description);
  await page.locator(`input[name="teamId"][value="${ti}"]`).check();
  await page.locator('input[name="impact"][value="PARCIAL"]').check();
  await page.getByRole('button', { name: 'Enviar chamado', exact: true }).click();
  await expect(page).toHaveURL(/\/chamados\/[^/?]+\?criado=1$/);
  await expect(
    page.getByRole('status').filter({ hasText: 'Chamado registrado com sucesso' }),
  ).toBeVisible();
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { id: new URL(page.url()).pathname.split('/').at(-1)! },
  });
  expect(ticket).toMatchObject({
    requesterId: users[role],
    openedByUserId: users[role],
    origin: 'PORTAL',
    status: 'NOVO',
    teamId: ti,
    companyId,
    description,
  });
}

test('ADMIN: entradas no início, cabeçalho e menu lateral; abertura comum preserva o rápido', async ({
  page,
}) => {
  await login(page, 'admin', '/');
  await expect(
    page.locator('.hero').getByRole('link', { name: 'Abrir chamado', exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.hero').getByRole('link', { name: 'Atendimento rápido', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.quick-sidebar').filter({ hasText: 'Abrir chamado' })).toBeVisible();
  await page.goto('/chamados');
  const heading = page.locator('.page-heading');
  await expect(heading.getByRole('link', { name: 'Atendimento rápido', exact: true })).toHaveClass(
    /primary/,
  );
  await heading.getByRole('link', { name: 'Abrir chamado', exact: true }).click();
  await expect(page.locator('.sidebar a[href="/chamados/novo"]')).toHaveAttribute(
    'aria-current',
    'page',
  );
  const active = page.locator('.sidebar a[aria-current="page"]');
  await expect(active).toHaveCount(1);
  await expect(active).toHaveAttribute('href', '/chamados/novo');
  await createFromForm(page, 'admin');
});

test('TI: nenhum link de abertura comum no início, fila ou menus; URL continua acessível', async ({
  page,
}) => {
  await login(page, 'tech', '/');
  for (const path of ['/', '/chamados']) {
    await page.goto(path);
    await expect(
      page.getByRole('link', { name: 'Abrir chamado', exact: true, includeHidden: true }),
    ).toHaveCount(0);
    await expect(
      page
        .locator('.hero, .page-heading')
        .getByRole('link', { name: 'Atendimento rápido', exact: true }),
    ).toBeVisible();
  }
  await page.goto('/chamados/novo');
  await expect(page.getByRole('heading', { name: 'Abrir chamado', exact: true })).toBeVisible();
});

test('GESTOR: menu, abertura comum em filial sem vínculo e lista só dos próprios sem filtros de fila', async ({
  page,
}) => {
  // A manager does not need a company contract to choose any active company.
  await db.user.update({ where: { id: users.manager }, data: { primaryCompanyId: null } });
  await login(page, 'manager');
  await expect(page.getByRole('heading', { name: 'Meus chamados', exact: true })).toBeVisible();
  await expect(page.locator('.desktop-nav').getByRole('link')).toHaveText([
    'Meus chamados',
    'Estoque',
    'Indicadores',
    'Relatórios',
  ]);
  await expect(page.locator('.quick-sidebar').filter({ hasText: 'Abrir chamado' })).toBeVisible();
  await expect(page.locator('.desktop-nav .quick-sidebar')).toHaveCount(0);
  await expect(page.locator('.queue-filter-bar, nav[aria-label="Filtrar chamados"]')).toHaveCount(
    0,
  );
  await page
    .locator('.page-heading')
    .getByRole('link', { name: 'Abrir chamado', exact: true })
    .click();
  await createFromForm(page, 'manager');
  await page.goto('/chamados');
  const own = await db.ticket.findMany({ where: { requesterId: users.manager } });
  expect(
    (
      await page
        .locator('.ticket-row')
        .evaluateAll((links) => links.map((a) => a.getAttribute('href')))
    ).sort(),
  ).toEqual(own.map((t) => `/chamados/${t.id}`).sort());
});

test('GESTOR: duas abas, fallback seguro, comentário e confirmação após resolução técnica', async ({
  page,
}) => {
  await login(page, 'manager', `/chamados/${tickets.manager.id}?aba=detalhes`);
  await requesterDetail(page);
  await page.getByLabel('Adicionar comentário').fill('Informação adicional enviada pelo Gestor.');
  await page.getByRole('button', { name: 'Enviar comentário', exact: true }).click();
  await expect(page.locator('.comments')).toContainText(
    'Informação adicional enviada pelo Gestor.',
  );
  await page.goto(`/chamados/${tickets.manager.id}?aba=historico`);
  await expect(page.locator('.timeline')).toBeVisible();
  await claimTicket(users.tech, tickets.manager.id);
  await changeStatus(users.tech, tickets.manager.id, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Problema corrigido e validado pela equipe.',
  });
  await page.goto(`/chamados/${tickets.manager.id}`);
  await expect(page.locator('.confirmation-banner')).toBeVisible();
  await page.getByRole('button', { name: 'Resolveu', exact: true }).click();
  await expect(page.locator('.confirmation-banner')).toHaveCount(0);
  expect(
    (await db.ticket.findUniqueOrThrow({ where: { id: tickets.manager.id } })).confirmationStatus,
  ).toBe('CONFIRMADA');
});

for (const role of ['employee', 'otherManager'] as const) {
  test(`GESTOR: detalhe, notificação e busca do ${role} não expõem dados; parâmetros não ampliam escopo`, async ({
    page,
  }) => {
    await login(page, 'manager');
    const ticket = tickets[role];
    for (const path of [`/chamados/${ticket.id}`, `/notificacoes/${ticket.id}`]) {
      await page.goto(path);
      await expect(missing(page)).toBeVisible();
      expect(await (await page.request.get(path)).text()).not.toContain(ticket.description);
    }
    for (const query of [`q=${ticket.number}`, `filtro=novos&teamId=${ti}&q=${ticket.number}`]) {
      await page.goto(`/chamados?${query}`);
      await expect(page.getByRole('heading', { name: 'Meus chamados', exact: true })).toBeVisible();
      await expect(
        page.locator('.queue-filter-bar, nav[aria-label="Filtrar chamados"]'),
      ).toHaveCount(0);
      // Requester filters retain the employee behavior: search input is ignored, never widens scope.
      const hrefs = await page
        .locator('.ticket-row')
        .evaluateAll((links) => links.map((a) => a.getAttribute('href')));
      const own = await db.ticket.findMany({ where: { requesterId: users.manager } });
      expect(hrefs.every((href) => own.some((t) => href === `/chamados/${t.id}`))).toBe(true);
      expect(hrefs).not.toContain(`/chamados/${ticket.id}`);
      expect(await (await page.request.get(`/chamados?${query}`)).text()).not.toContain(
        ticket.description,
      );
    }
  });
}

test('GESTOR: início e gestão preservados; atendimento rápido continua bloqueado', async ({
  page,
}) => {
  await login(page, 'manager', '/');
  await expect(page).toHaveURL(/\/gestor$/);
  for (const path of ['/gestor', '/gestor/chamados']) {
    await page.goto(path);
    await expect(missing(page)).toHaveCount(0);
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }
  await page.goto('/atendimento-rapido');
  await expect(missing(page)).toBeVisible();
});

test('revisão HTTP do GESTOR é por usuário; demais gates 401/403 ficam preservados', async ({
  page,
  request,
}) => {
  expect((await request.get('/api/operacao/revisao')).status()).toBe(401);
  await login(page, 'manager');
  const response = await page.request.get('/api/operacao/revisao');
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  const user = await db.user.findUniqueOrThrow({ where: { id: users.manager } });
  const organization = await db.organization.findUniqueOrThrow({ where: { id: organizationId } });
  expect(user.ticketRevision).not.toBe(organization.ticketRevision);
  expect(await response.json()).toEqual({
    revision: `${user.ticketRevision}:${localDate(new Date())}`,
  });
  const before = (await response.json()).revision;
  await addComment(
    users.tech,
    tickets.employee.id,
    'Atualização de outro solicitante sem avisar o Gestor.',
  );
  expect((await (await page.request.get('/api/operacao/revisao')).json()).revision).toBe(before);
  expect(
    (
      await page.request.post('/api/estoque/uso-avulso', {
        headers: { origin: new URL(page.url()).origin },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.post('/api/estoque/uso-avulso', {
        headers: { origin: new URL(page.url()).origin },
      })
    ).status(),
  ).toBe(401);
  await db.user.update({ where: { id: users.otherManager }, data: { mustChangePassword: true } });
  try {
    await page.context().clearCookies();
    await login(page, 'otherManager', '/alterar-senha');
    expect((await page.request.get('/api/operacao/revisao')).status()).toBe(403);
  } finally {
    await db.user.update({
      where: { id: users.otherManager },
      data: { mustChangePassword: false },
    });
  }
});

test('FUNCIONARIO: navegação e detalhe de solicitante preservados', async ({ page }) => {
  await login(page, 'employee');
  await expect(page.locator('.desktop-nav').getByRole('link')).toHaveText([
    'Visão geral',
    'Meus chamados',
  ]);
  await expect(
    page.locator('.page-heading').getByRole('link', { name: 'Abrir chamado', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.ticket-row')).toHaveCount(1);
  await page.goto(`/chamados/${tickets.employee.id}?aba=detalhes`);
  await requesterDetail(page);
});

for (const width of [390, 1440]) {
  for (const role of ['admin', 'manager'] as const) {
    test(`${role} ${width}px: navegação completa, axe, sem overflow e capturas`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await login(page, role);
      const mobile = page.locator('.mobile-nav');
      expect(await mobile.getByRole('link', { includeHidden: true }).count()).toBeLessThanOrEqual(
        6,
      );
      const labels =
        role === 'admin'
          ? ['Visão geral', 'Chamados', '+ Rápido', 'Estoque']
          : ['Meus chamados', '+ Abrir chamado', 'Estoque', 'Indicadores'];
      for (const name of labels)
        await expect(
          mobile.getByRole('link', { name, exact: true, includeHidden: true }),
        ).toHaveCount(1);
      if (role === 'admin' && width < 1024) {
        // Administração, Indicadores e Relatórios ficam no menu Mais.
        await mobile.getByRole('button', { name: 'Mais', exact: true }).click();
        const more = page.locator('#mobile-more-menu');
        for (const name of ['Administração', 'Indicadores', 'Relatórios'])
          await expect(more.getByRole('link', { name, exact: true })).toHaveCount(1);
        await mobile.getByRole('button', { name: 'Mais', exact: true }).click();
      }
      if (role === 'admin') await expect(mobile.locator('a[href="/chamados/novo"]')).toHaveCount(0);
      else await expect(mobile.locator('a[href="/chamados/novo"]')).toHaveClass(/quick/);
      const screens =
        role === 'admin'
          ? [
              ['inicio', '/'],
              ['fila-menu', '/chamados'],
            ]
          : [
              ['meus-menu', '/chamados'],
              ['formulario', '/chamados/novo'],
              ['detalhe', `/chamados/${tickets.manager.id}?aba=detalhes`],
              ['confirmacao', `/chamados/${pendingId}`],
            ];
      for (const [screen, path] of screens) {
        await page.goto(path);
        await expect(page.locator('main h1')).toBeVisible();
        if (role === 'manager' && width === 390) {
          const active = page
            .locator(width === 390 ? '.mobile-nav' : '.desktop-nav')
            .locator('[aria-current="page"]');
          await expect(active).toHaveCount(1);
          await expect(active).toHaveAttribute(
            'href',
            screen === 'formulario' ? '/chamados/novo' : '/chamados',
          );
        }
        if (role === 'manager' && width === 1440) {
          const active = page.locator('.desktop-nav [aria-current]');
          const quick = page.locator('.quick-sidebar[href="/chamados/novo"]');
          await expect(quick).toBeVisible();
          await expect(page.locator('.desktop-nav .quick-sidebar')).toHaveCount(0);
          if (screen === 'formulario') {
            await expect(active).toHaveCount(0);
            await expect(quick).toHaveAttribute('aria-current', 'page');
            await expect(quick).toHaveClass(/active/);
          } else {
            await expect(active).toHaveCount(1);
            await expect(active).toHaveAttribute('href', '/chamados');
            await expect(active).toHaveAttribute('aria-current', 'page');
            await expect(quick).not.toHaveAttribute('aria-current');
            if (screen === 'meus-menu') {
              const linkBox = await active.boundingBox();
              const quickBox = await quick.boundingBox();
              expect(linkBox).not.toBeNull();
              expect(quickBox).not.toBeNull();
              expect(quickBox!.y).toBeGreaterThanOrEqual(linkBox!.y + linkBox!.height + 8);
            }
          }
        }
        if (role === 'admin') {
          const entry = page.locator(screen === 'inicio' ? '.hero' : '.page-heading');
          if (screen === 'inicio') {
            await expect(entry.getByRole('heading', { level: 2 })).toHaveText(
              'Registre ou abra um chamado',
            );
            await expect(entry.locator('p')).toHaveText(
              'Abra uma solicitação ou registre um atendimento rápido.',
            );
          } else {
            await expect(
              entry.getByRole('link', { name: 'Abrir chamado', exact: true }),
            ).toHaveClass(/secondary/);
          }
          await expect(
            entry.getByRole('link', { name: 'Abrir chamado', exact: true }),
          ).toBeVisible();
          await expect(
            entry.getByRole('link', { name: 'Atendimento rápido', exact: true }),
          ).toBeVisible();
        }
        if (screen === 'confirmacao')
          await expect(page.locator('.confirmation-banner')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        if (width === 390)
          expect(await mobile.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        expect(
          (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
            .violations,
        ).toEqual([]);
        await page.screenshot({
          path: `test-results/screenshots/abrir-chamado-${role}-${screen}-${width}.png`,
          style: '.skip-link:not(:focus) { visibility: hidden; }',
        });
      }
    });
  }
}
