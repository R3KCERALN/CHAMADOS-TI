import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { stockFixture } from '../stock-fixtures';
import { syntheticCnpj } from '../fixtures';
import { db } from '../../src/lib/db';
import { createTicket } from '../../src/lib/services';
import { cardsFor, currentRelease } from '../../src/lib/release-notes';

let f: Awaited<ReturnType<typeof stockFixture>>;
let acknowledgementUser: string;
let passwordUser: string;
let oldVersionUser: string;
let failureUser: string;
let keyboardUser: string;
let uncheckedSubmitUser: string;
let ticketId: string;
const dialog = (page: Page) => page.locator('dialog[open]');

test.beforeAll(async () => {
  f = await stockFixture();
  // Each mutable scenario owns its account; no spec or test order dependency.
  acknowledgementUser = f.keeper;
  passwordUser = f.other;
  oldVersionUser = f.electrician;
  const isolated = await stockFixture();
  failureUser = isolated.tech;
  keyboardUser = isolated.other;
  uncheckedSubmitUser = isolated.keeper;
  await db.user.update({ where: { id: passwordUser }, data: { mustChangePassword: true } });
  await db.user.update({
    where: { id: oldVersionUser },
    data: { releaseNotesAckedVersion: '1999-01' },
  });
  const company = await db.company.create({
    data: {
      organizationId: f.organizationId,
      displayName: 'Filial das novidades',
      cnpj: syntheticCnpj(),
    },
  });
  await db.user.update({ where: { id: f.employee }, data: { primaryCompanyId: company.id } });
  ticketId = (
    await createTicket(f.employee, {
      description: 'Verificar a conexão do computador de atendimento.',
      impact: 'PARCIAL',
      companyId: company.id,
      teamId: f.ti,
    })
  ).id;
  await mkdir('test-results/screenshots', { recursive: true });
});

test.afterAll(() => db.$disconnect());

async function expectNoOpenDialog(page: Page) {
  await page.waitForLoadState('networkidle');
  if (await page.locator('.app-shell').count()) {
    // This state changes only in PushControl's client effect, after hydration.
    await expect(page.locator('.push-control')).not.toHaveAttribute('data-state', 'loading');
  }
  await expect.poll(() => dialog(page).count()).toBe(0);
}

async function login(page: Page, userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  await page.goto('/login');
  await expectNoOpenDialog(page);
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}

async function opened(page: Page) {
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(currentRelease.title);
}

for (const [role, fixtureKey] of [
  ['FUNCIONARIO', 'employee'],
  ['TI', 'tech'],
  ['ADMIN', 'admin'],
  ['GESTOR', 'manager'],
] as const) {
  test(`${role}: conta sem leitura recebe somente os cards do papel`, async ({ page }) => {
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: f[fixtureKey] } })).releaseNotesAckedVersion,
    ).toBeNull();
    await login(page, f[fixtureKey]);
    await opened(page);
    await expect(dialog(page).getByRole('listitem').getByRole('heading')).toHaveText(
      cardsFor(role).map((card) => card.title),
    );
    await expect(
      dialog(page).getByRole('heading', { name: 'Relatório ao resolver', exact: true }),
    ).toHaveCount(role === 'TI' || role === 'ADMIN' ? 1 : 0);
    expect(await dialog(page).innerText()).not.toMatch(/\bTI\b/);
    await expect(dialog(page).getByRole('button')).toHaveCount(1);
  });
}

test('X fecha sem gravar leitura, navegação não reabre e nova abertura reabre', async ({
  page,
  browser,
  baseURL,
}) => {
  await login(page, f.employee);
  await opened(page);
  const close = dialog(page).getByRole('button', { name: 'Fechar novidades', exact: true });
  const box = (await close.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(48);
  expect(box.height).toBeGreaterThanOrEqual(48);
  await close.click();
  await expectNoOpenDialog(page);
  expect(await page.evaluate(() => sessionStorage.getItem('novidades-fechado'))).toBe(
    currentRelease.id,
  );
  await page.locator('.desktop-nav').getByRole('link', { name: 'Meus chamados' }).click();
  await expect(page).toHaveURL(/\/chamados$/);
  await expectNoOpenDialog(page);
  await page.reload();
  await expect(page.locator('main')).toBeVisible();
  await expectNoOpenDialog(page);
  expect(
    (await db.user.findUniqueOrThrow({ where: { id: f.employee } })).releaseNotesAckedVersion,
  ).toBeNull();
  const fresh = await browser.newContext({ baseURL });
  try {
    const nextPage = await fresh.newPage();
    await login(nextPage, f.employee);
    await opened(nextPage);
  } finally {
    await fresh.close();
  }
});

test('Já li grava só a própria conta e persiste em um novo login', async ({
  page,
  browser,
  baseURL,
}) => {
  await login(page, acknowledgementUser);
  await opened(page);
  await dialog(page).getByRole('checkbox', { name: 'Já li as novidades', exact: true }).click();
  await expectNoOpenDialog(page);
  await expect
    .poll(
      async () =>
        (await db.user.findUniqueOrThrow({ where: { id: acknowledgementUser } }))
          .releaseNotesAckedVersion,
    )
    .toBe(currentRelease.id);
  const fresh = await browser.newContext({ baseURL });
  try {
    const nextPage = await fresh.newPage();
    await login(nextPage, acknowledgementUser);
    await expect(nextPage.locator('main')).toBeVisible();
    await expectNoOpenDialog(nextPage);
    await expect(nextPage.getByRole('checkbox', { name: 'Já li as novidades' })).toHaveCount(0);
  } finally {
    await fresh.close();
  }
  const other = await browser.newContext({ baseURL });
  try {
    const otherPage = await other.newPage();
    await login(otherPage, f.employee);
    await opened(otherPage);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: f.employee } })).releaseNotesAckedVersion,
    ).toBeNull();
  } finally {
    await other.close();
  }
});

test('login e troca obrigatória de senha não recebem o popup', async ({ page }) => {
  await login(page, passwordUser);
  await expect(page).toHaveURL(/\/alterar-senha(?:\?.*)?$/);
  await expect(page.getByRole('heading', { name: /senha/i })).toBeVisible();
  await expectNoOpenDialog(page);
  await expect(page.locator('dialog')).toHaveCount(0);
});

test('leitura de versão antiga recebe a versão atual novamente', async ({ page }) => {
  await login(page, oldVersionUser);
  await opened(page);
});

test('Enter na caixa desmarcada não grava; Espaço marca e grava normalmente', async ({ page }) => {
  await login(page, keyboardUser);
  await opened(page);
  let actionPosts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.headers()['next-action']) actionPosts++;
  });
  const checkbox = dialog(page).getByRole('checkbox', { name: 'Já li as novidades', exact: true });
  await expect(checkbox).not.toBeChecked();
  await checkbox.focus();
  await checkbox.press('Enter');
  await page.waitForLoadState('networkidle');
  expect(actionPosts).toBe(0);
  await expect(dialog(page)).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  expect(
    (await db.user.findUniqueOrThrow({ where: { id: keyboardUser } })).releaseNotesAckedVersion,
  ).toBeNull();

  // Hold the real action briefly so the keyboard toggle's checked state is observable.
  let allowAction!: () => void;
  const actionGate = new Promise<void>((resolve) => {
    allowAction = resolve;
  });
  await page.route('**/*', async (route) => {
    if (route.request().method() === 'POST' && route.request().headers()['next-action']) {
      await actionGate;
    }
    await route.continue();
  });
  try {
    await checkbox.press('Space');
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toBeDisabled();
    await expect.poll(() => actionPosts).toBe(1);
  } finally {
    allowAction();
  }
  await expectNoOpenDialog(page);
  expect(
    (await db.user.findUniqueOrThrow({ where: { id: keyboardUser } })).releaseNotesAckedVersion,
  ).toBe(currentRelease.id);
});

test('submissão do formulário com caixa desmarcada não envia a action', async ({ page }) => {
  await login(page, uncheckedSubmitUser);
  await opened(page);
  let actionPosts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.headers()['next-action']) actionPosts++;
  });
  await dialog(page)
    .locator('form')
    .evaluate((form: HTMLFormElement) => form.requestSubmit());
  await page.waitForLoadState('networkidle');
  expect(actionPosts).toBe(0);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('checkbox')).not.toBeChecked();
  expect(
    (await db.user.findUniqueOrThrow({ where: { id: uncheckedSubmitUser } }))
      .releaseNotesAckedVersion,
  ).toBeNull();
});

test('falha na action mantém aberto, desmarca e permite tentar novamente', async ({ page }) => {
  await login(page, failureUser);
  await opened(page);
  let intercepted = 0;
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && request.headers()['next-action']) {
      intercepted++;
      await route.abort('failed');
    } else await route.continue();
  });
  const checkbox = dialog(page).getByRole('checkbox', { name: 'Já li as novidades', exact: true });
  await checkbox.click();
  await expect(dialog(page).getByRole('alert')).toHaveText(
    'Não foi possível salvar agora. Tente de novo.',
  );
  expect(intercepted).toBe(1);
  await expect(dialog(page)).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await expect(checkbox).toBeEnabled();
  await expect(checkbox).toBeFocused();
  const alert = dialog(page).getByRole('alert');
  const errorId = await alert.getAttribute('id');
  expect(errorId).toBeTruthy();
  await expect(checkbox).toHaveAttribute('aria-describedby', errorId!);
  expect(
    (await db.user.findUniqueOrThrow({ where: { id: failureUser } })).releaseNotesAckedVersion,
  ).toBeNull();
  await page.unroute('**/*');
  await checkbox.click();
  await expectNoOpenDialog(page);
  await expect
    .poll(
      async () =>
        (await db.user.findUniqueOrThrow({ where: { id: failureUser } })).releaseNotesAckedVersion,
    )
    .toBe(currentRelease.id);
});

for (const [role, fixtureKey] of [
  ['TI', 'tech'],
  ['FUNCIONARIO', 'employee'],
  ['ADMIN', 'admin'],
] as const) {
  for (const width of [390, 1440]) {
    test(`${role} ${width}px: captura, axe, rolagem, foco preso e Esc`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await login(page, f[fixtureKey]);
      await opened(page);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: `test-results/screenshots/novidades-${role}-${width}.png`,
      });
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(axe.violations).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      const bounds = (await dialog(page).boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(width === 390 ? 844 : 1000);
      const body = dialog(page).locator('.release-notes-body');
      if (width === 390 && role === 'ADMIN') {
        expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
        await body.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        await expect(
          dialog(page).getByRole('button', { name: 'Fechar novidades' }),
        ).toBeInViewport();
        await expect(dialog(page).getByRole('checkbox')).toBeInViewport();
      }
      expect(await dialog(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Tab');
        expect(await dialog(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
      }
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Shift+Tab');
        expect(await dialog(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expectNoOpenDialog(page);
      expect(await page.evaluate(() => sessionStorage.getItem('novidades-fechado'))).toBe(
        currentRelease.id,
      );
    });
  }
}

test('no celular o modal impede clique na barra fixa de abas do chamado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, f.tech);
  await opened(page);
  // Reload the ticket with the dialog still unread and without a dismissal marker.
  await page.goto(`/chamados/${ticketId}`);
  await opened(page);
  const tabs = page.getByRole('navigation', { name: 'Seções do chamado', includeHidden: true });
  await expect(tabs).toBeVisible();
  await expect(tabs).toHaveCSS('position', 'fixed');
  expect(await dialog(page).evaluate((el) => el.matches(':modal'))).toBe(true);
  const box = (await tabs.boundingBox())!;
  expect(
    await dialog(page).evaluate(
      (el, point) => {
        const hit = document.elementFromPoint(point.x, point.y);
        return hit === el || el.contains(hit);
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    ),
  ).toBe(true);
});
