import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { stockFixture } from '../stock-fixtures';
import { syntheticCnpj } from '../fixtures';
import { db } from '../../src/lib/db';
import { createTicket, classifyTicket } from '../../src/lib/services';

test.use({ actionTimeout: 10000 });

let f: Awaited<ReturnType<typeof stockFixture>>;
let companyId: string;
let otherCompanyId: string;
let unitId: string;
let categoryId: string;
let categoryName: string;
const queue = () => `/chamados?companyId=${companyId}&filtro=todos`;
const button = (page: Page) => page.getByRole('button', { name: /^Filtros(?: \(\d+\))?$/ });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Filtros', exact: true });
const chips = (page: Page) => page.getByRole('list', { name: 'Filtros ativos' });
const params = (page: Page) => new URL(page.url()).searchParams;

test.beforeAll(async () => {
  f = await stockFixture();
  const company = await db.company.create({
    data: {
      organizationId: f.organizationId,
      displayName: 'Filial exclusiva da gaveta',
      cnpj: syntheticCnpj(),
    },
  });
  companyId = company.id;
  categoryName = `Rede gaveta ${companyId.slice(-8)}`;
  otherCompanyId = (
    await db.company.create({
      data: {
        organizationId: f.organizationId,
        displayName: 'Outra filial da gaveta',
        cnpj: syntheticCnpj(),
      },
    })
  ).id;
  unitId = (await db.unit.create({ data: { companyId, name: 'Unidade da gaveta' } })).id;
  await db.user.update({ where: { id: f.employee }, data: { primaryCompanyId: companyId } });
  categoryId = (
    await db.category.create({
      data: { organizationId: f.organizationId, teamId: f.ti, name: categoryName },
    })
  ).id;
  const otherCategory = await db.category.create({
    data: {
      organizationId: f.organizationId,
      teamId: f.ti,
      name: `Hardware gaveta ${companyId.slice(-8)}`,
    },
  });
  // 24 tickets give a genuine second page; 12 match each category and impact.
  for (let index = 0; index < 24; index++) {
    const network = index % 2 === 0;
    const ticket = await createTicket(f.employee, {
      description: `Gaveta ${network ? 'conexão' : 'hardware'} atendimento ${index}`,
      impact: network ? 'BLOQUEADO' : 'PARCIAL',
      companyId,
      unitId,
      teamId: f.ti,
    });
    await classifyTicket(f.admin, ticket.id, {
      categoryId: network ? categoryId : otherCategory.id,
      complexity: network ? 'BAIXA' : null,
    });
  }
  await mkdir('test-results/screenshots', { recursive: true });
});
test.afterAll(async () => {
  // Remove only this fixture's tickets: the oldest-first workflow in other specs
  // must not inherit our deliberately oversized queue.
  if (companyId) {
    if (!process.env.TEST_DATABASE_NAME?.startsWith('central_test_'))
      throw new Error('Banco de teste obrigatório');
    await db.$transaction(async (tx) => {
      await tx.pushDelivery.deleteMany({ where: { event: { ticket: { companyId } } } });
      await tx.ticketEvent.deleteMany({ where: { ticket: { companyId } } });
      await tx.ticket.deleteMany({ where: { companyId } });
    });
  }
  await db.$disconnect();
});

async function login(page: Page, id = f.tech) {
  const user = await db.user.findUniqueOrThrow({ where: { id } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
  await page.goto(queue());
}
async function settled(page: Page) {
  await expect(page.locator('form[action="/chamados"]')).toHaveAttribute('aria-busy', 'false');
}
async function accessible(page: Page) {
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const role of ['tech', 'admin'] as const) {
  for (const width of [390, 1440]) {
    test(`${role} ${width}px: aplica categoria, conserva gaveta, remove etiqueta e mantém foco e acessibilidade`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await login(page, f[role]);
      await expect(button(page)).toHaveText('Filtros (1)');
      await expect(page.locator('.ticket-row')).toHaveCount(20);
      await accessible(page);
      if (role === 'tech')
        await page.screenshot({
          path: `test-results/screenshots/filtros-fila-${width}-fechada.png`,
        });
      await button(page).click();
      await expect(dialog(page)).toBeVisible();
      await expect(button(page)).toHaveAttribute('aria-expanded', 'true');
      await expect(dialog(page).getByLabel('Equipe', { exact: true })).toHaveCount(
        role === 'admin' ? 1 : 0,
      );
      await dialog(page).getByLabel('Categoria', { exact: true }).selectOption(categoryId);
      await expect(page).toHaveURL(new RegExp(`categoryId=${categoryId}`));
      await settled(page);
      await expect(page.locator('.ticket-row')).toHaveCount(12);
      await expect(page.locator('.list-panel')).toContainText('12 chamados');
      await expect(dialog(page)).toBeVisible();
      await expect(
        dialog(page).getByRole('button', { name: 'Mostrar 12 chamados', exact: true }),
      ).toBeVisible();
      await accessible(page);
      const box = (await dialog(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(845);
      const footer = (await dialog(page)
        .getByRole('button', { name: 'Mostrar 12 chamados', exact: true })
        .boundingBox())!;
      expect(footer.y + footer.height).toBeLessThanOrEqual(844);
      if (role === 'tech')
        await page.screenshot({
          path: `test-results/screenshots/filtros-fila-${width}-aberta.png`,
        });
      await page.keyboard.press('Escape');
      await expect(dialog(page)).not.toBeVisible();
      await expect(button(page)).toBeFocused();
      const chip = chips(page).getByRole('link', {
        name: `Remover filtro Categoria: ${categoryName}`,
        exact: true,
      });
      await expect(chip).toBeVisible();
      expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(48);
      await chip.click();
      await expect.poll(() => params(page).has('categoryId')).toBe(false);
      await expect(page.locator('#categoryId')).toHaveValue('');
      await expect(page.locator('.ticket-row')).toHaveCount(20);
      await expect(button(page)).toHaveText('Filtros (1)');
    });
  }
}

test('busca espera 500ms após a última entrada; Enter aplica imediatamente', async ({ page }) => {
  await login(page);
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:00:01Z'));
  await page.getByLabel('Buscar chamado', { exact: true }).fill('hardware');
  await page.clock.runFor(499);
  expect(params(page).has('q')).toBe(false);
  await page.clock.runFor(1);
  await expect.poll(() => params(page).get('q')).toBe('hardware');
  await settled(page);
  await expect(page.locator('.ticket-row')).toHaveCount(12);
  await page.getByLabel('Buscar chamado', { exact: true }).fill('conexão');
  await page.getByLabel('Buscar chamado', { exact: true }).press('Enter');
  await expect.poll(() => params(page).get('q')).toBe('conexão');
  await settled(page);
  await expect(page.locator('.ticket-row')).toHaveCount(12);
});

test('Review Focus 1: duas escolhas rápidas conservam ambos os filtros e serializam navegações', async ({
  page,
}) => {
  await login(page);
  let inFlight = 0;
  let maximum = 0;
  await page.route('**/chamados?**', async (route) => {
    if (
      !route.request().headers()['rsc'] ||
      route.request().headers()['next-router-prefetch'] === '1' ||
      !new URL(route.request().url()).searchParams.has('categoryId')
    )
      return route.continue();
    inFlight++;
    maximum = Math.max(maximum, inFlight);
    const response = await route.fetch();
    // Hold the first navigation long enough for the second choice to reach the form.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await route.fulfill({ response });
    inFlight--;
  });
  await button(page).click();
  await dialog(page).getByLabel('Categoria', { exact: true }).selectOption(categoryId);
  await dialog(page).getByLabel('Impacto', { exact: true }).selectOption('BLOQUEADO');
  await expect
    .poll(() => Object.fromEntries(params(page)))
    .toMatchObject({ categoryId, impact: 'BLOQUEADO', companyId });
  await settled(page);
  expect(maximum).toBe(1);
  await expect(page.locator('.ticket-row')).toHaveCount(12);
  await expect(dialog(page)).toBeVisible();
});

test('Review Focus 3: mudar filtro na página 2 remove pagina e mostra a primeira página real', async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole('navigation', { name: 'Paginação pagina', exact: true })
    .getByRole('link', { name: 'Próxima' })
    .click();
  await expect(page).toHaveURL(/pagina=2/);
  await expect(page.locator('.ticket-row')).toHaveCount(4);
  await button(page).click();
  await dialog(page).getByLabel('Categoria', { exact: true }).selectOption(categoryId);
  await expect.poll(() => params(page).get('categoryId')).toBe(categoryId);
  expect(params(page).has('pagina')).toBe(false);
  await expect(page.locator('.ticket-row')).toHaveCount(12);
});

test('Review Focus 4: refresh aplicado preserva gaveta e rascunho após voltar com os mesmos campos', async ({
  page,
}) => {
  await login(page);
  const initialUrl = page.url();
  const form = page.locator('form[action="/chamados"]:visible');
  // Same query values, different order: history changes without new server children.
  await page.evaluate(() => {
    const query = new URLSearchParams(Array.from(new URLSearchParams(location.search)).reverse());
    history.pushState(null, '', `${location.pathname}?${query}`);
  });
  await expect(page).not.toHaveURL(initialUrl);
  await page.goBack();
  await expect(page).toHaveURL(initialUrl);
  await expect(form.locator('#companyId')).toHaveValue(companyId);
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:00:01Z'));
  await form.getByLabel('Buscar chamado', { exact: true }).fill('rascunho preservado');
  await button(page).click();
  const description = 'Atualização visível do refresh da gaveta';
  const ticket = await createTicket(f.employee, {
    description,
    impact: 'BLOQUEADO',
    companyId,
    teamId: f.ti,
  });
  // Force the real refresh branch once; subsequent polls use the real revision.
  let forced = false;
  await page.route('**/api/operacao/revisao', (route) => {
    if (forced) return route.continue();
    forced = true;
    return route.fulfill({ status: 401, body: '{}' });
  });
  const refresh = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/chamados' &&
      response.request().headers()['rsc'] === '1',
  );
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  expect((await refresh).ok()).toBe(true);
  // Headers are insufficient: this row/count only exist after React applies the RSC tree.
  await expect(page.locator(`a.ticket-row[href="/chamados/${ticket.id}"] h3`)).toHaveText(
    description,
  );
  await expect(page.locator('.list-panel:visible h2')).toHaveText('25 chamados');
  await expect(page.locator('.live-status:visible')).toHaveText('Atualização automática ativa');
  await expect(dialog(page)).toBeVisible();
  await expect(
    dialog(page).getByRole('button', { name: 'Mostrar 25 chamados', exact: true }),
  ).toBeVisible();
  await expect(form.locator('#q')).toHaveValue('rascunho preservado');
  expect(params(page).has('q')).toBe(false);
});

test('Review Focus 5: voltar após replace restaura campos, etiquetas e contagem da URL anterior', async ({
  page,
}) => {
  await login(page);
  await page.goto(`${queue()}&unitId=${unitId}&categoryId=${categoryId}`);
  // Tabs push history; auto-apply must replace only the new entry, never invent history.
  await page
    .getByRole('navigation', { name: 'Filtrar chamados' })
    .getByRole('link', { name: 'Novos na fila', exact: true })
    .click();
  await expect(page).toHaveURL(/filtro=novos/);
  await expect(
    page.getByRole('navigation', { name: 'Filtrar chamados' }).locator('[aria-current="page"]'),
  ).toHaveText('Novos na fila');
  await button(page).click();
  await dialog(page).getByLabel('Categoria', { exact: true }).selectOption('');
  await dialog(page).getByLabel('Filial', { exact: true }).selectOption(otherCompanyId);
  await expect.poll(() => params(page).get('companyId')).toBe(otherCompanyId);
  await settled(page);
  await expect(
    dialog(page).getByRole('button', { name: 'Mostrar 0 chamados', exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect.poll(() => params(page).get('filtro')).toBe('todos');
  await expect(page.locator('#categoryId')).toHaveValue(categoryId);
  await expect(page.locator('#companyId')).toHaveValue(companyId);
  await expect(page.locator('#unitId')).toHaveValue(unitId);
  await expect(button(page)).toHaveText('Filtros (3)');
  await expect(
    dialog(page).getByRole('button', { name: 'Mostrar 12 chamados', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    chips(page).getByRole('link', {
      name: `Remover filtro Categoria: ${categoryName}`,
      exact: true,
    }),
  ).toBeVisible();
});

test('Limpar conserva aba e busca; Mostrar só fecha; fundo fecha e devolve foco', async ({
  page,
}) => {
  await login(page);
  await page.goto(`${queue().replace('todos', 'novos')}&q=hardware&impact=PARCIAL`);
  await button(page).click();
  await dialog(page).getByRole('link', { name: 'Limpar filtros', exact: true }).click();
  await expect
    .poll(() => Object.fromEntries(params(page)))
    .toEqual({ filtro: 'novos', q: 'hardware' });
  await expect(page.locator('#companyId')).toHaveValue('');
  await expect(page.locator('#impact')).toHaveValue('');
  await expect(page.locator('#q')).toHaveValue('hardware');
  await expect(dialog(page)).toBeVisible();
  const applied = page.url();
  await dialog(page)
    .getByRole('button', { name: /^Mostrar \d+ chamados?$/ })
    .click();
  await expect(dialog(page)).not.toBeVisible();
  expect(page.url()).toBe(applied);
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveText('Filtros');
  await expect(chips(page)).toHaveCount(0);
  await button(page).click();
  await page.mouse.click(5, 5);
  await expect(dialog(page)).not.toBeVisible();
  await expect(button(page)).toBeFocused();
});

test('Filial reinicia Unidade numa aplicação e valores none geram etiquetas legíveis', async ({
  page,
}) => {
  await login(page);
  await page.goto(`${queue()}&unitId=${unitId}`);
  await button(page).click();
  await dialog(page).getByLabel('Filial', { exact: true }).selectOption(otherCompanyId);
  await expect.poll(() => params(page).get('companyId')).toBe(otherCompanyId);
  expect(params(page).has('unitId')).toBe(false);
  await settled(page);
  await dialog(page).getByLabel('Filial', { exact: true }).selectOption('none');
  await dialog(page).getByLabel('Categoria', { exact: true }).selectOption('none');
  await dialog(page).getByLabel('Complexidade', { exact: true }).selectOption('none');
  await expect.poll(() => params(page).get('complexity')).toBe('none');
  await settled(page);
  await page.keyboard.press('Escape');
  for (const name of [
    'Filial: Sem filial',
    'Categoria: Sem categoria',
    'Complexidade: Não classificada',
  ])
    await expect(
      chips(page).getByRole('link', { name: `Remover filtro ${name}`, exact: true }),
    ).toBeVisible();

  const unavailableCompany = 'c000000000000000000000000';
  await page.goto(`/chamados?companyId=${unavailableCompany}`);
  await expect(page.locator('.list-panel h2')).toHaveText('0 chamados');
  const unavailableChip = chips(page).getByRole('link', {
    name: 'Remover filtro Filial: Não disponível',
    exact: true,
  });
  await expect(unavailableChip).toHaveText('Filial: Não disponível');
  await expect(chips(page)).not.toContainText(unavailableCompany);
  await unavailableChip.click();
  await expect.poll(() => params(page).has('companyId')).toBe(false);
  await expect(chips(page)).toHaveCount(0);
});

test('funcionário continua sem filtros e técnico não ganha escopo de outra equipe via URL', async ({
  page,
}) => {
  await login(page, f.employee);
  await expect(button(page)).toHaveCount(0);
  await expect(page.locator('#q')).toHaveCount(0);
  await page.context().clearCookies();
  await login(page);
  await page.goto(`${queue()}&teamId=${f.electric}`);
  await expect(page.locator('.ticket-row')).toHaveCount(20);
  await button(page).click();
  await expect(dialog(page).getByLabel('Equipe', { exact: true })).toHaveCount(0);
});

test('uma aplicação própria não apaga texto novo digitado enquanto a resposta está pendente', async ({
  page,
}) => {
  await login(page);
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/chamados?**', async (route) => {
    if (
      route.request().headers()['rsc'] === '1' &&
      new URL(route.request().url()).searchParams.get('q') === 'hardware'
    ) {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    } else await route.continue();
  });
  await page.getByLabel('Buscar chamado', { exact: true }).fill('hardware');
  await page.getByLabel('Buscar chamado', { exact: true }).press('Enter');
  await expect(page.locator('form[action="/chamados"]')).toHaveAttribute('aria-busy', 'true');
  await page.getByLabel('Buscar chamado', { exact: true }).fill('conexão');
  release!();
  await expect(page.getByLabel('Buscar chamado', { exact: true })).toHaveValue('conexão');
  await expect.poll(() => params(page).get('q')).toBe('conexão');
  await settled(page);
  await expect(page.getByLabel('Buscar chamado', { exact: true })).toHaveValue('conexão');
  await expect(page.locator('.ticket-row')).toHaveCount(12);
});

test('HTML e GET filtrado da fila; não prova uso sem JavaScript no navegador', async ({ page }) => {
  await login(page);
  const response = await page.request.get(queue());
  expect(response.ok()).toBe(true);
  const serverForm = await page.evaluate(
    (html) => {
      const document = new DOMParser().parseFromString(html, 'text/html');
      const form = document.querySelector('form[action="/chamados"]');
      return {
        method: form?.getAttribute('method'),
        action: form?.getAttribute('action'),
        fields: Array.from(form?.querySelectorAll('[name]') ?? [], (field) =>
          field.getAttribute('name'),
        ),
        noscript: form?.querySelector('noscript')?.innerHTML,
      };
    },
    await response.text(),
  );
  expect(serverForm.method).toBe('get');
  expect(serverForm.action).toBe('/chamados');
  expect(serverForm.fields).toEqual(
    expect.arrayContaining([
      'filtro',
      'q',
      'companyId',
      'unitId',
      'categoryId',
      'departmentId',
      'impact',
      'complexity',
    ]),
  );
  expect(serverForm.fields).not.toContain('teamId');
  expect(serverForm.noscript).toMatch(/<button\b[^>]*>\s*Aplicar\s*<\/button>/);

  const filteredResponse = await page.request.get(`/chamados?categoryId=${categoryId}`);
  expect(filteredResponse.ok()).toBe(true);
  const filtered = await page.evaluate(
    (html) => {
      const document = new DOMParser().parseFromString(html, 'text/html');
      return {
        // Streaming may place a link's children in a separate HTML block until hydration.
        rowCount: document.querySelectorAll('a.ticket-row').length,
        descriptions: Array.from(
          document.querySelectorAll('.ticket-main h3'),
          (heading) => heading.textContent,
        ),
        heading: document.querySelector('.list-panel h2')?.textContent,
        chips: Array.from(
          document.querySelectorAll('ul[aria-label="Filtros ativos"] a'),
          (link) => ({
            name: link.getAttribute('aria-label'),
            text: link.textContent,
          }),
        ),
      };
    },
    await filteredResponse.text(),
  );
  expect(filtered.rowCount).toBe(12);
  expect(filtered.descriptions).toHaveLength(12);
  expect(filtered.descriptions.sort()).toEqual(
    Array.from({ length: 12 }, (_, index) => `Gaveta conexão atendimento ${index * 2}`).sort(),
  );
  expect(filtered.heading).toBe('12 chamados');
  expect(filtered.chips).toEqual([
    { name: `Remover filtro Categoria: ${categoryName}`, text: `Categoria: ${categoryName}` },
  ]);
});
