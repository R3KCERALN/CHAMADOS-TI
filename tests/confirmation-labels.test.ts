import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmationDueAt, resolvedLabel } from '../src/lib/confirmation';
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
test('rótulos dos eventos de confirmação', () => {
  assert.equal(eventLabels.CONFIRMADO, 'Confirmado pelo solicitante');
  assert.equal(eventLabels.CONFIRMADO_AUTOMATICO, 'Fechado automaticamente por falta de resposta');
  assert.equal(eventLabels.CONFIRMACAO_LEMBRETE, 'Lembrete de confirmação enviado');
  assert.equal(eventLabels.REABERTO, 'Solicitante informou que continua com problema');
});
