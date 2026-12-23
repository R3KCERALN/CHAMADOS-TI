import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canOpenWorkOrder,
  workOrderMenuVisible,
  workOrderSectionAllowed,
  workOrderActions,
  orderedWorkOrderQueue,
  shiftWorkOrderPriority,
  parseWorkOrdersQuery,
  workOrderEventSummary,
  parseWorkOrderOpeningPermission,
} from '../src/lib/work-orders-ui';

const order = {
  status: 'ABERTA' as const,
  openedById: 'opener',
  assigneeId: 'tech',
  assessment: null,
};

test('marcação permite abrir independentemente do papel, mas GESTOR nunca abre', () => {
  for (const role of ['FUNCIONARIO', 'TI', 'ADMIN'] as const) {
    assert.equal(canOpenWorkOrder({ role, podeAbrirOS: true }), true);
    assert.equal(canOpenWorkOrder({ role, podeAbrirOS: false }), false);
  }
  assert.equal(canOpenWorkOrder({ role: 'GESTOR', podeAbrirOS: true }), false);
});

test('menu OS aparece para ADMIN, marcação ou técnico da Manutenção ativa', () => {
  assert.equal(workOrderMenuVisible({ role: 'ADMIN' }), true);
  assert.equal(workOrderMenuVisible({ role: 'FUNCIONARIO', podeAbrirOS: true }), true);
  assert.equal(workOrderMenuVisible({ role: 'TI', teamKey: 'MANUTENCAO', teamActive: true }), true);
  for (const viewer of [
    { role: 'FUNCIONARIO' as const },
    { role: 'TI' as const, teamKey: 'TI', teamActive: true },
    { role: 'TI' as const, teamKey: 'MANUTENCAO', teamActive: false },
    { role: 'GESTOR' as const, podeAbrirOS: true },
  ])
    assert.equal(workOrderMenuVisible(viewer), false);
});

test('autor histórico conserva acesso após revogação, sem ganhar menu ou nova abertura', () => {
  const viewer = { role: 'FUNCIONARIO' as const, podeAbrirOS: false };
  assert.equal(workOrderSectionAllowed(viewer, true), true);
  assert.equal(workOrderSectionAllowed(viewer, false), false);
  assert.equal(workOrderMenuVisible(viewer), false);
  assert.equal(canOpenWorkOrder(viewer), false);
  assert.equal(workOrderSectionAllowed({ role: 'GESTOR', podeAbrirOS: true }, true), false);
});

test('responsável recebe ações da etapa e prioridade apenas enquanto a OS está aberta', () => {
  const viewer = { id: 'tech', role: 'TI' as const };
  assert.deepEqual(workOrderActions(viewer, order), ['startAssessment', 'priority']);
  assert.deepEqual(workOrderActions(viewer, { ...order, status: 'EM_AVALIACAO' }), [
    'registerAssessment',
    'priority',
  ]);
  assert.deepEqual(
    workOrderActions(viewer, {
      ...order,
      status: 'EM_AVALIACAO',
      assessment: 'Avaliação técnica válida.',
    }),
    ['registerAssessment', 'moveToMaintenance', 'priority'],
  );
  assert.deepEqual(workOrderActions(viewer, { ...order, status: 'EM_MANUTENCAO' }), [
    'moveToVisit',
    'conclude',
    'priority',
  ]);
  assert.deepEqual(workOrderActions(viewer, { ...order, status: 'EM_VISITA_TECNICA' }), [
    'backToMaintenance',
    'conclude',
    'priority',
  ]);
  assert.deepEqual(workOrderActions(viewer, { ...order, status: 'CONCLUIDA' }), []);
});

test('ADMIN gerencia etapas e reatribui, mas não organiza fila de outro técnico', () => {
  assert.deepEqual(workOrderActions({ id: 'admin', role: 'ADMIN' }, order), [
    'startAssessment',
    'reassign',
  ]);
  assert.deepEqual(
    workOrderActions({ id: 'admin', role: 'ADMIN' }, { ...order, status: 'CONCLUIDA' }),
    ['reassign'],
  );
});

test('autor só reatribui e colega da Manutenção não ganha ações pelo acesso coletivo', () => {
  assert.deepEqual(workOrderActions({ id: 'opener', role: 'FUNCIONARIO' }, order), ['reassign']);
  assert.deepEqual(workOrderActions({ id: 'peer', role: 'TI' }, order), []);
  assert.deepEqual(workOrderActions({ id: 'opener', role: 'GESTOR' }, order), []);
});

test('avaliação vazia ou fora de 10 a 1000 caracteres não libera manutenção', () => {
  for (const assessment of ['', ' curto ', 'a'.repeat(1001)])
    assert.ok(
      !workOrderActions(
        { id: 'tech', role: 'TI' },
        { ...order, status: 'EM_AVALIACAO', assessment },
      ).includes('moveToMaintenance'),
    );
});

const rows = [
  { id: 'b', priorityPosition: 2 },
  { id: 'c', priorityPosition: 3 },
  { id: 'a', priorityPosition: 1 },
];
test('prioridade é ordenada sem mutar a entrada e tem desempate estável por id', () => {
  assert.deepEqual(
    orderedWorkOrderQueue(rows).map((row) => row.id),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['b', 'c', 'a'],
  );
  assert.deepEqual(
    orderedWorkOrderQueue([
      { id: 'b', priorityPosition: 1 },
      { id: 'a', priorityPosition: 1 },
    ]).map((row) => row.id),
    ['a', 'b'],
  );
});

test('subir e descer movem só uma posição e preservam a fila completa', () => {
  assert.deepEqual(shiftWorkOrderPriority(rows, 'b', 'up'), ['b', 'a', 'c']);
  assert.deepEqual(shiftWorkOrderPriority(rows, 'b', 'down'), ['a', 'c', 'b']);
  assert.deepEqual(
    rows.map((row) => row.id),
    ['b', 'c', 'a'],
  );
});

test('extremos, fila vazia e OS inexistente não produzem reordenação', () => {
  assert.equal(shiftWorkOrderPriority(rows, 'a', 'up'), null);
  assert.equal(shiftWorkOrderPriority(rows, 'c', 'down'), null);
  assert.equal(shiftWorkOrderPriority(rows, 'inexistente', 'up'), null);
  assert.equal(shiftWorkOrderPriority([], 'a', 'down'), null);
});

test('consulta preserva filtros válidos e normaliza páginas de lista e eventos', () => {
  assert.deepEqual(
    parseWorkOrdersQuery({
      status: 'EM_MANUTENCAO',
      assigneeId: ' tecnico ',
      pagina: '2',
      eventos: '3',
    }),
    {
      status: 'EM_MANUTENCAO',
      assigneeId: 'tecnico',
      page: 2,
      eventsPage: 3,
    },
  );
  assert.equal(parseWorkOrdersQuery({ pagina: '100001' }).page, 100000);
});

test('consulta não aceita parâmetros repetidos, status inválido, fração ou id longo', () => {
  for (const params of [
    {},
    { status: 'toString', pagina: '2.5' },
    { status: ['ABERTA', 'CONCLUIDA'], assigneeId: ['a', 'b'], eventos: '-1' },
    { assigneeId: 'x'.repeat(101), pagina: '-1' },
  ])
    assert.deepEqual(parseWorkOrdersQuery(params), {
      status: undefined,
      assigneeId: undefined,
      page: 1,
      eventsPage: 1,
    });
});

test('resumo do evento usa só rótulos e etapas, sem copiar nota ou dados do cliente', () => {
  const event = {
    type: 'ETAPA_ALTERADA' as const,
    fromStatus: 'ABERTA' as const,
    toStatus: 'EM_AVALIACAO' as const,
    note: 'Cliente privado, telefone 91999999999',
  };
  assert.equal(workOrderEventSummary(event), 'Etapa alterada: Aberta → Em avaliação');
  assert.equal(
    workOrderEventSummary({
      ...event,
      type: 'AVALIACAO_REGISTRADA',
      fromStatus: null,
      toStatus: null,
    }),
    'Avaliação registrada',
  );
});

test('checkbox de abertura aceita apenas on ou ausência; valores forjados são recusados', () => {
  assert.equal(parseWorkOrderOpeningPermission('on'), true);
  assert.equal(parseWorkOrderOpeningPermission(null), false);
  for (const value of ['true', 'false', '', true, 1, undefined, {}])
    assert.equal(parseWorkOrderOpeningPermission(value), undefined);
});
