import { test, expect, type Page } from '@playwright/test';
import { stockFixture } from '../stock-fixtures';
import { teamId } from '../fixtures';
import { db } from '../../src/lib/db';
import { ticketNumber } from '../../src/lib/labels';

let f: Awaited<ReturnType<typeof stockFixture>>;
let vehicleId: string;
let ticketId: string;
let number: number;
const password = process.env.TEST_PASSWORD!;
async function login(page: Page, id: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}
test.beforeAll(async () => {
  f = await stockFixture();
  const vehicle = await db.vehicle.upsert({
    where: { organizationId_code: { organizationId: f.organizationId, code: 'HIST01' } },
    create: {
      organizationId: f.organizationId,
      code: 'HIST01',
      description: 'Veículo do histórico',
    },
    update: {},
  });
  vehicleId = vehicle.id;
  const ticket = await db.ticket.create({
    data: {
      organizationId: f.organizationId,
      description: 'Descrição reservada ao operacional.',
      impact: 'BAIXO',
      openedByUserId: f.employee,
      requesterName: 'Solicitante reservado',
      teamId: await teamId(f.organizationId, 'FROTA'),
      vehicleId,
    },
  });
  ticketId = ticket.id;
  number = ticket.number;
});
// vehicles.spec (runs next) assumes the organization has no vehicles yet, so leave none behind.
test.afterAll(async () => {
  // Prisma trata `where: { vehicleId: undefined }` como "sem filtro": só apaga se o setup chegou ao fim.
  if (ticketId) await db.ticket.deleteMany({ where: { id: ticketId, vehicleId } });
  if (vehicleId) await db.vehicle.delete({ where: { id: vehicleId } });
  await db.$disconnect();
});

test('histórico do veículo: GESTOR vê o número como texto, ADMIN tem link; TI recebe 404', async ({
  page,
}) => {
  await login(page, f.manager);
  const response = await page.goto(`/gestor/veiculos/${vehicleId}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('cell', { name: ticketNumber(number), exact: true })).toBeVisible();
  const html = await page.content();
  // O menu tem Abrir chamado; nenhum link para o detalhe de um chamado pode aparecer.
  await expect(page.locator('a[href^="/chamados/"]:not([href="/chamados/novo"])')).toHaveCount(0);
  expect(html).not.toContain('Solicitante reservado');
  expect(html).not.toContain('Descrição reservada');
  // A lista também abre para o GESTOR e leva ao histórico.
  await page.goto('/gestor/veiculos');
  await expect(page.getByRole('link', { name: 'HIST01' })).toBeVisible();
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  await login(page, f.admin);
  await page.goto(`/gestor/veiculos/${vehicleId}`);
  await expect(page.locator(`a[href="/chamados/${ticketId}"]`)).toHaveText(ticketNumber(number));
  expect(await page.content()).toContain('href="/chamados/');
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  await login(page, f.tech);
  // The (private) loading.tsx already sent a 200 before notFound(): the 404 page content is what counts.
  const notFound = page.getByRole('heading', { name: 'Não encontramos este registro.' });
  for (const path of [`/gestor/veiculos/${vehicleId}`, '/gestor/veiculos']) {
    await page.goto(path);
    await expect(notFound).toBeVisible();
    await expect(page.getByText('HIST01')).toHaveCount(0);
  }
});

// Kept from the general management smoke test: this route requires Fleet enabled.
test('GESTOR: página de veículos fica disponível com Frota habilitada', async ({ page }) => {
  await login(page, f.manager);
  const path = '/gestor/veiculos';
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Não encontramos este registro.' })).toHaveCount(
    0,
  );
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
});
