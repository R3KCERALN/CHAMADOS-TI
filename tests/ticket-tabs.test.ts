import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Role } from '../src/generated/prisma/client';
import {
  parseTicketTab,
  ticketTabs,
  tabHref,
  ticketTabLabels,
  type TicketTab,
} from '../src/lib/ticket-tabs';

const roleCases: { role: Role; tabs: TicketTab[]; details: TicketTab }[] = [
  { role: 'FUNCIONARIO', tabs: ['atendimento', 'historico'], details: 'atendimento' },
  { role: 'TI', tabs: ['atendimento', 'historico', 'detalhes'], details: 'detalhes' },
  { role: 'ADMIN', tabs: ['atendimento', 'historico', 'detalhes'], details: 'detalhes' },
  { role: 'GESTOR', tabs: ['atendimento', 'historico', 'detalhes'], details: 'detalhes' },
];

for (const { role, tabs, details } of roleCases) {
  test(`parseTicketTab accepts atendimento for ${role}`, () => {
    assert.equal(parseTicketTab('atendimento', role), 'atendimento');
  });

  test(`parseTicketTab accepts historico for ${role}`, () => {
    assert.equal(parseTicketTab('historico', role), 'historico');
  });

  test(`parseTicketTab resolves detalhes to ${details} for ${role}`, () => {
    assert.equal(parseTicketTab('detalhes', role), details);
  });

  test(`ticketTabs lists the allowed tabs in order for ${role}`, () => {
    assert.deepEqual(ticketTabs(role), tabs);
  });
}

const invalidValues: { name: string; value: string | string[] | undefined }[] = [
  { name: 'uppercase text', value: 'Historico' },
  { name: 'an empty string', value: '' },
  { name: 'unknown text', value: 'xyz' },
  { name: 'repeated query values', value: ['historico', 'detalhes'] },
  { name: 'a missing value', value: undefined },
  { name: 'a single-element array', value: ['historico'] },
  { name: 'an empty array', value: [] },
];

for (const { name, value } of invalidValues) {
  test(`parseTicketTab defaults to atendimento for ${name}`, () => {
    assert.equal(parseTicketTab(value, 'TI'), 'atendimento');
  });
}

for (const [tab, href] of [
  ['atendimento', '/chamados/abc?aba=atendimento'],
  ['historico', '/chamados/abc?aba=historico'],
  ['detalhes', '/chamados/abc?aba=detalhes'],
] as const) {
  test(`tabHref builds the ${tab} URL with only the aba parameter`, () => {
    assert.equal(tabHref('abc', tab), href);
  });
}

test('ticketTabLabels contains exactly the three Portuguese labels', () => {
  assert.deepEqual(ticketTabLabels, {
    atendimento: 'Atendimento',
    historico: 'Histórico',
    detalhes: 'Detalhes',
  });
});
