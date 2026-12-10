import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { stockFixture } from '../stock-fixtures';
import { syntheticCnpj, teamId } from '../fixtures';
import { db } from '../../src/lib/db';
import { hashPassword } from '../../src/lib/auth-service';
import { createTicket, moveTicketTeam } from '../../src/lib/services';
let f: Awaited<ReturnType<typeof stockFixture>>;
let fleetTech: string;
let fleetTeam: string;
let abc: { id: string };
let withoutVehicleUrl: string;
const password = process.env.TEST_PASSWORD!;
async function login(page: Page, id: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}
async function logout(page: Page) {
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
}
// Os códigos são únicos por organização e o cadastro e2e (vehicles.spec) pode já tê-los criado.
const vehicle = (code: string, description: string) =>
  db.vehicle.upsert({
    where: { organizationId_code: { organizationId: f.organizationId, code } },
    create: { organizationId: f.organizationId, code, description },
    update: { description, active: true },
  });
test.beforeAll(async () => {
  f = await stockFixture();
  const company = await db.company.create({
    data: { organizationId: f.organizationId, displayName: 'Veículo E2E', cnpj: syntheticCnpj() },
  });
  await db.user.update({ where: { id: f.employee }, data: { primaryCompanyId: company.id } });
  fleetTeam = await teamId(f.organizationId, 'FROTA');
  fleetTech = (
    await db.user.create({
      data: {
        organizationId: f.organizationId,
        departmentId: (await db.user.findUniqueOrThrow({ where: { id: f.tech } })).departmentId,
        name: 'Técnico da Frota',
        username: `test.${randomUUID().replaceAll('-', '')}`,
        role: 'TI',
        teamId: fleetTeam,
        passwordHash: await hashPassword(password),
        mustChangePassword: false,
      },
    })
  ).id;
  abc = await vehicle('ABC1D23', 'Caminhão cara de sapo');
  await vehicle('EMP03', 'Empilhadeira do galpão');
  // Chamado que entra na Frota vindo da TI: fica sem veículo.
  const ticket = await createTicket(f.employee, {
    description: 'Revisão do pátio pedida pela TI por engano.',
    impact: 'BAIXO',
    teamId: f.ti,
  });
  await moveTicketTeam(f.admin, ticket.id, fleetTeam);
  withoutVehicleUrl = `/chamados/${ticket.id}`;
});
test.afterAll(() => db.$disconnect());
test('abertura: campo Veículo só aparece na Frota, é obrigatório e o detalhe mostra o veículo', async ({
  page,
}) => {
  await login(page, f.employee);
  await page.goto('/chamados/novo');
  const teamGroup = page.getByRole('group', { name: 'Para qual equipe é o chamado?' });
  await expect(page.getByLabel('Veículo', { exact: true })).toHaveCount(0);
  await page.getByLabel('O que aconteceu?').fill('Caminhão com ruído estranho no freio.');
  await page.getByLabel('Posso continuar').check();
  await teamGroup.getByRole('radio', { name: /^Frota/ }).check();
  const field = page.getByLabel('Veículo', { exact: true });
  await expect(field).toBeVisible();
  await expect(field).toHaveAttribute('required', '');
  // Sem veículo o navegador impede o envio.
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(page).toHaveURL(/\/chamados\/novo/);
  // Trocar de equipe esconde o campo e nenhum vehicleId segue no envio.
  await teamGroup.getByRole('radio', { name: /^TI/ }).check();
  await expect(page.getByLabel('Veículo', { exact: true })).toHaveCount(0);
  const posted = page.waitForRequest((r) => r.method() === 'POST' && !!r.postData());
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  expect((await posted).postData()).not.toContain('vehicleId');
  await expect(page.getByRole('status')).toContainText('Chamado registrado');
  await expect(page.getByText(/^Veículo:/)).toHaveCount(0);
  // Frota com veículo escolhido na lista.
  await page.goto('/chamados/novo');
  await page.getByLabel('O que aconteceu?').fill('Caminhão com ruído estranho no freio.');
  await page.getByLabel('Posso continuar').check();
  await teamGroup.getByRole('radio', { name: /^Frota/ }).check();
  await page.getByLabel('Veículo', { exact: true }).fill('ABC1D23 · Caminhão cara de sapo');
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(page.getByRole('status')).toContainText('Chamado registrado');
  await expect(page.getByText('Veículo: ABC1D23 · Caminhão cara de sapo')).toBeVisible();
  // O solicitante vê o veículo, mas não o formulário de correção.
  await expect(page.getByRole('button', { name: 'Salvar veículo' })).toHaveCount(0);
  await expect(page.getByText('Informe o veículo')).toHaveCount(0);
  const ticket = await db.ticket.findFirstOrThrow({
    where: { requesterId: f.employee, vehicleId: abc.id },
  });
  expect(ticket.teamId).toBe(fleetTeam);
  await logout(page);
  // O técnico da Frota corrige o veículo e a linha do tempo registra a troca.
  await login(page, fleetTech);
  await page.goto(`/chamados/${ticket.id}?aba=detalhes`);
  await page.getByLabel('Veículo', { exact: true }).fill('EMP03');
  await page.getByRole('button', { name: 'Salvar veículo' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Atualização registrada' }),
  ).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Seções do chamado', exact: true })
    .getByRole('link', { name: /^Histórico/ })
    .click();
  await expect(page.getByText('Veículo alterado de ABC1D23 para EMP03')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Seções do chamado', exact: true })
    .getByRole('link', { name: /^Atendimento/ })
    .click();
  await expect(page.getByText('Veículo: EMP03 · Empilhadeira do galpão')).toBeVisible();
});
test('chamado da Frota sem veículo avisa quem pode corrigir e o administrador vê as quatro equipes', async ({
  page,
}) => {
  await login(page, fleetTech);
  await page.goto(`${withoutVehicleUrl}?aba=detalhes`);
  await expect(page.getByText('Informe o veículo', { exact: true })).toBeVisible();
  await page.goto(`${withoutVehicleUrl}?aba=atendimento`);
  await expect(page.locator('.description')).toBeVisible();
  await expect(page.locator('.description')).toHaveText(
    'Revisão do pátio pedida pela TI por engano.',
  );
  await expect(page.getByText(/^Veículo:/)).toHaveCount(0);
  await logout(page);
  await login(page, f.employee);
  await page.goto(`${withoutVehicleUrl}?aba=detalhes`);
  await expect(page.locator('.description')).toBeVisible();
  await expect(page.locator('.description')).toHaveText(
    'Revisão do pátio pedida pela TI por engano.',
  );
  await expect(
    page
      .getByRole('navigation', { name: 'Seções do chamado', exact: true })
      .locator('[aria-current="page"]'),
  ).toContainText('Atendimento');
  await expect(page.getByText('Informe o veículo')).toHaveCount(0);
  await logout(page);
  await login(page, f.admin);
  await page.goto(withoutVehicleUrl);
  await page.getByText('Mais ações', { exact: true }).click();
  await page.getByText('Mudar de equipe', { exact: true }).click();
  const target = page.getByLabel('Nova equipe', { exact: true });
  await expect(target.locator('option')).toHaveText([
    'Selecione a equipe',
    'TI',
    'Elétrica',
    'Obras',
  ]);
});
test('atendimento rápido: veículo aparece para técnico da Frota e quando o administrador escolhe a Frota', async ({
  page,
}) => {
  await login(page, fleetTech);
  await page.goto('/atendimento-rapido');
  await expect(page.getByLabel('Veículo', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Veículo', { exact: true })).toHaveAttribute('required', '');
  await logout(page);
  await login(page, f.tech);
  await page.goto('/atendimento-rapido');
  await expect(page.getByLabel('O que está sendo atendido?')).toBeVisible();
  await expect(page.getByLabel('Veículo', { exact: true })).toHaveCount(0);
  await logout(page);
  await login(page, f.admin);
  await page.goto('/atendimento-rapido');
  await expect(page.getByLabel('Veículo', { exact: true })).toHaveCount(0);
  await page.getByLabel('Equipe do atendimento').selectOption({ label: 'Frota' });
  await expect(page.getByLabel('Veículo', { exact: true })).toBeVisible();
  await page.getByLabel('Equipe do atendimento').selectOption({ label: 'Obras' });
  await expect(page.getByLabel('Veículo', { exact: true })).toHaveCount(0);
});

test('Atendimento avisa sobre veículo só a quem resolve na Frota e remove o aviso após informar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const text = 'Este chamado da Frota precisa de um veículo antes de ser resolvido.';
  await login(page, fleetTech);
  await page.goto(`${withoutVehicleUrl}?aba=atendimento`);
  await page.getByRole('button', { name: 'Assumir chamado', exact: true }).click();
  await expect(page.locator('#resolution')).toBeVisible();
  const notice = page.locator('.primary-actions .notice').filter({ hasText: text });
  await expect(notice).toBeVisible();
  const link = notice.getByRole('link', { name: 'Informar veículo', exact: true });
  await expect(link).toHaveAttribute('href', `${withoutVehicleUrl}?aba=detalhes`);
  expect(
    await notice.evaluate(
      (el) =>
        !!(
          el.compareDocumentPosition(document.querySelector('#resolver form')!) &
          Node.DOCUMENT_POSITION_FOLLOWING
        ),
    ),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(await page.locator('.mobile-nav').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await notice.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: 'test-results/screenshots/finalfix-veiculo-390.png',
    style: '.skip-link:not(:focus) { visibility: hidden; }',
    fullPage: false,
  });
  await logout(page);
  await login(page, f.employee);
  await page.goto(`${withoutVehicleUrl}?aba=atendimento`);
  await expect(page.locator('.description')).toBeVisible();
  await expect(page.getByText(text, { exact: false })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Informar veículo', exact: true })).toHaveCount(0);
  await expect(page.locator('#resolution')).toHaveCount(0);
  await logout(page);
  await login(page, f.admin);
  await page.goto(`${withoutVehicleUrl}?aba=atendimento`);
  await expect(notice).toBeVisible();
  await logout(page);
  await login(page, fleetTech);
  await page.goto(`${withoutVehicleUrl}?aba=atendimento`);
  await link.click();
  await expect(page).toHaveURL(`${withoutVehicleUrl}?aba=detalhes`);
  await expect(page.getByText('Informe o veículo', { exact: true })).toBeVisible();
  await page.getByLabel('Veículo', { exact: true }).fill('ABC1D23');
  await page.getByRole('button', { name: 'Salvar veículo', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Atualização registrada' }),
  ).toBeVisible();
  await expect(page.getByText('Informe o veículo', { exact: true })).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Seções do chamado', exact: true })
    .getByRole('link', { name: /^Atendimento/ })
    .click();
  await expect(page.getByText('Veículo: ABC1D23 · Caminhão cara de sapo')).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.locator('#resolution')).toBeVisible();
  await logout(page);
  await login(page, f.tech);
  // A TI ticket without a vehicle still has its resolution form, without the Fleet notice.
  const nonFleet = await createTicket(f.employee, {
    description: 'Conexão da TI sem veículo para validar o aviso.',
    impact: 'BAIXO',
    teamId: f.ti,
  });
  await page.goto(`/chamados/${nonFleet.id}`);
  await page.getByRole('button', { name: 'Assumir chamado', exact: true }).click();
  await expect(page.locator('#resolution')).toBeVisible();
  await expect(notice).toHaveCount(0);
});
