import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import PDFDocument from 'pdfkit';
import { db } from '../../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../../src/lib/config';
import { hashPassword } from '../../src/lib/auth-service';
import type { Role } from '../../src/generated/prisma/client';
import { syntheticCnpj, teamId } from '../fixtures';

type Account = 'tech' | 'admin' | 'manager' | 'employee';
const users = {} as Record<Account, { id: string; username: string }>;
const suffix = randomBytes(6).toString('hex');
const companyName = `Filial pedidos ${suffix}`;
const item = `Cabo elétrico E2E ${suffix}`;
const note = 'Material aprovado para substituir o cabo danificado.';
let companyId: string;
let unitId: string;

test.beforeAll(async () => {
  if (!/^central_test_\d+_[a-f0-9]{8}$/.test(process.env.TEST_DATABASE_NAME || ''))
    throw new Error('Banco de teste obrigatório');
  const company = await db.company.create({
    data: { organizationId, displayName: companyName, cnpj: syntheticCnpj() },
  });
  companyId = company.id;
  unitId = (await db.unit.create({ data: { companyId, name: 'Depósito dos pedidos' } })).id;
  const department = await db.department.create({
    data: { organizationId, name: `Pedidos E2E ${suffix}` },
  });
  const eletrica = await teamId(organizationId, 'ELETRICA');
  const passwordHash = await hashPassword(process.env.TEST_PASSWORD!);
  for (const [account, role] of [
    ['tech', 'TI'],
    ['admin', 'ADMIN'],
    ['manager', 'GESTOR'],
    ['employee', 'FUNCIONARIO'],
  ] as [Account, Role][]) {
    users[account] = await db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        primaryCompanyId: companyId,
        name: `Pedidos ${account}`,
        username: `pc.e2e.${account}.${suffix}`,
        passwordHash,
        mustChangePassword: false,
        role,
        teamId: role === 'TI' ? eletrica : null,
      },
      select: { id: true, username: true },
    });
  }
});

test.afterAll(() => db.$disconnect());

async function login(page: Page, account: Account) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(users[account].username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}

function budgetPdf(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
    document.font('Helvetica').fontSize(16).text('Orçamento de material para teste');
    document.fontSize(12).text(`Item: ${item}`).text('Quantidade: 2,5 m');
    document.end();
  });
}

test('Elétrica cria com PDF pela tela; ADMIN aprova pela lista e técnico acompanha a decisão', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'tech');
  await page.locator('.mobile-nav').getByRole('link', { name: 'Pedidos', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pedidos', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Novo pedido', exact: true }).click();
  await expect(page).toHaveURL(/\/pedidos\/novo$/);
  await page.getByLabel('Filial', { exact: true }).selectOption(companyId);
  await page.getByLabel('Unidade (opcional)', { exact: true }).selectOption(unitId);
  await page
    .getByLabel('Local de uso dentro da filial', { exact: true })
    .fill('Balcão de entregas');
  await page.getByLabel('Item', { exact: true }).fill(item);
  await page.getByLabel('Quantidade', { exact: true }).fill('2,5');
  await page.getByLabel('Unidade de medida (opcional)', { exact: true }).fill('m');
  await page
    .getByLabel('Motivo', { exact: true })
    .fill('Substituir o cabo danificado do balcão de entregas.');
  const pdf = await budgetPdf();
  await page.getByLabel('Orçamento (opcional)', { exact: true }).setInputFiles({
    name: 'orcamento-pedido.pdf',
    mimeType: 'application/pdf',
    buffer: pdf,
  });
  const createdResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/pedidos-compra' &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Registrar pedido', exact: true }).click();
  expect((await createdResponse).status()).toBe(201);
  await expect(page).toHaveURL(/\/pedidos\/[^/?]+\?criado=1$/);
  const requestPath = new URL(page.url()).pathname;
  await expect(
    page.getByRole('status').filter({ hasText: 'Pedido registrado com sucesso.' }),
  ).toBeVisible();
  await expect(page.locator('.page-heading .status')).toHaveText('Solicitado');
  await expect(page.getByRole('heading', { name: item, exact: true })).toBeVisible();

  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Baixar orçamento (PDF)', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('orcamento.pdf');
  expect(await download.failure()).toBeNull();
  expect(await readFile((await download.path())!)).toEqual(pdf);

  await page.goto('/pedidos');
  const card = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: item, exact: true }) });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Solicitado');
  await expect(card).toContainText('2,5 m');
  await expect(card).toContainText(companyName);
  await expect(card).toContainText('Balcão de entregas');
  await expect(
    card.getByRole('link', { name: `Ver pedido de ${item}`, exact: true }),
  ).toHaveAttribute('href', requestPath);

  await login(page, 'admin');
  await page.goto('/pedidos');
  await page.getByLabel('Filial', { exact: true }).selectOption(companyId);
  await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
  const adminCard = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: item, exact: true }) });
  await expect(adminCard).toHaveCount(1);
  await adminCard.getByRole('link', { name: `Ver pedido de ${item}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${requestPath}$`));
  await page.getByLabel('Observação da aprovação (opcional)', { exact: true }).fill(note);
  await page.getByRole('button', { name: 'Aprovar pedido', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Decisão registrada com sucesso.' }),
  ).toBeVisible();
  await expect(page.locator('.page-heading .status')).toHaveText('Aprovado');
  await expect(page.getByText(note, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprovar pedido', exact: true })).toHaveCount(0);

  await login(page, 'tech');
  await page.goto('/pedidos');
  await expect(card).toContainText('Aprovado');
  await card.getByRole('link', { name: `Ver pedido de ${item}`, exact: true }).click();
  await expect(page.locator('.page-heading .status')).toHaveText('Aprovado');
  await expect(page.getByText(note, { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Analisar pedido', exact: true })).toHaveCount(0);
});

for (const [account, role] of [
  ['manager', 'GESTOR'],
  ['employee', 'FUNCIONARIO'],
] as const) {
  test(`${role} não vê Pedidos nos menus e recebe 404 em /pedidos`, async ({ page }) => {
    await login(page, account);
    await expect(
      page.locator('.desktop-nav, .mobile-nav').locator('a[href="/pedidos"]'),
    ).toHaveCount(0);
    const response = await page.goto('/pedidos');
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole('heading', { name: 'Não encontramos este registro.', exact: true }),
    ).toBeVisible();
  });
}
