import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { stockFixture } from '../stock-fixtures';
import { syntheticCnpj } from '../fixtures';
import { db } from '../../src/lib/db';
import { createTicket, claimTicket, changeStatus } from '../../src/lib/services';

let f: Awaited<ReturnType<typeof stockFixture>>;
let companyId: string;
let blockedId: string;
let partialId: string;
let resolvedId: string;
let lowId: string;
let longId: string;
const longCompany = 'Central de Operações e Atendimento às Unidades da Região Metropolitana';
const longUnit = 'Unidade de Manutenção e Distribuição de Equipamentos da Região Metropolitana';
const longDepartment = 'Coordenação de Planejamento e Atendimento às Operações Administrativas';
const longDescription =
  'O sistema de atendimento apresenta lentidão e falhas intermitentes ao consultar os registros. ' +
  'A equipe precisa verificar a conexão, os computadores e o acesso às pastas compartilhadas. '.repeat(
    12,
  );

// This spec owns its users and company; other specs' data and order are irrelevant.
test.beforeAll(async () => {
  f = await stockFixture();
  const company = await db.company.create({
    data: {
      organizationId: f.organizationId,
      displayName: longCompany,
      cnpj: syntheticCnpj(),
    },
  });
  companyId = company.id;
  await db.user.update({ where: { id: f.employee }, data: { primaryCompanyId: companyId } });
  const create = (impact: 'BLOQUEADO' | 'PARCIAL' | 'BAIXO', description: string) =>
    createTicket(f.employee, { description, impact, companyId, teamId: f.ti });
  blockedId = (await create('BLOQUEADO', 'Sistema indisponível para toda a equipe.')).id;
  partialId = (await create('PARCIAL', 'Impressora funciona apenas em um computador.')).id;
  resolvedId = (await create('BLOQUEADO', 'Acesso ao sistema já foi recuperado.')).id;
  lowId = (await create('BAIXO', 'Ajustar a posição do monitor do atendimento.')).id;
  await claimTicket(f.tech, resolvedId);
  await changeStatus(f.tech, resolvedId, {
    status: 'RESOLVIDO',
    note: 'Acesso recuperado e verificado no teste.',
    complexity: 'BAIXA',
  });
  const unit = await db.unit.create({ data: { companyId, name: longUnit } });
  const department = await db.department.create({
    data: { organizationId: f.organizationId, name: `${longDepartment} ${companyId}` },
  });
  await db.user.update({
    where: { id: f.employee },
    data: { departmentId: department.id, primaryUnitId: unit.id },
  });
  longId = (
    await createTicket(f.employee, {
      description: longDescription,
      impact: 'PARCIAL',
      companyId,
      unitId: unit.id,
      teamId: f.ti,
    })
  ).id;
  await mkdir('test-results/screenshots', { recursive: true });
});

test.afterAll(() => db.$disconnect());

async function noOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    elements: ['.main-content', '.list-panel', '.table-scroll', 'table', '.mobile-nav'].map(
      (selector) => {
        const el = document.querySelector(selector);
        return {
          selector,
          width: el?.getBoundingClientRect().width,
          right: el?.getBoundingClientRect().right,
          scrollWidth: el?.scrollWidth,
          clientWidth: el?.clientWidth,
        };
      },
    ),
  }));
  // Soft: a failure at one width must not skip the captures at the other widths.
  expect.soft(dimensions.document <= dimensions.viewport, JSON.stringify(dimensions)).toBe(true);
}

async function login(page: Page, userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}

async function capture(page: Page, screen: string, width: number) {
  const size = width === 1440 ? 'desktop' : width === 390 ? 'mobile' : String(width);
  const path = `test-results/screenshots/fase1-${screen}-${size}.png`;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path, fullPage: true });
  // Keep the PNG even if a real redesign regression makes either assertion fail.
  await test.step(`${screen} ${width}px: axe e noOverflow após a captura`, async () => {
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect.soft(axe.violations, `${path}: violações axe`).toEqual([]);
    await noOverflow(page);
  });
}

test('fila distingue urgências abertas, mantém resolvido neutro e é acessível no celular', async ({
  page,
}) => {
  await login(page, f.tech);
  await page.goto(`/chamados?companyId=${companyId}`);

  const blocked = page.locator(`a.ticket-row[href="/chamados/${blockedId}"]`);
  const partial = page.locator(`a.ticket-row[href="/chamados/${partialId}"]`);
  const resolved = page.locator(`a.ticket-row[href="/chamados/${resolvedId}"]`);
  const low = page.locator(`a.ticket-row[href="/chamados/${lowId}"]`);
  const long = page.locator(`a.ticket-row[href="/chamados/${longId}"]`);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await expect(page.locator('.ticket-row')).toHaveCount(5);
    await expect(long.locator('h3')).toHaveText(longDescription.trim());
    await expect(long.locator('.location-badge')).toHaveText(`${longCompany} · ${longUnit}`);
    await expect(long.locator('.ticket-eyebrow')).toContainText(longDepartment);
    for (const [row, urgency, srLabel] of [
      [blocked, 'BLOQUEADO', 'Urgência bloqueada'],
      [partial, 'PARCIAL', 'Urgência parcial'],
    ] as const) {
      await expect(row).toHaveAttribute('data-urgency', urgency);
      await expect(row).toHaveAttribute('data-tinted', 'true');
      await expect(row).toHaveClass(/ticket-row-urgent/);
      await expect(row).toHaveCSS('border-left-width', '8px');
      await expect(row.locator('.ticket-urgency svg')).toHaveCount(1);
      await expect(row.locator('.ticket-urgency .sr-only')).toHaveText(srLabel);
    }
    await expect(blocked.getByText('Bloqueado', { exact: true })).toBeVisible();
    await expect(partial.getByText('Parcial', { exact: true })).toBeVisible();
    await expect(resolved).toHaveAttribute('data-urgency', 'BLOQUEADO');
    await expect(resolved).not.toHaveAttribute('data-tinted');
    await expect(resolved).not.toHaveClass(/ticket-row-urgent/);
    await expect(resolved.locator('.ticket-urgency svg')).toHaveCount(0);
    await expect(resolved.getByText('Bloqueado', { exact: true })).toHaveCount(0);
    await expect(resolved).toContainText('Resolvido, aguardando confirmação');
    await expect(low).toHaveAttribute('data-urgency', 'BAIXO');
    await expect(low).not.toHaveAttribute('data-tinted');
    await expect(low).not.toHaveClass(/ticket-row-urgent/);
    await expect(low.locator('.ticket-urgency svg')).toHaveCount(0);
    await expect(low.locator('.sr-only')).toHaveText('Urgência baixa');
    await expect(low.locator('.sr-only')).toHaveCSS('position', 'absolute');
    for (const row of [resolved, low]) {
      await expect(row).toHaveCSS('border-left-width', '1px');
    }
    for (const row of [blocked, partial, resolved, low, long]) {
      await expect(row.locator('h3')).toHaveCSS('font-size', '16px');
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(row.locator('button, input, a')).toHaveCount(0);
    }
    const background = await blocked.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(background).not.toBe(await low.evaluate((el) => getComputedStyle(el).backgroundColor));
    await blocked.hover();
    await expect(blocked).toHaveCSS('background-color', background);
    await page.mouse.move(0, 0);
    await capture(page, 'fila-tecnico', width);
  }
});

test('capturas da visão geral e das ações de assumir e resolver como técnico', async ({ page }) => {
  await login(page, f.tech);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Registre um atendimento' })).toBeVisible();
    await capture(page, 'inicio-tecnico', width);

    await page.goto(`/chamados/${blockedId}`);
    await expect(page.getByRole('button', { name: 'Assumir chamado', exact: true })).toBeVisible();
    await capture(page, 'detalhe-aberto-tecnico', width);
  }

  await page.getByRole('button', { name: 'Assumir chamado', exact: true }).click();
  await expect(page.getByText('Em atendimento', { exact: true })).toBeVisible();
  await page.getByText('Resolver chamado', { exact: true }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await expect(page.getByLabel('Relatório da resolução')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Confirmar resolução', exact: true }),
    ).toBeVisible();
    await capture(page, 'detalhe-resolver-tecnico', width);
  }
});

test('capturas da visão geral e da confirmação pendente como funcionário solicitante', async ({
  page,
}) => {
  await login(page, f.employee);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Precisa de ajuda?' })).toBeVisible();
    await capture(page, 'inicio-funcionario', width);

    await page.goto(`/chamados/${resolvedId}`);
    await expect(
      page.getByText('Resolvido, aguardando confirmação', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resolveu', exact: true })).toBeVisible();
    await expect(page.getByText('Continua com problema', { exact: true })).toBeVisible();
    await capture(page, 'detalhe-confirmacao-funcionario', width);
  }
});

test('capturas da página de login', async ({ page }) => {
  await page.goto('/login');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await expect(
      page.getByRole('heading', { name: 'Central de Suporte', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
    await capture(page, 'login', width);
  }
});

for (const width of [1440, 390, 360]) {
  test(`capturas dos selos e dos seis atalhos e do menu Mais como administrador em ${width}px`, async ({
    page,
  }) => {
    await login(page, f.admin);
    const keeper = await db.user.findUniqueOrThrow({ where: { id: f.keeper } });
    // Search only this fixture's keeper so badges cannot depend on pagination or another spec.
    await page.goto(`/admin/usuarios?busca=${encodeURIComponent(keeper.username)}`);
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.locator('.status-active')).toHaveText('Ativo');
    await expect(page.locator('.status-stock')).toHaveText('Estoque');
    await capture(page, 'admin-usuarios', width);
    if (width !== 1440) {
      const menu = page.locator('.mobile-nav');
      await expect(menu.locator('a')).toHaveCount(5);
      await expect(menu.getByRole('button', { name: 'Mais', exact: true })).toHaveClass(/active/);
      await expect(menu.getByRole('link', { name: 'Chamados', exact: true })).toBeVisible();
      await menu.getByRole('button', { name: 'Mais', exact: true }).click();
      const more = page.locator('#mobile-more-menu');
      await expect(more.getByRole('link', { name: 'Indicadores', exact: true })).toHaveText(
        'Indicadores',
      );
      await expect(more.getByRole('link', { name: 'Administração', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await more.getByRole('link', { name: 'Relatórios', exact: true }).waitFor();
      for (const link of await menu.locator('a').all()) {
        await link.scrollIntoViewIfNeeded();
        const box = (await link.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(48);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(await link.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
    }
  });
}
