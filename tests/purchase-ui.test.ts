import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePurchaseListQuery,
  parsePurchaseTicketNumber,
  purchaseUnits,
} from '../src/lib/purchase-ui';

const companies = [
  {
    id: 'a',
    displayName: 'Filial A',
    units: [
      { id: 'a1', name: 'Balcão' },
      { id: 'a2', name: 'Desativada', active: false },
    ],
  },
  { id: 'b', displayName: 'Filial B', units: [{ id: 'b1', name: 'Padaria', active: true }] },
  { id: 'c', displayName: 'Filial C', active: false, units: [{ id: 'c1', name: 'Depósito' }] },
];

test('unidades pertencem só à filial selecionada e excluem unidades inativas', () => {
  assert.deepEqual(purchaseUnits(companies, 'a'), [{ id: 'a1', name: 'Balcão' }]);
  assert.deepEqual(purchaseUnits(companies, 'b'), [{ id: 'b1', name: 'Padaria', active: true }]);
  assert.equal(companies[0].units.length, 2);
});

test('sem filial, filial inexistente ou inativa não fornece unidades', () => {
  for (const id of ['', 'inexistente', 'c']) assert.deepEqual(purchaseUnits(companies, id), []);
});

test('número de chamado aceita número simples ou CS, zeros iniciais e espaços externos', () => {
  for (const [text, number] of [
    ['123', 123],
    ['CS-0007', 7],
    [' cs-0042 ', 42],
    ['2147483647', 2147483647],
  ] as const)
    assert.equal(parsePurchaseTicketNumber(text), number);
});

test('número de chamado recusa vazio, formato inválido, zero e estouro do inteiro do banco', () => {
  for (const text of [
    '',
    ' ',
    'CS-',
    '0',
    'CS-0000',
    '-1',
    '1.5',
    '1e3',
    '12abc',
    'CS- 1',
    '2147483648',
    '99999999999999999999',
  ])
    assert.equal(parsePurchaseTicketNumber(text), null);
});

test('consulta da lista preserva status, filial e página válidos', () => {
  for (const status of ['SOLICITADO', 'APROVADO', 'NEGADO'] as const)
    assert.deepEqual(parsePurchaseListQuery({ status, companyId: ' filial-a ', pagina: '3' }), {
      status,
      companyId: 'filial-a',
      page: 3,
    });
});

test('consulta ignora filtros desconhecidos, repetidos ou fora dos limites', () => {
  for (const query of [
    {},
    { status: 'OUTRO', companyId: '', pagina: 'abc' },
    { status: ['SOLICITADO', 'NEGADO'], companyId: ['a', 'b'], pagina: ['2', '3'] },
    { companyId: 'a'.repeat(101), pagina: '-1' },
  ])
    assert.deepEqual(parsePurchaseListQuery(query), {
      status: undefined,
      companyId: undefined,
      page: 1,
    });
});

test('paginação tem mínimo 1, máximo 100000 e rejeita fração ou infinito', () => {
  for (const [pagina, page] of [
    ['0', 1],
    ['100001', 100000],
    ['Infinity', 1],
    ['2.5', 1],
    ['0002', 2],
  ] as const)
    assert.equal(parsePurchaseListQuery({ pagina }).page, page);
});
