import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { stockFixture } from '../stock-fixtures';
import { syntheticCnpj, teamId } from '../fixtures';
import { db } from '../../src/lib/db';
import {
  createTicket,
  claimTicket,
  changeStatus,
  addComment,
  moveTicketTeam,
} from '../../src/lib/services';

let f: Awaited<ReturnType<typeof stockFixture>>;
let ticketId: string;
let resolvedId: string;
let fleetId: string;
const companyName = 'Filial exclusiva das abas';
const description =
  'O sistema da filial apresenta falhas e precisa de atendimento. ' +
  'Verificar a conexão e os computadores da equipe. '.repeat(10);
const nav = (page: Page) =>
  page.getByRole('navigation', { name: 'Seções do chamado', exact: true });
const url = (query = '') => `/chamados/${ticketId}${query}`;

test.beforeAll(async () => {
  f = await stockFixture();
  const company = await db.company.create({
    data: { organizationId: f.organizationId, displayName: companyName, cnpj: syntheticCnpj() },
  });
  await db.user.update({ where: { id: f.employee }, data: { primaryCompanyId: company.id } });
  const create = (text: string) =>
    createTicket(f.employee, {
      description: text,
      impact: 'BLOQUEADO',
      companyId: company.id,
      teamId: f.ti,
    });
  ticketId = (await create(description)).id;
  await claimTicket(f.tech, ticketId);
  for (let i = 1; i <= 32; i++) await addComment(f.employee, ticketId, `Comentário das abas ${i}`);
  resolvedId = (await create('Chamado resolvido para confirmar em qualquer aba.')).id;
  await claimTicket(f.tech, resolvedId);
  await changeStatus(f.tech, resolvedId, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Conexão recuperada e validada pela equipe.',
  });
  fleetId = (await create('Revisão enviada para a Frota, ainda sem veículo.')).id;
  await moveTicketTeam(f.admin, fleetId, await teamId(f.organizationId, 'FROTA'));
  await mkdir('test-results/screenshots', { recursive: true });
});
test.afterAll(() => db.$disconnect());

async function login(page: Page, id: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(await page.locator('.mobile-nav').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
}
async function atendimento(page: Page) {
  await expect(nav(page).locator('[aria-current="page"]')).toContainText('Atendimento');
  await expect(page.locator('.description')).toHaveText(description);
  await expect(page.getByLabel('Adicionar comentário')).toBeVisible();
  await expect(page.locator('.timeline')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Classificação técnica' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Materiais usados' })).toHaveCount(0);
}

test('técnico: aba padrão, valores inválidos, contagens e conteúdo exclusivo', async ({ page }) => {
  await login(page, f.tech);
  for (const query of ['', '?aba=xyz', '?aba=historico&aba=detalhes', '?aba=', '?aba=Historico']) {
    await page.goto(url(query));
    await atendimento(page);
  }
  await expect(nav(page)).toHaveCount(1);
  await expect(nav(page).getByRole('link')).toHaveCount(3);
  await expect(nav(page).getByRole('link', { name: /Atendimento/ })).toContainText('32');
  const events = await db.ticketEvent.count({ where: { ticketId } });
  await expect(nav(page).getByRole('link', { name: /Histórico/ })).toContainText(String(events));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(description);
  await expect(page.locator('.ticket-header')).toContainText('Com Pessoa TI');
  await expect(page.locator('.ticket-header')).toContainText('Bloqueado');
  await page.goto(url('?aba=historico'));
  await expect(page.locator('.timeline')).toBeVisible();
  await expect(page.locator('.description')).toHaveCount(0);
  await expect(page.getByLabel('Adicionar comentário')).toHaveCount(0);
  await page.goto(url('?aba=detalhes'));
  await expect(page.getByRole('heading', { name: 'Contexto do chamado' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Materiais usados' })).toBeVisible();
  const location = page
    .locator('details')
    .filter({ has: page.getByRole('heading', { name: 'Localização', exact: true }) });
  const classification = page
    .locator('details')
    .filter({ has: page.getByRole('heading', { name: 'Classificação técnica' }) });
  await expect(location).not.toHaveAttribute('open');
  await expect(location.locator('summary')).toContainText(companyName);
  await expect(classification).not.toHaveAttribute('open');
  await expect(classification.locator('summary')).toContainText('Não classificada');
  await classification.locator('summary').click();
  await expect(page.getByRole('button', { name: 'Salvar classificação' })).toBeVisible();
  await expect(page.locator('.timeline')).toHaveCount(0);
  await expect(page.locator('.primary-actions')).toHaveCount(0);
});

test('paginação conserva a aba normalizada e o outro contador; ação conserva a aba', async ({
  page,
}) => {
  await login(page, f.tech);
  await page.goto(url('?eventos=2'));
  const commentsNext = page
    .getByRole('navigation', { name: 'Paginação comentarios', exact: true })
    .getByRole('link', { name: 'Próxima' });
  const commentsHref = new URL((await commentsNext.getAttribute('href'))!, 'http://localhost:3100');
  expect(Object.fromEntries(commentsHref.searchParams)).toMatchObject({
    aba: 'atendimento',
    eventos: '2',
    comentarios: '2',
  });
  await commentsNext.click();
  await expect(page).toHaveURL(/aba=atendimento/);
  await atendimento(page);
  await page.goto(url('?aba=historico&comentarios=2'));
  const eventsNext = page
    .getByRole('navigation', { name: 'Paginação eventos', exact: true })
    .getByRole('link', { name: 'Próxima' });
  const eventsHref = new URL((await eventsNext.getAttribute('href'))!, 'http://localhost:3100');
  expect(Object.fromEntries(eventsHref.searchParams)).toMatchObject({
    aba: 'historico',
    comentarios: '2',
    eventos: '2',
  });
  await eventsNext.click();
  await expect(page.locator('.timeline')).toBeVisible();
  await expect(page).toHaveURL(/aba=historico/);
  await page.goto(url('?aba=atendimento'));
  await page.getByLabel('Adicionar comentário').fill('Comentário enviado sem perder a aba.');
  await page.getByRole('button', { name: 'Enviar comentário' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Atualização registrada' }),
  ).toBeVisible();
  await expect(page).toHaveURL(/aba=atendimento$/);
});

test('solicitante: duas abas, contexto e responsável no fim de Atendimento, sem dados de Detalhes no HTML', async ({
  page,
}) => {
  const detailsTexts = [
    'Classificação técnica',
    'Salvar classificação',
    'Corrigir localização',
    'Materiais usados',
  ];
  await login(page, f.tech);
  const technicianHtml = await (await page.request.get(url('?aba=detalhes'))).text();
  expect(technicianHtml).toContain(description.trim());
  for (const text of detailsTexts) expect(technicianHtml).toContain(text);
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, f.employee);
  await page.goto(url('?aba=detalhes'));
  await atendimento(page);
  await expect(nav(page).getByRole('link')).toHaveCount(2);
  await expect(nav(page).getByRole('link', { name: 'Detalhes', exact: true })).toHaveCount(0);
  const html = await (await page.request.get(url('?aba=detalhes'))).text();
  expect(html).toContain(description.trim());
  for (const text of detailsTexts) expect(html).not.toContain(text);
  await expect(page.locator('form:has(input[name="intent"][value="location"])')).toHaveCount(0);
  await expect(page.locator('summary').filter({ hasText: 'Localização' })).toHaveCount(0);
  // Next serializes the requested URL even when it renders the fallback tab.
  expect(html).not.toMatch(/<a\b[^>]*href="[^"]*aba=detalhes[^"]*"/);
  await expect(page.locator('.ticket-context')).toContainText(companyName);
  await expect(page.locator('.assignee-name')).toHaveText('Pessoa TI');
  expect((await page.locator('.ticket-context').boundingBox())!.y).toBeGreaterThan(
    (await page.locator('.comments').boundingBox())!.y,
  );
  await expect(page.getByRole('button', { name: 'Adicionar apoio', exact: true })).toHaveCount(0);
  await page.goto(url('?aba=historico'));
  await expect(page.locator('.timeline')).toBeVisible();
  await expect(page.locator('.ticket-context')).toHaveCount(0);
});

test('confirmação acima das abas e urgência resolvida sem tingimento', async ({ page }) => {
  await login(page, f.employee);
  for (const aba of ['atendimento', 'historico', 'detalhes']) {
    await page.goto(`/chamados/${resolvedId}?aba=${aba}`);
    const banner = page.locator('.confirmation-banner');
    await expect(page.getByRole('button', { name: 'Resolveu', exact: true })).toBeVisible();
    // On mobile the same nav is fixed below the banner; DOM order also holds on desktop.
    expect(
      await banner.evaluate(
        (el) =>
          !!(
            el.compareDocumentPosition(
              document.querySelector('nav[aria-label="Seções do chamado"]')!,
            ) & Node.DOCUMENT_POSITION_FOLLOWING
          ),
      ),
    ).toBe(true);
    await expect(page.locator('.ticket-header [data-tinted="true"]')).toHaveCount(0);
  }
});

test('ADMIN tem três abas; Frota sem veículo mantém aviso e formulário abertos em Detalhes; GESTOR é redirecionado', async ({
  page,
}) => {
  await login(page, f.admin);
  await page.goto(`/chamados/${fleetId}?aba=detalhes`);
  await expect(nav(page).getByRole('link')).toHaveCount(3);
  await expect(page.getByText('Informe o veículo', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Salvar veículo', exact: true })).toBeVisible();
  await expect(
    page
      .getByRole('button', { name: 'Salvar veículo', exact: true })
      .locator('xpath=ancestor::details[not(@open)]'),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await login(page, f.manager);
  await page.goto(url('?aba=detalhes'));
  await expect(page).toHaveURL(/\/gestor$/);
});

test('técnico de outra equipe continua recebendo tela não encontrada em qualquer aba', async ({
  page,
}) => {
  await login(page, f.electrician);
  for (const query of [
    '',
    '?aba=atendimento',
    '?aba=historico',
    '?aba=detalhes',
    '?aba=xyz',
    '?aba=historico&aba=detalhes',
  ]) {
    await page.goto(url(query));
    await expect(
      page.getByRole('heading', { name: 'Não encontramos este registro.' }),
    ).toBeVisible();
    await expect(nav(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: description, exact: true })).toHaveCount(0);
  }
});

for (const width of [390, 1440]) {
  test(`técnico: abas acessíveis e sem sobreposição a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await login(page, f.tech);
    for (const aba of ['atendimento', 'historico', 'detalhes']) {
      await page.goto(url(`?aba=${aba}`));
      await expect(nav(page)).toHaveCount(1);
      await expect(nav(page).locator('[aria-current="page"]')).toHaveAttribute(
        'href',
        url(`?aba=${aba}`),
      );
      expect(await nav(page).evaluate((el) => getComputedStyle(el).position)).toBe(
        width === 390 ? 'fixed' : 'static',
      );
      const box = (await nav(page).boundingBox())!;
      if (width === 390) {
        expect(box.y + box.height).toBeCloseTo(844, 0);
        expect(box.height).toBeGreaterThanOrEqual(56);
      }
      for (const link of await nav(page).getByRole('link').all())
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(48);
      await noOverflow(page);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
          .violations,
      ).toEqual([]);
      if (width === 390) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const lastBlock = page.locator('.ticket-tab-content > :last-child');
        const last = (await lastBlock.boundingBox())!;
        expect(last.y + last.height).toBeLessThanOrEqual((await nav(page).boundingBox())!.y);
        if (aba === 'atendimento') {
          await page.evaluate(() => window.scrollTo(0, 0));
          expect(await page.evaluate(() => window.scrollY)).toBe(0);
          await page.getByLabel('Adicionar comentário').focus();
          const field = (await page.getByLabel('Adicionar comentário').boundingBox())!;
          expect(field.y + field.height).toBeLessThanOrEqual((await nav(page).boundingBox())!.y);
        }
      }
      // Full-page capture would otherwise paint the offscreen fixed skip link inside the image.
      await page.screenshot({
        style: '.skip-link:not(:focus) { visibility: hidden; }',
        path: `test-results/screenshots/task8-${aba}-${width}.png`,
        fullPage: true,
      });
    }
  });
}
