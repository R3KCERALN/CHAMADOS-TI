import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import PDFDocument from 'pdfkit';
import { db } from '../../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../../src/lib/config';
import { hashPassword } from '../../src/lib/auth-service';
import { createWorkOrder } from '../../src/lib/work-orders';
import type { Role } from '../../src/generated/prisma/client';
import { syntheticCnpj, teamId } from '../fixtures';

// The dedicated Playwright project enables MANUTENCAO only on its own app server.
// Do not mutate process.env: other projects retain their current team gates.
type Account = 'opener' | 'tech' | 'peer' | 'outsider' | 'employee' | 'manager';
const users = {} as Record<Account, { id: string; username: string }>;
const suffix = randomBytes(6).toString('hex');
const privateCustomer = `CLIENTE_RESTRITO_OS_${suffix}`;
const privatePhone = '91987654321';
const ownCustomer = `CLIENTE_VISIVEL_OS_${suffix}`;
const ownPhone = '91912345678';
const privateModel = `Privado-${suffix}`;
const ownModel = `Proprio-${suffix}`;
let privateId: string;
let ownId: string;

function requestPdf(model: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
    document.font('Helvetica').fontSize(16).text('Pedido de manutenção para teste');
    document.fontSize(12).text(`Produto: Televisor — ${model}`);
    document.end();
  });
}

test.beforeAll(async () => {
  if (!/^central_test_\d+_[a-f0-9]{8}$/.test(process.env.TEST_DATABASE_NAME || ''))
    throw new Error('Banco de teste obrigatório');
  const company = await db.company.create({
    data: {
      organizationId,
      displayName: `Filial OS ${suffix}`,
      cnpj: syntheticCnpj(),
    },
  });
  const department = await db.department.create({
    data: { organizationId, name: `OS E2E ${suffix}` },
  });
  const maintenance = await teamId(organizationId, 'MANUTENCAO');
  const eletrica = await teamId(organizationId, 'ELETRICA');
  const passwordHash = await hashPassword(process.env.TEST_PASSWORD!);
  for (const [account, role, team, podeAbrirOS] of [
    ['opener', 'FUNCIONARIO', null, true],
    ['tech', 'TI', maintenance, false],
    ['peer', 'TI', maintenance, false],
    // Opening a person's own OS never grants access to another customer's OS.
    ['outsider', 'TI', eletrica, true],
    ['employee', 'FUNCIONARIO', null, false],
    ['manager', 'GESTOR', null, false],
  ] as [Account, Role, string | null, boolean][]) {
    users[account] = await db.user.create({
      data: {
        organizationId,
        departmentId: department.id,
        primaryCompanyId: company.id,
        name: account === 'opener' ? 'Paulo Henrique Portela (teste)' : `Pessoa OS ${account}`,
        username: `os.e2e.${account}.${suffix}`,
        role,
        teamId: team,
        podeAbrirOS,
        passwordHash,
        mustChangePassword: false,
      },
      select: { id: true, username: true },
    });
  }
  // Privacy fixtures are independent of the UI workflow and use a different technician queue.
  const pdf = await requestPdf(privateModel);
  const data = {
    assigneeId: users.peer.id,
    productType: 'Televisor',
    productBrand: 'Marca fictícia',
    productModel: privateModel,
    reportedDefect: 'O aparelho não liga ao conectar na tomada.',
    customerName: privateCustomer,
    customerPhone: privatePhone,
  };
  const attachment = {
    kind: 'PDF' as const,
    mime: 'application/pdf',
    data: pdf,
    size: pdf.length,
    originalName: 'pedido.pdf',
  };
  privateId = (await createWorkOrder(users.opener.id, data, attachment)).id;
  ownId = (
    await createWorkOrder(
      users.outsider.id,
      { ...data, productModel: ownModel, customerName: ownCustomer, customerPhone: ownPhone },
      attachment,
    )
  ).id;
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

async function openFromForm(page: Page, model: string, customerName: string, pdf: Buffer) {
  await page.goto('/os/novo');
  await expect(page.getByRole('heading', { name: 'Abrir OS', exact: true })).toBeVisible();
  await page.getByLabel('Tipo do produto', { exact: true }).fill('Televisor');
  await page.getByLabel('Marca', { exact: true }).fill('Marca fictícia');
  await page.getByLabel('Modelo', { exact: true }).fill(model);
  await page.getByLabel('Número de série (opcional)', { exact: true }).fill(`SERIE-${model}`);
  await page.getByLabel('Nome do cliente', { exact: true }).fill(customerName);
  await page.getByLabel('Telefone do cliente', { exact: true }).fill('(91) 90000-1111');
  await page
    .getByLabel('Defeito relatado', { exact: true })
    .fill('A imagem desliga durante o uso do televisor.');
  await page.getByLabel('Técnico responsável', { exact: true }).selectOption(users.tech.id);
  await page.getByLabel('Pedido (PDF ou imagem)', { exact: true }).setInputFiles({
    name: 'pedido-os.pdf',
    mimeType: 'application/pdf',
    buffer: pdf,
  });
  const created = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/os' && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Abrir OS', exact: true }).click();
  expect((await created).status()).toBe(201);
  await expect(page).toHaveURL(/\/os\/[^/?]+\?criado=1$/);
  await expect(
    page.getByRole('status').filter({ hasText: 'OS registrada com sucesso.' }),
  ).toBeVisible();
  await expect(page.locator('.page-heading .status')).toHaveText('Aberta');
  await expect(page.getByText(model, { exact: true })).toBeVisible();
  await expect(page.getByText(customerName, { exact: true })).toBeVisible();
  return new URL(page.url()).pathname;
}

async function technicianQueue(page: Page, status = '') {
  await page.goto('/os');
  await page.getByLabel('Técnico responsável', { exact: true }).selectOption(users.tech.id);
  await page.getByLabel('Status', { exact: true }).selectOption(status);
  await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`assigneeId=${users.tech.id}`));
}

test('Paulo abre com PDF; técnico avalia, muda prioridade, faz visita e conclui com relatório', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const firstModel = `Fila-${suffix}`,
    model = `Principal-${suffix}`;
  const customer = `Cliente fluxo OS ${suffix}`;
  const pdf = await requestPdf(model);
  await login(page, 'opener');
  await page.locator('.mobile-nav').getByRole('link', { name: 'OS', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ordens de serviço', exact: true })).toBeVisible();
  const firstPath = await openFromForm(page, firstModel, `Cliente da fila ${suffix}`, pdf);
  const path = await openFromForm(page, model, customer, pdf);
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Baixar pedido (PDF)', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('pedido.pdf');
  expect(await download.failure()).toBeNull();
  expect(await readFile((await download.path())!)).toEqual(pdf);

  await login(page, 'tech');
  await technicianQueue(page);
  const card = page.locator('article').filter({ hasText: model });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(customer);
  await expect(card).toContainText('Prioridade na minha fila: 2');
  await card.getByRole('link', { name: `Ver OS de Televisor ${model}`, exact: true }).click();
  await page.getByRole('button', { name: 'Iniciar avaliação', exact: true }).click();
  await expect(page.locator('.page-heading .status')).toHaveText('Em avaliação');
  await expect(page.getByRole('button', { name: 'Iniciar manutenção', exact: true })).toHaveCount(
    0,
  );
  const assessment = 'Falha de alimentação identificada; será necessário substituir o componente.';
  await page.getByLabel('Avaliação técnica', { exact: true }).fill(assessment);
  await page.getByRole('button', { name: 'Registrar avaliação', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Iniciar manutenção', exact: true })).toBeVisible();

  const priority = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Prioridade na minha fila', exact: true }) });
  await expect(priority).toContainText('Posição 2 de 2');
  await expect(priority.getByRole('button', { name: 'Descer', exact: true })).toBeDisabled();
  await priority.getByRole('button', { name: 'Subir', exact: true }).click();
  await expect(priority).toContainText('Posição 1 de 2');
  await expect(priority.getByRole('button', { name: 'Subir', exact: true })).toBeDisabled();
  await technicianQueue(page);
  const links = page.locator('article').getByRole('link');
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveAttribute('href', path);
  await expect(links.nth(1)).toHaveAttribute('href', firstPath);
  await links.nth(0).click();

  await page.getByRole('button', { name: 'Iniciar manutenção', exact: true }).click();
  await expect(page.locator('.page-heading .status')).toHaveText('Em manutenção');
  await page.getByRole('button', { name: 'Enviar para visita técnica', exact: true }).click();
  await expect(page.locator('.page-heading .status')).toHaveText('Em visita técnica');
  await page.getByRole('button', { name: 'Voltar à manutenção', exact: true }).click();
  await expect(page.locator('.page-heading .status')).toHaveText('Em manutenção');
  const conclusion = 'Componente substituído e televisor testado com imagem estável.';
  await page.getByLabel('Relatório de conclusão', { exact: true }).fill(conclusion);
  await page.getByRole('button', { name: 'Concluir OS', exact: true }).click();
  await expect(page.locator('.page-heading .status')).toHaveText('Concluída');
  await expect(page.getByText(conclusion, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Concluir OS', exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Prioridade na minha fila', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.timeline')).toContainText('Avaliação registrada');
  await expect(page.locator('.timeline')).toContainText('Prioridade alterada');
  await expect(page.locator('.timeline')).toContainText('OS concluída');
  await expect(page.locator('.timeline')).not.toContainText(customer);
  await expect(page.locator('.timeline')).not.toContainText('(91) 90000-1111');
  await technicianQueue(page, 'ABERTA');
  await expect(page.locator('article')).toHaveCount(1);
  await expect(page.locator('article')).toContainText(firstModel);
  await expect(page.locator('article')).toContainText('Prioridade na minha fila: 1');
});

for (const [account, role] of [
  ['employee', 'FUNCIONARIO'],
  ['manager', 'GESTOR'],
] as const) {
  test(`${role} não vê OS no menu e recebe 404 sem dados do cliente`, async ({ page }) => {
    await login(page, account);
    await expect(page.locator('nav a[href="/os"]')).toHaveCount(0);
    const response = await page.goto('/os');
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole('heading', { name: 'Não encontramos este registro.', exact: true }),
    ).toBeVisible();
    const html = await (await page.request.get('/os')).text();
    expect(html).not.toContain(privateCustomer);
    expect(html).not.toContain(privatePhone);
  });
}

test('técnico de outra equipe vê só a própria OS: filtros, HTML e anexo não expõem outro cliente', async ({
  page,
}) => {
  await login(page, 'outsider');
  for (const path of ['/os', `/os?assigneeId=${users.peer.id}&status=ABERTA`]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: 'Ordens de serviço', exact: true }),
    ).toBeVisible();
    await expect(page.locator('article')).toHaveCount(1);
    await expect(page.locator('article')).toContainText(ownCustomer);
    await expect(page.locator(`a[href="/os/${ownId}"]`)).toHaveCount(1);
    await expect(page.locator(`a[href="/os/${privateId}"]`)).toHaveCount(0);
    const html = await (await page.request.get(path)).text();
    expect(html).not.toContain(privateCustomer);
    expect(html).not.toContain(privatePhone);
    expect(html).not.toContain(privateModel);
  }
  const attachment = await page.request.get(`/api/os/${privateId}/anexo`);
  expect(attachment.status()).toBe(404);
  const body = await attachment.text();
  expect(body).not.toContain(privateCustomer);
  expect(body).not.toContain(privatePhone);
  await page.goto(`/os/${ownId}`);
  await expect(page.getByText(ownCustomer, { exact: true })).toBeVisible();
  await expect(page.getByText(ownPhone, { exact: true })).toBeVisible();
});
