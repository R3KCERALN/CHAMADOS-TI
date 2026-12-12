import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  confirmationDaysLeft,
  confirmationDueAt,
  needsRequesterConfirmation,
  resolvedLabel,
} from '../src/lib/confirmation';
import { eventLabels } from '../src/lib/labels';

test('resolvedLabel distingue o estado de confirmação só para chamados resolvidos', () => {
  assert.equal(resolvedLabel('RESOLVIDO', null), 'Resolvido');
  assert.equal(resolvedLabel('RESOLVIDO', undefined), 'Resolvido');
  assert.equal(resolvedLabel('RESOLVIDO', 'PENDENTE'), 'Resolvido, aguardando confirmação');
  assert.equal(resolvedLabel('RESOLVIDO', 'CONFIRMADA'), 'Resolvido, confirmado');
  assert.equal(resolvedLabel('RESOLVIDO', 'AUTOMATICA'), 'Resolvido, fechado automaticamente');
  assert.equal(resolvedLabel('EM_ATENDIMENTO', 'PENDENTE'), 'Em atendimento');
  assert.equal(resolvedLabel('NOVO', null), 'Novo');
});
test('confirmationDueAt soma 72 horas ao momento da resolução', () => {
  assert.equal(
    confirmationDueAt(new Date('2026-11-24T10:00:00Z')).toISOString(),
    '2026-11-27T10:00:00.000Z',
  );
});
test('confirmationDaysLeft arredonda para cima e nunca fica abaixo de 1', () => {
  const now = new Date('2026-11-24T10:00:00Z');
  const after = (hours: number) => new Date(now.getTime() + hours * 3_600_000);
  assert.equal(confirmationDaysLeft(after(72), now), 3);
  assert.equal(confirmationDaysLeft(after(49), now), 3);
  assert.equal(confirmationDaysLeft(after(48), now), 2);
  assert.equal(confirmationDaysLeft(after(1), now), 1);
  assert.equal(confirmationDaysLeft(after(-5), now), 1);
});
test('rótulos dos eventos de confirmação', () => {
  assert.equal(eventLabels.CONFIRMADO, 'Confirmado pelo solicitante');
  assert.equal(eventLabels.CONFIRMADO_AUTOMATICO, 'Fechado automaticamente por falta de resposta');
  assert.equal(eventLabels.CONFIRMACAO_LEMBRETE, 'Lembrete de confirmação enviado');
  assert.equal(eventLabels.REABERTO, 'Solicitante informou que continua com problema');
});
test('needsRequesterConfirmation exige solicitante FUNCIONARIO ativo e diferente de quem resolve', () => {
  const base = {
    requesterId: 'r',
    requesterActive: true,
    requesterRole: 'FUNCIONARIO' as const,
    actorId: 't',
  };
  assert.equal(needsRequesterConfirmation(base), true);
  assert.equal(needsRequesterConfirmation({ ...base, requesterId: null }), false);
  assert.equal(needsRequesterConfirmation({ ...base, requesterActive: false }), false);
  assert.equal(needsRequesterConfirmation({ ...base, requesterActive: undefined }), false);
  assert.equal(needsRequesterConfirmation({ ...base, requesterRole: 'TI' }), false);
  assert.equal(needsRequesterConfirmation({ ...base, actorId: 'r' }), false);
});

for (const role of ['GESTOR', 'FUNCIONARIO', 'TI', 'ADMIN'] as const) {
  test(`needsRequesterConfirmation applies requester rules to ${role}`, () => {
    const input = { requesterId: 'r', requesterActive: true, requesterRole: role, actorId: 't' };
    assert.equal(needsRequesterConfirmation(input), role === 'GESTOR' || role === 'FUNCIONARIO');
    assert.equal(needsRequesterConfirmation({ ...input, requesterActive: false }), false);
    assert.equal(needsRequesterConfirmation({ ...input, actorId: 'r' }), false);
    assert.equal(needsRequesterConfirmation({ ...input, requesterId: null }), false);
  });
}
