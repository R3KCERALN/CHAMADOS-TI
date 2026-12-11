import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type { Role } from '../src/generated/prisma/client';
import { db } from '../src/lib/db';
import { APP_ORGANIZATION_ID } from '../src/lib/config';
import { acknowledgeReleaseNotes, getSessionUser } from '../src/lib/auth-service';
import { cardsFor, currentRelease, releaseNotesFor } from '../src/lib/release-notes';

const expectedIcons: Record<Role, string[]> = {
  FUNCIONARIO: ['sparkles', 'tabs', 'check'],
  GESTOR: ['sparkles', 'tabs', 'check', 'plus', 'filter'],
  ADMIN: ['sparkles', 'tabs', 'plus', 'filter', 'users', 'truck', 'clipboard'],
  TI: ['sparkles', 'tabs', 'users', 'truck', 'clipboard'],
};

for (const role of ['FUNCIONARIO', 'GESTOR', 'ADMIN', 'TI'] as const) {
  test(`cardsFor mostra somente as novidades permitidas para ${role}`, () => {
    const cards = cardsFor(role);
    assert.ok(cards.length >= 1);
    assert.deepEqual(cards.map((card) => card.icon).sort(), [...expectedIcons[role]].sort());
    assert.ok(cards.every((card) => card.roles.includes(role)));
    assert.equal(
      cards.some((card) => card.title === 'Relatório ao resolver'),
      role === 'TI' || role === 'ADMIN',
    );
  });
}

test('cards mantêm títulos e frases curtos, sem sigla de perfil no texto visível', () => {
  for (const card of currentRelease.cards) {
    assert.ok(card.title.trim().split(/\s+/).length <= 4);
    assert.ok(card.text.length > 0 && card.text.length <= 90);
    assert.doesNotMatch(`${card.title} ${card.text}`, /\bTI\b/);
  }
});

test('releaseNotesFor não mostra a versão que a conta já leu', () => {
  assert.equal(
    releaseNotesFor(
      { role: 'TI', releaseNotesAckedVersion: currentRelease.id },
      { NODE_ENV: 'test' },
    ),
    null,
  );
});

for (const version of [null, '1999-01']) {
  test(`releaseNotesFor mostra a versão atual quando a leitura é ${version}`, () => {
    const release = releaseNotesFor(
      { role: 'FUNCIONARIO', releaseNotesAckedVersion: version },
      { NODE_ENV: 'test' },
    );
    assert.ok(release);
    assert.equal(release.id, '2026-12');
    assert.equal(release.title, currentRelease.title);
    assert.deepEqual(release.cards, cardsFor('FUNCIONARIO'));
  });
}

test('releaseNotesFor não mostra novidades para papel sem cards', () => {
  const role = 'SEM_CARDS' as Role;
  assert.deepEqual(cardsFor(role), []);
  assert.equal(
    releaseNotesFor({ role, releaseNotesAckedVersion: null }, { NODE_ENV: 'test' }),
    null,
  );
});

test('releaseNotesFor permite desativar fora de produção, com APP_ENV indefinido', () => {
  assert.equal(
    releaseNotesFor(
      { role: 'TI', releaseNotesAckedVersion: null },
      { NODE_ENV: 'test', RELEASE_NOTES_DISABLED: 'true' },
    ),
    null,
  );
});

test('releaseNotesFor ignora a desativação em produção', () => {
  assert.ok(
    releaseNotesFor(
      { role: 'TI', releaseNotesAckedVersion: null },
      { NODE_ENV: 'test', RELEASE_NOTES_DISABLED: 'true', APP_ENV: 'production' },
    ),
  );
});

let departmentId: string;
let foreignOrganizationId: string;
let foreignDepartmentId: string;

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_\d+_[a-f0-9]{8}$/);
  departmentId = (
    await db.department.create({
      data: {
        organizationId: APP_ORGANIZATION_ID,
        name: `Novidades ${randomBytes(6).toString('hex')}`,
      },
    })
  ).id;
  foreignOrganizationId = (await db.organization.create({ data: { name: 'Novidades externa' } }))
    .id;
  foreignDepartmentId = (
    await db.department.create({
      data: { organizationId: foreignOrganizationId, name: 'Novidades externa' },
    })
  ).id;
});
after(() => db.$disconnect());

function makeUser(active = true, foreign = false) {
  return db.user.create({
    data: {
      organizationId: foreign ? foreignOrganizationId : APP_ORGANIZATION_ID,
      departmentId: foreign ? foreignDepartmentId : departmentId,
      name: 'Leitor de novidades',
      username: `novidades.${randomBytes(6).toString('hex')}`,
      passwordHash: 'fixture-not-used-for-login',
      role: 'FUNCIONARIO',
      mustChangePassword: false,
      active,
    },
  });
}

test('coluna de leitura existe e usuário novo começa sem versão lida', async () => {
  const user = await makeUser();
  const [row] = await db.$queryRaw<{ releaseNotesAckedVersion: string | null }[]>`
    SELECT "releaseNotesAckedVersion" FROM "User" WHERE id = ${user.id}
  `;
  assert.equal(row.releaseNotesAckedVersion, null);
  assert.equal(user.releaseNotesAckedVersion, null);
});

test('acknowledgeReleaseNotes grava só a conta pedida e é idempotente', async () => {
  const a = await makeUser();
  const b = await makeUser();
  await acknowledgeReleaseNotes(a.id);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: a.id } })).releaseNotesAckedVersion,
    '2026-12',
  );
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: b.id } })).releaseNotesAckedVersion,
    null,
  );
  await acknowledgeReleaseNotes(a.id);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: a.id } })).releaseNotesAckedVersion,
    '2026-12',
  );
});

test('acknowledgeReleaseNotes não grava em usuário inativo nem de outra organização', async () => {
  for (const user of [await makeUser(false), await makeUser(true, true)]) {
    await acknowledgeReleaseNotes(user.id);
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(after.releaseNotesAckedVersion, null);
    assert.deepEqual(after, user);
  }
});

test('acknowledgeReleaseNotes preserva revisões e sessões; sessão passa a expor a leitura', async () => {
  const user = await makeUser();
  await db.user.update({ where: { id: user.id }, data: { ticketRevision: 17n } });
  const token = randomBytes(32).toString('base64url');
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  const beforeSessions = await db.session.findMany({ where: { userId: user.id } });
  const beforeOrganization = await db.organization.findUniqueOrThrow({
    where: { id: APP_ORGANIZATION_ID },
  });
  assert.equal((await getSessionUser(token))?.releaseNotesAckedVersion, null);
  await acknowledgeReleaseNotes(user.id);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).ticketRevision, 17n);
  assert.deepEqual(await db.session.findMany({ where: { userId: user.id } }), beforeSessions);
  assert.deepEqual(
    await db.organization.findUniqueOrThrow({ where: { id: APP_ORGANIZATION_ID } }),
    beforeOrganization,
  );
  assert.equal((await getSessionUser(token))?.releaseNotesAckedVersion, '2026-12');
});
