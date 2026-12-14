import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { stockFixture } from '../stock-fixtures';
import { syntheticCnpj, teamId } from '../fixtures';
import { db } from '../../src/lib/db';
import {
  createTicket,
  moveTicketTeam,
  claimTicket,
  changeStatus,
  addComment,
  setSupport,
} from '../../src/lib/services';

let f: Awaited<ReturnType<typeof stockFixture>>;
let ticketId: string;
let resolvedId: string;
let fleetId: string;
let actionNewId: string;
let actionActiveId: string;
let actionResolvedId: string;
let waitingId: string;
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
  // Existing Fleet data must render with Fleet disabled in the app project.
  await db.ticket.update({
    where: { id: fleetId },
    data: { teamId: await teamId(f.organizationId, 'FROTA') },
  });
  actionNewId = (await create('Chamado novo para a matriz de ações e permissões.')).id;
  await claimTicket(f.tech, actionNewId);
  await setSupport(f.tech, actionNewId, f.electrician, true);
  await moveTicketTeam(f.admin, actionNewId, f.electric);
  await moveTicketTeam(f.admin, actionNewId, f.ti);
  actionActiveId = (await create(description)).id;
  await claimTicket(f.tech, actionActiveId);
  await setSupport(f.tech, actionActiveId, f.electrician, true);
  actionResolvedId = (await create('Chamado resolvido da matriz de ações.')).id;
  await claimTicket(f.tech, actionResolvedId);
  await setSupport(f.tech, actionResolvedId, f.electrician, true);
  await changeStatus(f.tech, actionResolvedId, {
    status: 'RESOLVIDO',
    complexity: 'BAIXA',
    note: 'Serviço concluído para testar permissões.',
  });
  waitingId = (await create('Chamado aguardando para a matriz de ações.')).id;
  await claimTicket(f.tech, waitingId);
  await changeStatus(f.tech, waitingId, {
    status: 'AGUARDANDO',
    waitingReason: 'PECA',
    note: 'Peça em separação.',
  });
  await setSupport(f.tech, waitingId, f.electrician, true);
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
  const commentsHref = new URL((await commentsNext.getAttribute('href'))!, page.url());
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
  const eventsHref = new URL((await eventsNext.getAttribute('href'))!, page.url());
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
  // Drop the session without depending on any visible "Sair" button at the current viewport.
  await page.context().clearCookies();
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
    await page.getByText('Continua com problema', { exact: true }).click();
    const reason = page.getByLabel('O que continua errado?', { exact: true });
    await expect(reason).toHaveAttribute('minlength', '3');
    await expect(reason).toHaveAttribute('maxlength', '1000');
    await reason.fill('ab');
    expect(await reason.evaluate((el: HTMLTextAreaElement) => el.validity.tooShort)).toBe(true);
  }
});

test('ADMIN tem três abas; Frota sem veículo mantém aviso e formulário abertos em Detalhes; GESTOR não encontra chamado alheio', async ({
  page,
}) => {
  await login(page, f.admin);
  await page.goto(`/chamados/${fleetId}?aba=detalhes`);
  await expect(nav(page).getByRole('link')).toHaveCount(3);
  await expect(page.locator('.ticket-context')).toContainText('Frota');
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
  await expect(page.getByRole('heading', { name: 'Não encontramos este registro.' })).toBeVisible();
  await expect(nav(page)).toHaveCount(0);
  await expect(page.locator('.description')).toHaveCount(0);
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
          const comment = page.getByLabel('Adicionar comentário');
          const navTop = (await nav(page).boundingBox())!.y;
          // Without the scroll margin the field would stay under the fixed bar: prove it starts there.
          const before = (await comment.boundingBox())!;
          expect(before.y + before.height).toBeGreaterThan(navTop);
          await comment.focus();
          expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
          const field = (await comment.boundingBox())!;
          expect(field.y + field.height).toBeLessThanOrEqual(navTop);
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

// A wrong permission branch, duplicate form or escaped secondary action must fail these cases.
for (const role of ['tech', 'admin', 'electrician', 'employee', 'other'] as const) {
  test(`barra da ação: estados e permissões de ${role}`, async ({ page }) => {
    await login(page, f[role]);
    const permitted = role === 'tech' || role === 'admin';
    for (const [id, kind] of [
      [actionNewId, 'claim'],
      [actionActiveId, 'resolve'],
      [waitingId, 'resume'],
      [actionResolvedId, null],
    ] as const) {
      // The electrician has access only through support, including NOVO after the team move.
      const expected = permitted || (role === 'other' && kind === 'claim') ? kind : null;
      await page.goto(`/chamados/${id}?aba=atendimento`);
      await expect(page.locator('.description')).toBeVisible();
      const bar = page.locator('.ticket-action-bar');
      await expect(bar).toHaveCount(expected ? 1 : 0);
      await expect(page.locator('.ticket-detail-page')).toHaveClass(
        expected ? /has-action-bar/ : /^(?!.*has-action-bar)/,
      );
      await expect(page.locator('form:has(input[name="intent"][value="claim"])')).toHaveCount(
        expected === 'claim' ? 1 : 0,
      );
      await expect(
        page.locator('form:has(input[name="status"][value="EM_ATENDIMENTO"])'),
      ).toHaveCount(expected === 'resume' ? 1 : 0);
      if (expected === 'claim')
        await expect(
          bar.getByRole('button', { name: 'Assumir chamado', exact: true }),
        ).toBeVisible();
      if (expected === 'resume')
        await expect(
          bar.getByRole('button', { name: 'Retomar atendimento', exact: true }),
        ).toBeVisible();
      if (expected === 'resolve')
        await expect(
          bar.getByRole('link', { name: 'Resolver chamado', exact: true }),
        ).toHaveAttribute('href', `/chamados/${id}?aba=atendimento#resolver`);
      await expect(page.locator('#resolution')).toHaveCount(
        permitted && (kind === 'resolve' || kind === 'resume') ? 1 : 0,
      );
      if (expected === 'resume') {
        await expect(page.locator('details#resolver')).not.toHaveAttribute('open');
        await page.locator('#resolver > summary').click();
        await expect(page.locator('#resolution')).toBeVisible();
      }
      if (role === 'employee') await expect(page.locator('.ticket-summary')).toHaveCount(0);
      if (!permitted) {
        await expect(page.locator('.more-actions')).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: 'Assumir chamado', exact: true }),
        ).toHaveCount(expected === 'claim' ? 1 : 0);
      }
      for (const aba of role === 'employee' ? ['historico'] : ['historico', 'detalhes']) {
        await page.goto(`/chamados/${id}?aba=${aba}`);
        await expect(nav(page).locator('[aria-current="page"]')).toContainText(
          aba === 'historico' ? 'Histórico' : 'Detalhes',
        );
        await expect(bar).toHaveCount(expected ? 1 : 0);
        await expect(page.locator('#resolution, .more-actions')).toHaveCount(0);
        await expect(page.locator('form:has(input[name="intent"][value="claim"])')).toHaveCount(
          expected === 'claim' ? 1 : 0,
        );
        await expect(
          page.locator('form:has(input[name="status"][value="EM_ATENDIMENTO"])'),
        ).toHaveCount(expected === 'resume' ? 1 : 0);
      }
    }
  });
}

test('resolver entre abas, erro no mesmo formulário e ações secundárias agrupadas', async ({
  page,
}) => {
  await login(page, f.tech);
  for (const aba of ['historico', 'detalhes']) {
    await page.goto(`/chamados/${actionActiveId}?aba=${aba}`);
    await expect(page.locator('#resolution')).toHaveCount(0);
    if (aba === 'detalhes') {
      const panel = page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Equipe de atendimento', exact: true }) });
      await expect(panel).toHaveCount(1);
      await expect(panel.locator('.assignee-name')).toHaveText('Pessoa TI');
      await expect(panel.locator('.support-person')).toContainText('Pessoa TI');
      await expect(panel.locator('form, button, select')).toHaveCount(0);
    }
    await page.getByRole('link', { name: 'Resolver chamado', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${actionActiveId}\\?aba=atendimento#resolver$`));
    await expect(page.locator('#resolution')).toHaveCount(1);
    await expect(page.locator('#resolution')).toBeVisible();
    await expect(page.locator('#resolver')).not.toHaveJSProperty('tagName', 'DETAILS');
  }
  const form = page.locator('#resolver form');
  await form.locator('#resolution-complexity').selectOption('BAIXA');
  // Exercise the server boundary, bypassing only browser constraint validation.
  await form.evaluate((el: HTMLFormElement) => {
    el.noValidate = true;
  });
  for (const report of ['', 'Curto']) {
    await form.locator('#resolution').fill(report);
    await form.getByRole('button', { name: 'Confirmar resolução', exact: true }).click();
    await expect(form.locator('#resolution-error')).toBeVisible();
    await expect(form.locator('#resolution')).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(new RegExp(`/${actionActiveId}\\?aba=atendimento#resolver$`));
    await expect(nav(page).locator('[aria-current="page"]')).toContainText('Atendimento');
    await expect(page.locator('#resolution')).toHaveCount(1);
  }
  const more = page.locator('details.more-actions');
  await expect(more).toHaveCount(1);
  await expect(more).not.toHaveAttribute('open');
  await expect(
    page.locator('summary.button.secondary').filter({ hasText: 'Colocar em aguardando' }),
  ).toBeVisible();
  await more.locator(':scope > summary').click();
  for (const label of ['Transferir responsável', 'Mudar de equipe']) {
    const summary = page.locator('summary').filter({ hasText: label });
    await expect(summary).toHaveCount(1);
    await expect(more.locator('summary').filter({ hasText: label })).toHaveCount(1);
    await summary.click();
  }
  for (const intent of ['assign', 'team-move', 'support-add', 'support-remove']) {
    const selector = `form:has(input[name="intent"][value="${intent}"])`;
    await expect(more.locator(selector)).toHaveCount(1);
    await expect(page.locator(selector)).toHaveCount(1);
  }
  await expect(more.getByRole('button', { name: 'Adicionar apoio', exact: true })).toBeVisible();
  await expect(more.getByRole('button', { name: 'Remover', exact: true })).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`barra e ações acessíveis sem cobrir conteúdo ou foco a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await login(page, f.tech);
    for (const [id, state] of [
      [actionNewId, 'novo'],
      [waitingId, 'aguardando'],
      [actionActiveId, 'atendimento'],
      [actionResolvedId, 'resolvido'],
    ] as const) {
      await page.goto(`/chamados/${id}?aba=atendimento`);
      await expect(page.locator('.description')).toBeVisible();
      const bar = page.locator('.ticket-action-bar');
      await expect(bar).toHaveCount(state === 'resolvido' ? 0 : 1);
      if (state !== 'resolvido') {
        expect(await bar.evaluate((el) => getComputedStyle(el).position)).toBe(
          width === 390 ? 'fixed' : 'static',
        );
        const box = (await bar.boundingBox())!;
        expect((await bar.locator('.button').boundingBox())!.height).toBeGreaterThanOrEqual(52);
        if (width === 390) {
          expect(
            Math.abs(box.y + box.height - (await nav(page).boundingBox())!.y),
          ).toBeLessThanOrEqual(1);
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          const last = (await page.locator('.ticket-tab-content > :last-child').boundingBox())!;
          expect(last.y + last.height).toBeLessThanOrEqual(box.y);
          if (state === 'atendimento') {
            await page.evaluate(() => window.scrollTo(0, 0));
            expect(await page.evaluate(() => window.scrollY)).toBe(0);
            await page.locator('#resolution').focus();
            expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
            const field = (await page.locator('#resolution').boundingBox())!;
            expect(field.y + field.height).toBeLessThanOrEqual(box.y);
            // A reduced viewport simulates the space available with a mobile keyboard.
            await page.setViewportSize({ width, height: 520 });
            await page.locator('#resolution-complexity').focus();
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.locator('#resolution').focus();
            expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
            const reducedField = (await page.locator('#resolution').boundingBox())!;
            expect(reducedField.y + reducedField.height).toBeLessThanOrEqual(
              (await bar.boundingBox())!.y,
            );
            await page.setViewportSize({ width, height: 844 });
          }
        } else {
          const header = (await page.locator('.ticket-header').boundingBox())!;
          expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
          const aside = page.getByRole('complementary', { name: 'Resumo do chamado', exact: true });
          await expect(aside).toBeVisible();
          await expect(aside.locator('[id], form, button')).toHaveCount(0);
        }
      }
      await noOverflow(page);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
          .violations,
      ).toEqual([]);
      if (state === 'atendimento') {
        if (width === 390)
          await expect(page.getByRole('complementary', { name: 'Resumo do chamado' })).toBeHidden();
        await page.locator('#resolution').scrollIntoViewIfNeeded();
        await page.screenshot({
          path: `test-results/screenshots/task9-atendimento-${width}.png`,
          style: '.skip-link:not(:focus) { visibility: hidden; }',
          fullPage: true,
        });
        await page.locator('.more-actions > summary').click();
        await noOverflow(page);
        expect(
          (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
            .violations,
        ).toEqual([]);
        await page.screenshot({
          path: `test-results/screenshots/task9-mais-acoes-${width}.png`,
          style: '.skip-link:not(:focus) { visibility: hidden; }',
          fullPage: true,
        });
        await page.goto(`/chamados/${actionActiveId}?aba=detalhes`);
        await expect(
          page.getByRole('heading', { name: 'Equipe de atendimento', exact: true }),
        ).toBeVisible();
        await page.screenshot({
          path: `test-results/screenshots/task9-detalhes-${width}.png`,
          style: '.skip-link:not(:focus) { visibility: hidden; }',
          fullPage: true,
        });
      }
    }
  });
}

// Fase 2 screenshots: axe and overflow run first on every state; the viewport shot keeps the fixed
// bars where the user sees them, the full-page shot shows the whole tab.
async function capturePhase2(page: Page, name: string, width: number) {
  const size = width === 1440 ? 'desktop' : 'mobile';
  const path = `test-results/screenshots/fase2-${name}-${size}`;
  await page.evaluate(() => document.fonts.ready);
  await noOverflow(page);
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
    `${path}: violações axe`,
  ).toEqual([]);
  const style = '.skip-link:not(:focus) { visibility: hidden; }';
  await page.screenshot({ path: `${path}.png`, style, fullPage: false });
  await page.screenshot({ path: `${path}-completa.png`, style, fullPage: true });
}

for (const width of [390, 1440]) {
  test(`capturas da fase 2: técnico nas abas e estados a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await login(page, f.tech);
    for (const aba of ['atendimento', 'historico', 'detalhes']) {
      await page.goto(`/chamados/${actionActiveId}?aba=${aba}`);
      await expect(nav(page).locator('[aria-current="page"]')).toBeVisible();
      await expect(page.locator('.ticket-action-bar')).toHaveCount(1);
      await capturePhase2(page, `${aba}-tecnico`, width);
      if (aba === 'atendimento' && width === 390) {
        await page.locator('.more-actions > summary').click();
        await expect(page.locator('details.more-actions')).toHaveAttribute('open', '');
        await capturePhase2(page, 'atendimento-tecnico-mais-acoes', width);
      }
    }
    await page.goto(`/chamados/${actionResolvedId}?aba=atendimento`);
    await expect(page.locator('.description')).toBeVisible();
    await expect(page.locator('.ticket-action-bar')).toHaveCount(0);
    await capturePhase2(page, 'atendimento-tecnico-resolvido', width);
    await page.goto(`/chamados/${actionNewId}?aba=atendimento`);
    await expect(
      page
        .locator('.ticket-action-bar')
        .getByRole('button', { name: 'Assumir chamado', exact: true }),
    ).toBeVisible();
    await capturePhase2(page, 'atendimento-tecnico-novo', width);
  });

  test(`capturas da fase 2: solicitante com confirmação pendente a ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await login(page, f.employee);
    await page.goto(`/chamados/${resolvedId}?aba=atendimento`);
    await expect(page.locator('.confirmation-banner')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resolveu', exact: true })).toBeVisible();
    await capturePhase2(page, 'atendimento-solicitante-confirmacao', width);
  });
}
