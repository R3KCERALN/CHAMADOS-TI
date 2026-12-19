import { test, expect, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { db } from '../../src/lib/db';
import { APP_ORGANIZATION_ID as organizationId } from '../../src/lib/config';
import { hashPassword } from '../../src/lib/auth-service';
import { createTicket } from '../../src/lib/services';
import { addCommentWithPhotos } from '../../src/lib/ticket-photos';
import { syntheticCnpj, teamId } from '../fixtures';
import type { Role } from '../../src/generated/prisma/client';

test.use({ actionTimeout: 10000 });

let companyId: string;
let users: Record<'employee' | 'tech' | 'manager', { id: string; username: string }>;
let tickets: Record<'upload' | 'existing' | 'limit', Awaited<ReturnType<typeof createTicket>>>;
let existingPhotoId: string;
let png: Buffer;
const photoAlt = (number: number) => `Foto do chamado CS-${String(number).padStart(4, '0')}`;

test.beforeAll(async () => {
  if (!process.env.TEST_DATABASE_NAME?.startsWith('central_test_'))
    throw new Error('Banco de teste obrigatório');
  companyId = (
    await db.company.create({
      data: {
        organizationId,
        displayName: 'Filial exclusiva fotos de chamado',
        cnpj: syntheticCnpj(),
      },
    })
  ).id;
  const department = await db.department.create({
    data: { organizationId, name: `Fotos ${randomUUID()}` },
  });
  const ti = await teamId(organizationId, 'TI');
  const passwordHash = await hashPassword(process.env.TEST_PASSWORD!);
  const user = (role: Role) =>
    db.user.create({
      data: {
        organizationId,
        name: `Fotos ${role}`,
        username: `fotos.${randomUUID().replaceAll('-', '')}`,
        role,
        passwordHash,
        mustChangePassword: false,
        departmentId: department.id,
        primaryCompanyId: companyId,
        ...(role === 'TI' ? { teamId: ti } : {}),
      },
      select: { id: true, username: true },
    });
  users = {
    employee: await user('FUNCIONARIO'),
    tech: await user('TI'),
    manager: await user('GESTOR'),
  };
  tickets = {} as typeof tickets;
  for (const key of ['upload', 'existing', 'limit'] as const)
    tickets[key] = await createTicket(users.employee.id, {
      companyId,
      teamId: ti,
      impact: 'PARCIAL',
      description: `Chamado exclusivo fotos ${key}`,
    });
  png = await sharp({
    create: { width: 24, height: 24, channels: 3, background: '#146c94' },
  })
    .png()
    .toBuffer();
  // Fixtures for read permissions do not depend on the UI upload test running first.
  await addCommentWithPhotos(users.employee.id, tickets.existing.id, 'Foto para a equipe.', [
    { data: png, mime: 'image/png', size: png.length },
  ]);
  existingPhotoId = (
    await db.ticketPhoto.findFirstOrThrow({ where: { ticketId: tickets.existing.id } })
  ).id;
});

test.afterAll(async () => {
  try {
    if (companyId) {
      if (!process.env.TEST_DATABASE_NAME?.startsWith('central_test_'))
        throw new Error('Banco de teste obrigatório');
      await db.$transaction(async (tx) => {
        await tx.pushDelivery.deleteMany({ where: { event: { ticket: { companyId } } } });
        await tx.ticketPhoto.deleteMany({ where: { ticket: { companyId } } });
        await tx.ticketComment.deleteMany({ where: { ticket: { companyId } } });
        await tx.ticketParticipant.deleteMany({ where: { ticket: { companyId } } });
        await tx.ticketEvent.deleteMany({ where: { ticket: { companyId } } });
        await tx.ticket.deleteMany({ where: { companyId } });
      });
    }
  } finally {
    await db.$disconnect();
  }
});

async function login(page: Page, role: keyof typeof users) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(users[role].username);
  await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}

async function loadedPhoto(image: Locator) {
  await expect(image).toBeVisible();
  await image.scrollIntoViewIfNeeded();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
}

test('solicitante envia foto no comentário e abre a imagem em nova aba', async ({ page }) => {
  const ticket = tickets.upload;
  await login(page, 'employee');
  await page.goto(`/chamados/${ticket.id}?aba=atendimento`);
  await expect(page.getByAltText(photoAlt(ticket.number), { exact: true })).toHaveCount(0);
  const content = 'Detalhe do problema na foto enviada pelo solicitante.';
  await page.getByLabel('Adicionar comentário').fill(content);
  await page.getByLabel('Fotos (opcional)', { exact: true }).setInputFiles({
    name: 'problema.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await page.getByRole('button', { name: 'Enviar comentário', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Atualização registrada.' }),
  ).toBeVisible();
  const comment = page.locator('.comment').filter({ hasText: content });
  const thumbnail = comment.getByAltText(photoAlt(ticket.number), { exact: true });
  await loadedPhoto(thumbnail);
  const src = await thumbnail.getAttribute('src');
  expect(src).toMatch(new RegExp(`^/api/chamados/${ticket.id}/fotos/[^/]+$`));
  const popupPromise = page.waitForEvent('popup');
  await comment.getByRole('link', { name: photoAlt(ticket.number), exact: true }).click();
  const popup = await popupPromise;
  try {
    await expect(popup).toHaveURL(new URL(src!, page.url()).href);
    await loadedPhoto(popup.locator('img'));
  } finally {
    await popup.close();
  }
});

test('técnico da equipe vê a miniatura do comentário', async ({ page }) => {
  await login(page, 'tech');
  await page.goto(`/chamados/${tickets.existing.id}?aba=atendimento`);
  const thumbnail = page.getByAltText(photoAlt(tickets.existing.number), { exact: true });
  await expect(thumbnail).toHaveAttribute(
    'src',
    `/api/chamados/${tickets.existing.id}/fotos/${existingPhotoId}`,
  );
  await loadedPhoto(thumbnail);
});

test('GESTOR não acessa o chamado de outro solicitante nem sua foto', async ({ page }) => {
  await login(page, 'manager');
  await page.goto(`/chamados/${tickets.existing.id}`);
  await expect(page.getByRole('heading', { name: 'Não encontramos este registro.' })).toBeVisible();
  await expect(page.getByAltText(photoAlt(tickets.existing.number), { exact: true })).toHaveCount(
    0,
  );
  const response = await page.request.get(
    `/api/chamados/${tickets.existing.id}/fotos/${existingPhotoId}`,
  );
  expect([403, 404]).toContain(response.status());
  expect(response.headers()['content-type']).not.toMatch(/^image\//);
});

test('interface recusa mais de 3 fotos com mensagem em português', async ({ page }) => {
  await login(page, 'employee');
  await page.goto(`/chamados/${tickets.limit.id}?aba=atendimento`);
  await page.getByLabel('Adicionar comentário').fill('Tentativa de envio com quatro fotos.');
  const picker = page.getByLabel('Fotos (opcional)', { exact: true });
  await picker.setInputFiles(
    Array.from({ length: 4 }, (_, index) => ({
      name: `foto-${index + 1}.png`,
      mimeType: 'image/png',
      buffer: png,
    })),
  );
  await expect(page.locator('.field-error')).toHaveText('Selecione no máximo 3 fotos.');
  await expect(picker).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Enviar comentário', exact: true })).toBeDisabled();
  expect(await db.ticketPhoto.count({ where: { ticketId: tickets.limit.id } })).toBe(0);
  expect(await db.ticketComment.count({ where: { ticketId: tickets.limit.id } })).toBe(0);
});
