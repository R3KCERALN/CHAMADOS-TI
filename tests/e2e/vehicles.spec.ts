import { test, expect, type Page } from '@playwright/test';
import { stockFixture } from '../stock-fixtures';
import { db } from '../../src/lib/db';
let f: Awaited<ReturnType<typeof stockFixture>>;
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
});
test.afterAll(() => db.$disconnect());
test('cadastro de veículos: admin cria, edita e desativa; código fixo na edição; técnico recebe 404', async ({
  page,
}) => {
  await login(page, f.admin);
  await page.goto('/admin/veiculos');
  await expect(page.getByRole('heading', { name: 'Veículos', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Veículos', exact: true })).toBeVisible();
  await page.getByLabel('Placa ou código', { exact: true }).fill('abc-1d23');
  await page.getByLabel('Descrição', { exact: true }).fill('Caminhão cara de sapo');
  await page.getByRole('button', { name: 'Criar veículo', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Veículo salvo');
  const card = page.locator('section.panel', { hasText: 'ABC1D23 · Caminhão cara de sapo' });
  await expect(
    card.getByRole('heading', { name: 'ABC1D23 · Caminhão cara de sapo' }),
  ).toBeVisible();
  // Na edição o código aparece só como texto: nenhum campo editável.
  await expect(card.getByLabel('Placa ou código')).toHaveCount(0);
  await expect(card.getByText('ABC1D23', { exact: true })).toBeVisible();
  await card.getByLabel('Descrição', { exact: true }).fill('Caminhão baú');
  await card.getByLabel('Ativo', { exact: true }).uncheck();
  await card.getByRole('button', { name: 'Salvar veículo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ABC1D23 · Caminhão baú' })).toBeVisible();
  const saved = await db.vehicle.findFirstOrThrow({
    where: { organizationId: f.organizationId, code: 'ABC1D23' },
  });
  expect(saved).toMatchObject({ description: 'Caminhão baú', active: false });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'ABC1D23 · Caminhão baú' })).toBeVisible();
  await expect(page.getByLabel('Ativo', { exact: true }).last()).not.toBeChecked();
  // A busca encontra o veículo mesmo digitando a placa com hífen.
  await page.goto('/admin/veiculos?q=abc-1d23');
  await expect(page.getByRole('heading', { name: 'ABC1D23 · Caminhão baú' })).toBeVisible();
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, f.tech);
  // O loading.tsx de (private) já enviou o status 200 antes do notFound(): vale o conteúdo da página 404.
  await page.goto('/admin/veiculos');
  await expect(page.getByRole('heading', { name: 'Não encontramos este registro.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Veículos', level: 1 })).toHaveCount(0);
  await expect(page.getByLabel('Placa ou código')).toHaveCount(0);
});
