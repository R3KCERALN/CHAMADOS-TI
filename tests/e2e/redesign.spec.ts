import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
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

test.beforeAll(async () => {
  f = await stockFixture();
  const company = await db.company.create({
    data: {
      organizationId: f.organizationId,
      displayName: 'Fila de urgências E2E',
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
});

test.afterAll(() => db.$disconnect());

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
}

test('fila distingue urgências abertas, mantém resolvido neutro e é acessível no celular', async ({
  page,
}) => {
  const user = await db.user.findUniqueOrThrow({ where: { id: f.tech } });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
  await page.goto(`/chamados?companyId=${companyId}`);

  const blocked = page.locator(`a.ticket-row[href="/chamados/${blockedId}"]`);
  const partial = page.locator(`a.ticket-row[href="/chamados/${partialId}"]`);
  const resolved = page.locator(`a.ticket-row[href="/chamados/${resolvedId}"]`);
  const low = page.locator(`a.ticket-row[href="/chamados/${lowId}"]`);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(page.locator('.ticket-row')).toHaveCount(4);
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
    for (const row of [blocked, partial, resolved, low]) {
      await expect(row.locator('h3')).toHaveCSS('font-size', '16px');
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(row.locator('button, input, a')).toHaveCount(0);
    }
    const background = await blocked.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(background).not.toBe(await low.evaluate((el) => getComputedStyle(el).backgroundColor));
    await blocked.hover();
    await expect(blocked).toHaveCSS('background-color', background);
    await noOverflow(page);
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
  }
});
