import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { db } from '../src/lib/db';
import { updateUser } from '../src/lib/services';
import { requireTeamForUpdate, teamOptions, teamOptionsForEdit } from '../src/lib/teams';
import { updateItem } from '../src/lib/stock-service';
import { stockFixture } from './stock-fixtures';
import { teamId } from './fixtures';
let f: Awaited<ReturnType<typeof stockFixture>>;
before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/central_test_/);
  f = await stockFixture();
});
after(() => db.$disconnect());
const invalidTeam = { message: 'Selecione a equipe.' };
async function technician(team: string) {
  const base = await db.user.findUniqueOrThrow({ where: { id: f.tech } });
  return db.user.create({
    data: {
      organizationId: f.organizationId,
      departmentId: base.departmentId,
      passwordHash: base.passwordHash,
      role: 'TI',
      teamId: team,
      name: 'Técnico existente',
      username: `edit.${randomUUID().replaceAll('-', '')}`,
      mustChangePassword: false,
    },
  });
}
const userFields = (user: {
  name: string;
  username: string;
  departmentId: string;
  teamId: string | null;
}) => ({
  name: user.name,
  username: user.username,
  departmentId: user.departmentId,
  role: 'TI',
  teamId: user.teamId,
  active: true,
});
const stockItem = (team: string) =>
  db.stockItem.create({
    data: {
      organizationId: f.organizationId,
      teamId: team,
      kind: 'MATERIAL',
      unit: 'UNIDADE',
      balance: 10,
      name: `Item existente ${randomUUID()}`,
    },
  });
for (const key of ['FROTA', 'OBRAS'] as const) {
  test(`${key}: somente a equipe atual aparece adicionalmente nas opções de edição`, async () => {
    const current = await teamId(f.organizationId, key);
    const options = await teamOptionsForEdit(db, f.organizationId, current);
    assert.deepEqual(
      options.map((t) => t.key),
      ['TI', 'ELETRICA', key],
    );
    assert.equal(options.find((t) => t.id === current)?.name, key === 'FROTA' ? 'Frota' : 'Obras');
    assert.deepEqual(
      (await teamOptions(db, f.organizationId)).map((t) => t.key),
      ['TI', 'ELETRICA'],
    );
  });
  test(`${key}: técnico existente pode ser editado mantendo a equipe`, async () => {
    const team = await teamId(f.organizationId, key);
    const user = await technician(team);
    const ticket = await db.ticket.create({
      data: {
        organizationId: f.organizationId,
        teamId: team,
        description: 'Chamado existente em atendimento',
        requesterName: 'Solicitante',
        impact: 'BAIXO',
        status: 'EM_ATENDIMENTO',
        assigneeId: user.id,
        startedAt: new Date(),
      },
    });
    await updateUser(f.admin, user.id, {
      ...userFields(user),
      name: 'Nome atualizado',
      stockKeeper: true,
    });
    assert.equal(
      (await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).assigneeId,
      user.id,
    );
    const saved = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(saved.teamId, team);
    assert.equal(saved.name, 'Nome atualizado');
    assert.equal(saved.stockKeeper, true);
  });
  test(`${key}: mudar técnico para a equipe desligada continua recusado`, async () => {
    const team = await teamId(f.organizationId, key);
    for (const current of [
      f.ti,
      await teamId(f.organizationId, key === 'FROTA' ? 'OBRAS' : 'FROTA'),
    ]) {
      const user = await technician(current);
      await assert.rejects(
        updateUser(f.admin, user.id, { ...userFields(user), teamId: team }),
        invalidTeam,
      );
      assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).teamId, current);
    }
  });
  test(`${key}: técnico existente pode ser desativado sem trocar de equipe`, async () => {
    const team = await teamId(f.organizationId, key);
    const user = await technician(team);
    await updateUser(f.admin, user.id, { ...userFields(user), active: false });
    const saved = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(saved.active, false);
    assert.equal(saved.teamId, team);
  });
  test(`${key}: item existente pode ser editado mantendo a equipe`, async () => {
    const team = await teamId(f.organizationId, key);
    const item = await stockItem(team);
    await updateItem(f.admin, item.id, {
      name: `${item.name} editado`,
      teamId: team,
      unit: 'UNIDADE',
      minimum: '2',
    });
    const saved = await db.stockItem.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(saved.teamId, team);
    assert.equal(saved.name, `${item.name} editado`);
    assert.equal(saved.minimum?.toString(), '2');
  });
  test(`${key}: mudar item para a equipe desligada continua recusado`, async () => {
    const team = await teamId(f.organizationId, key);
    for (const current of [
      f.ti,
      await teamId(f.organizationId, key === 'FROTA' ? 'OBRAS' : 'FROTA'),
    ]) {
      const item = await stockItem(current);
      await assert.rejects(
        updateItem(f.admin, item.id, { name: item.name, teamId: team, unit: 'UNIDADE' }),
        invalidTeam,
      );
      assert.equal(
        (await db.stockItem.findUniqueOrThrow({ where: { id: item.id } })).teamId,
        current,
      );
    }
  });
}

test('preservar equipe atual ainda exige atividade e mesma organização', async () => {
  const foreign = await db.organization.create({ data: { name: `Org edição ${randomUUID()}` } });
  const foreignTeam = await teamId(foreign.id, 'FROTA');
  await assert.rejects(
    db.$transaction((tx) => requireTeamForUpdate(tx, f.organizationId, foreignTeam, foreignTeam)),
    invalidTeam,
  );
  assert.deepEqual(
    (await teamOptionsForEdit(db, f.organizationId, foreignTeam)).map((t) => t.key),
    ['TI', 'ELETRICA'],
  );
  await db.team.update({ where: { id: foreignTeam }, data: { active: false } });
  await assert.rejects(
    db.$transaction((tx) => requireTeamForUpdate(tx, foreign.id, foreignTeam, foreignTeam)),
    invalidTeam,
  );
  assert.deepEqual(
    (await teamOptionsForEdit(db, foreign.id, foreignTeam)).map((t) => t.key),
    ['TI', 'ELETRICA'],
  );
});
