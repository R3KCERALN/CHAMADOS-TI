import { test, expect, type Page } from '@playwright/test';
import { stockFixture } from '../stock-fixtures';
import { db } from '../../src/lib/db';
import { authenticateApiKey } from '../../src/lib/api-key';
let f: Awaited<ReturnType<typeof stockFixture>>;
async function login(page: Page, id: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}
async function logout(page: Page) {
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
}
test.beforeAll(async () => {
  f = await stockFixture();
});
test.afterAll(() => db.$disconnect());

test('ADMIN cria uma chave, vê o valor uma única vez e revoga', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page, f.admin);
  await page.goto('/admin/usuarios');
  await page
    .getByRole('navigation', { name: 'Cadastros da administração' })
    .getByRole('link', { name: 'Chaves de API', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Chaves de API', level: 1 })).toBeVisible();
  await expect(
    page.getByText(
      'Chaves de acesso para outros sistemas lerem dados de chamados. Cada sistema deve ter a sua. Revogar corta o acesso na hora.',
    ),
  ).toBeVisible();

  // O navegador aceita o texto, mas o servidor recusa o nome depois de tirar os espaços.
  const nameField = page.getByLabel('Nome do sistema', { exact: true });
  await nameField.fill('  a  ');
  await page.getByRole('button', { name: 'Criar chave', exact: true }).click();
  await expect(page.locator('.notice.error')).toHaveText('Informe um nome de 2 a 60 caracteres.');
  await expect(nameField).toHaveValue('  a  ');

  await nameField.fill('Sistema de agentes');
  const posted: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') posted.push(request.postData() ?? '');
  });
  await page.getByRole('button', { name: 'Criar chave', exact: true }).click();
  const warning = page.getByText('Copie agora. Esta chave não será mostrada de novo.');
  await expect(warning).toBeVisible();
  const key = await page.locator('code.new-api-key').innerText();
  expect(key).toMatch(/^cs_[A-Za-z0-9_-]{43}$/);
  await expect(nameField).toHaveValue('');
  await page.getByRole('button', { name: 'Copiar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copiada', exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key);

  // O valor não vai para URL, cookie nem armazenamento do navegador.
  expect(page.url()).not.toContain(key);
  expect(JSON.stringify(await context.cookies())).not.toContain(key);
  expect(
    await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])),
  ).not.toContain(key);

  const card = page.locator('section.panel', {
    has: page.getByRole('heading', { name: 'Sistema de agentes', exact: true }),
  });
  await expect(card.getByText(`${key.slice(0, 11)}…`)).toBeVisible();
  await expect(card.getByText('Nunca usada')).toBeVisible();
  await expect(card.getByText('Ativa', { exact: true })).toBeVisible();

  // A chave exibida é a que autentica.
  await expect(authenticateApiKey(`Bearer ${key}`)).resolves.toMatchObject({
    organizationId: f.organizationId,
  });

  // Uma segunda chave não devolve a primeira ao servidor.
  await nameField.fill('Segundo sistema');
  await page.getByRole('button', { name: 'Criar chave', exact: true }).click();
  await expect(page.locator('code.new-api-key')).not.toHaveText(key);
  expect(posted.length).toBeGreaterThanOrEqual(2);
  expect(posted.join('\n')).toContain('Segundo sistema');
  expect(posted.join('\n')).not.toContain(key);
  const second = await page.locator('code.new-api-key').innerText();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Chaves de API', level: 1 })).toBeVisible();
  await expect(warning).toHaveCount(0);
  await expect(page.locator('code.new-api-key')).toHaveCount(0);
  const content = await page.content();
  expect(content).not.toContain(key);
  expect(content).not.toContain(second);
  await expect(card.getByText(/^Último uso: /)).toBeVisible();

  await card.getByText('Revogar', { exact: true }).click();
  const confirm = card.getByRole('button', { name: 'Confirmar revogação', exact: true });
  await expect(confirm).toBeVisible();
  // Abrir a confirmação ainda não revoga.
  await expect(card.getByText('Ativa', { exact: true })).toBeVisible();
  await confirm.click();
  await expect(card.getByText(/^Revogada em /)).toBeVisible();
  await expect(card.getByText('Ativa', { exact: true })).toHaveCount(0);
  await expect(card.getByText('Revogar', { exact: true })).toHaveCount(0);
  await expect(authenticateApiKey(`Bearer ${key}`)).rejects.toMatchObject({ status: 401 });
  await expect(authenticateApiKey(`Bearer ${second}`)).resolves.toBeTruthy();
});

test('TI, GESTOR e funcionário não acessam as chaves', async ({ page }) => {
  for (const id of [f.tech, f.manager, f.employee]) {
    await login(page, id);
    await page.goto('/admin/chaves-api');
    // O loading.tsx de (private) já enviou o status 200 antes do notFound(): vale o conteúdo.
    await expect(
      page.getByRole('heading', { name: 'Não encontramos este registro.' }),
    ).toBeVisible();
    await expect(page.getByLabel('Nome do sistema')).toHaveCount(0);
    await expect(page.getByText('Sistema de agentes')).toHaveCount(0);
    await page.goto('/');
    await logout(page);
  }
});
