import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { db } from '../../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../../src/lib/config';
import { hashPassword } from '../../src/lib/auth-service';
import { syntheticCnpj } from '../fixtures';

let manager: { id: string; username: string };

test.beforeAll(async () => {
  if (!process.env.TEST_DATABASE_NAME?.startsWith('central_test_'))
    throw new Error('Banco de teste obrigatório');
  const department = await db.department.create({
    data: { organizationId, name: `Relatórios ${randomUUID()}` },
  });
  const company = await db.company.create({
    data: {
      organizationId,
      displayName: `Local relatórios ${randomUUID()}`,
      cnpj: syntheticCnpj(),
    },
  });
  manager = await db.user.create({
    data: {
      organizationId,
      name: 'Gestor de relatórios',
      username: `relatorio.${randomUUID().replaceAll('-', '').slice(0, 20)}`,
      role: 'GESTOR',
      passwordHash: await hashPassword(process.env.TEST_PASSWORD!),
      mustChangePassword: false,
      departmentId: department.id,
      primaryCompanyId: company.id,
    },
    select: { id: true, username: true },
  });
});

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(manager.username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}

test('gestor marca blocos, escolhe período personalizado e baixa o PDF', async ({ page }) => {
  await login(page);
  await page.goto('/gestor/relatorios');
  await expect(page.getByRole('heading', { name: 'Relatórios', exact: true })).toBeVisible();
  await expect(
    page.locator('.desktop-nav').getByRole('link', { name: 'Relatórios' }),
  ).toBeVisible();

  await page.getByRole('radio', { name: 'Personalizado', exact: true }).check();
  await page.getByLabel('Início (personalizado)').fill('2026-09-01');
  await page.getByLabel('Fim (personalizado)').fill('2026-09-30');
  await page.getByRole('checkbox', { name: /Tempo para assumir/ }).check();
  await page.getByRole('checkbox', { name: /Lista por área e técnico/ }).check();
  await page.getByRole('checkbox', { name: 'Descrição', exact: true }).check();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Gerar PDF', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('central-suporte-relatorio.pdf');
  const path = await download.path();
  expect((await readFile(path!)).subarray(0, 4).toString('latin1')).toBe('%PDF');
});

test('página de relatórios cabe no celular e passa na checagem de acessibilidade', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/gestor/relatorios');
  await expect(page.getByRole('heading', { name: 'Relatórios', exact: true })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
});
