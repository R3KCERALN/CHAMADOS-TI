import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { stockFixture } from '../stock-fixtures';
import { syntheticCnpj } from '../fixtures';
import { db } from '../../src/lib/db';
import { hashPassword } from '../../src/lib/auth-service';
import { createTicket, claimTicket, changeStatus } from '../../src/lib/services';
let f: Awaited<ReturnType<typeof stockFixture>>;
let stranger: string;
let ticketUrl: string;
let ticketId: string;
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
test.beforeAll(async () => {
  f = await stockFixture();
  const company = await db.company.create({
    data: {
      organizationId: f.organizationId,
      displayName: 'Confirmação E2E',
      cnpj: syntheticCnpj(),
    },
  });
  await db.user.update({ where: { id: f.employee }, data: { primaryCompanyId: company.id } });
  const base = await db.user.findUniqueOrThrow({ where: { id: f.employee } });
  stranger = (
    await db.user.create({
      data: {
        organizationId: f.organizationId,
        departmentId: base.departmentId,
        primaryCompanyId: company.id,
        name: 'Outro funcionário',
        username: `test.${randomUUID().replaceAll('-', '')}`,
        role: 'FUNCIONARIO',
        passwordHash: await hashPassword(password),
        mustChangePassword: false,
      },
    })
  ).id;
  const ticket = await createTicket(f.employee, {
    description: 'Impressora do financeiro não imprime.',
    impact: 'BAIXO',
    companyId: company.id,
    teamId: f.ti,
  });
  ticketId = ticket.id;
  ticketUrl = `/chamados/${ticket.id}`;
  await claimTicket(f.tech, ticket.id);
  await changeStatus(f.tech, ticket.id, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
});
test.afterAll(() => db.$disconnect());

test('confirmação dupla: o solicitante recusa, o técnico resolve de novo e o solicitante confirma', async ({
  page,
}) => {
  const banner = page.getByText('O técnico marcou como resolvido.');
  // O técnico vê o selo e o prazo, mas não responde pelo solicitante.
  await login(page, f.tech);
  await page.goto(ticketUrl);
  await expect(
    page.locator('.status').filter({ hasText: 'Resolvido, aguardando confirmação' }),
  ).toBeVisible();
  await expect(page.getByText(/confirmação até/)).toBeVisible();
  await expect(banner).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Resolveu', exact: true })).toHaveCount(0);
  await logout(page);

  // O solicitante vê a faixa com as duas respostas.
  await login(page, f.employee);
  await page.goto(ticketUrl);
  await expect(banner).toBeVisible();
  await expect(page.getByText('Se não responder, fecha sozinho em 3 dias.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resolveu', exact: true })).toBeVisible();
  await page.getByText('Continua com problema', { exact: true }).click();
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations).toEqual([]);
  const reason = page.getByLabel('O que continua errado?');
  const send = page.getByRole('button', { name: 'Enviar', exact: true });
  // Vazio, o navegador impede o envio; só espaços chegam ao servidor, que recusa.
  await send.click();
  expect(await reason.evaluate((el: HTMLTextAreaElement) => el.validity.valueMissing)).toBe(true);
  await reason.fill('   ');
  await send.click();
  await expect(page.getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible();
  await expect(banner).toBeVisible();
  // Com motivo, o chamado volta ao atendimento e a linha do tempo guarda o motivo.
  await reason.fill('A impressora continua travando.');
  await send.click();
  await expect(banner).toHaveCount(0);
  await expect(page.locator('.status').filter({ hasText: /^Em atendimento$/ })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Seções do chamado', exact: true })
    .getByRole('link', { name: /^Histórico/ })
    .click();
  const history = page.locator('.timeline');
  await expect(history.getByText('Solicitante informou que continua com problema')).toBeVisible();
  await expect(history.getByText('A impressora continua travando.')).toBeVisible();
  await logout(page);

  // O técnico resolve de novo; o solicitante confirma.
  await changeStatus(f.tech, ticketId, {
    status: 'RESOLVIDO',
    note: 'Serviço concluído no teste.',
    complexity: 'BAIXA',
  });
  await login(page, f.employee);
  await page.goto(ticketUrl);
  await expect(banner).toBeVisible();
  await page.getByRole('button', { name: 'Resolveu', exact: true }).click();
  await expect(banner).toHaveCount(0);
  await expect(page.locator('.status').filter({ hasText: 'Resolvido, confirmado' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Seções do chamado', exact: true })
    .getByRole('link', { name: /^Histórico/ })
    .click();
  await expect(page.locator('.timeline')).toContainText('Confirmado pelo solicitante');
  await logout(page);
});

test('outro funcionário não encontra o chamado', async ({ page }) => {
  await login(page, stranger);
  await page.goto(ticketUrl);
  await expect(page.getByRole('heading', { name: 'Não encontramos este registro.' })).toBeVisible();
});
