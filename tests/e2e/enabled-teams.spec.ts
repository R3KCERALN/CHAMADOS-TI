import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { stockFixture } from '../stock-fixtures';
import { db } from '../../src/lib/db';
import { syntheticCnpj, teamId } from '../fixtures';
let f: Awaited<ReturnType<typeof stockFixture>>;
let fleet: string;
async function login(page: Page, id: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}
async function teamOptions(page: Page, selector: string) {
  await expect(page.locator(`${selector} option:not([value=""])`)).toHaveText(['TI', 'Elétrica']);
}
test.beforeAll(async () => {
  f = await stockFixture();
  fleet = await teamId(f.organizationId, 'FROTA');
  const company = await db.company.create({
    data: {
      organizationId: f.organizationId,
      displayName: 'Filial equipes habilitadas',
      cnpj: syntheticCnpj(),
    },
  });
  await db.user.update({ where: { id: f.admin }, data: { primaryCompanyId: company.id } });
});
test.afterAll(() => db.$disconnect());

test('ADMIN escolhe apenas TI e Elétrica na abertura, no rápido, nos usuários e nas categorias', async ({
  page,
}) => {
  await login(page, f.admin);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/chamados/novo');
  await expect(
    page.getByRole('group', { name: 'Para qual equipe é o chamado?' }).getByRole('radio'),
  ).toHaveCount(2);
  await expect(page.getByRole('radio', { name: /^TI/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /^Elétrica/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Frota|Obras/ })).toHaveCount(0);
  await mkdir('test-results/screenshots', { recursive: true });
  await page.screenshot({
    path: 'test-results/screenshots/equipes-abertura-390.png',
    fullPage: true,
  });
  await page.goto('/atendimento-rapido');
  await teamOptions(page, 'select[name="teamId"]');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/admin/usuarios/novo');
  await page.getByLabel('Perfil de acesso').selectOption('TI');
  await teamOptions(page, 'select[name="teamId"]');
  const nav = page.getByRole('navigation', { name: 'Cadastros da administração' });
  await expect(nav.getByRole('link', { name: 'Veículos' })).toHaveCount(0);
  await page.screenshot({
    path: 'test-results/screenshots/equipes-admin-1440.png',
    fullPage: true,
  });
  await page.goto('/admin/categorias');
  await teamOptions(page, 'select[name="teamId"]');
});
test('rotas de veículos ficam indisponíveis e a gestão não oferece link', async ({ page }) => {
  await login(page, f.admin);
  for (const path of ['/admin/veiculos', '/gestor/veiculos', '/gestor/veiculos/inexistente']) {
    await page.goto(path);
    await expect(
      page.getByRole('heading', { name: 'Não encontramos este registro.' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Criar veículo' })).toHaveCount(0);
  }
  await page.goto('/gestor');
  await expect(page.getByRole('link', { name: 'Veículos', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, f.manager);
  await page.goto('/gestor');
  await expect(page.getByRole('link', { name: 'Veículos', exact: true })).toHaveCount(0);
  await page.goto('/gestor/veiculos');
  await expect(page.getByRole('heading', { name: 'Não encontramos este registro.' })).toBeVisible();
});
test('filtros de equipes ocultam as desligadas e IDs forçados se comportam como desconhecidos', async ({
  page,
}) => {
  await login(page, f.admin);
  await page.goto('/chamados');
  await page.getByRole('button', { name: /^Filtros/ }).click();
  await teamOptions(page, 'select[name="teamId"]');
  await page.goto('/gestor');
  await page.getByRole('button', { name: /^Filtros/ }).click();
  await teamOptions(page, 'select[name="team"]');
  await page.goto('/gestor/estoque');
  await teamOptions(page, 'select[name="team"]');
  await teamOptions(page, 'select[name="actorTeam"]');
  for (const value of [fleet, 'equipe-inexistente']) {
    await page.goto(`/gestor?team=${value}`);
    await expect(page.getByRole('heading', { name: 'Panorama do suporte' })).toBeVisible();
    await page.goto(`/gestor/estoque?team=${value}`);
    await expect(page.getByRole('heading', { name: 'Relatórios de estoque' })).toBeVisible();
    const csv = await page.request.get(`/gestor/exportar?team=${value}`);
    expect(csv.status()).toBe(200);
    expect((await csv.text()).trim().split('\n')).toHaveLength(1);
    const pdf = await page.request.get(`/gestor/relatorio?tela=panorama&team=${value}`);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');
  }
});

test('edição mantém apenas a equipe desligada atual do técnico e do item', async ({ page }) => {
  await db.user.update({ where: { id: f.other }, data: { teamId: fleet } });
  const item = await db.stockItem.create({
    data: {
      organizationId: f.organizationId,
      teamId: fleet,
      kind: 'MATERIAL',
      unit: 'UNIDADE',
      balance: 10,
      name: `Item legado Frota ${randomUUID()}`,
    },
  });
  await login(page, f.admin);
  await page.goto(`/admin/usuarios/${f.other}`);
  await expect(page.locator('select[name="teamId"] option:not([value=""])')).toHaveText([
    'TI',
    'Elétrica',
    'Frota',
  ]);
  await expect(page.getByLabel('Equipe', { exact: true })).toHaveValue(fleet);
  await page.getByLabel('Nome completo').fill('Técnico Frota editado');
  await page.getByRole('button', { name: 'Salvar alterações', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Usuário atualizado');
  await page.goto(`/admin/usuarios/${f.other}`);
  await page.getByLabel('Situação do acesso').selectOption('false');
  await page.getByRole('button', { name: 'Salvar alterações', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Usuário atualizado');
  expect(await db.user.findUniqueOrThrow({ where: { id: f.other } })).toMatchObject({
    teamId: fleet,
    active: false,
    name: 'Técnico Frota editado',
  });
  await page.goto(`/admin/usuarios/${f.tech}`);
  await teamOptions(page, 'select[name="teamId"]');
  await page.goto(`/estoque/itens/${item.id}`);
  await expect(page.locator('select[name="teamId"] option:not([value=""])')).toHaveText([
    'TI',
    'Elétrica',
    'Frota',
  ]);
  await expect(page.getByLabel('Equipe', { exact: true })).toHaveValue(fleet);
  await page.getByLabel('Nome', { exact: true }).fill(`${item.name} editado`);
  await page.getByRole('button', { name: 'Salvar cadastro', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Cadastro atualizado');
  expect(await db.stockItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({
    teamId: fleet,
    name: `${item.name} editado`,
  });
  await page.goto('/estoque/itens/novo');
  await teamOptions(page, 'select[name="teamId"]');
});
