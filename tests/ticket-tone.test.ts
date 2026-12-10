import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Impact, TicketConfirmation, TicketStatus } from '../src/generated/prisma/client';
import { urgencyOf, statusTone } from '../src/lib/ticket-tone';

const urgencies: {
  impact: Impact;
  label: string | null;
  srLabel: string;
  tintedWhenOpen: boolean;
}[] = [
  { impact: 'BLOQUEADO', label: 'Bloqueado', srLabel: 'Urgência bloqueada', tintedWhenOpen: true },
  { impact: 'PARCIAL', label: 'Parcial', srLabel: 'Urgência parcial', tintedWhenOpen: true },
  { impact: 'BAIXO', label: null, srLabel: 'Urgência baixa', tintedWhenOpen: false },
];
const openStatuses: TicketStatus[] = ['NOVO', 'EM_ATENDIMENTO', 'AGUARDANDO'];

for (const { impact, label, srLabel, tintedWhenOpen } of urgencies) {
  for (const status of openStatuses) {
    test(`urgencyOf keeps the ${impact} label and open-ticket tint for ${status}`, () => {
      assert.deepEqual(urgencyOf(impact, status), {
        level: impact,
        tinted: tintedWhenOpen,
        label,
        srLabel,
      });
    });
  }
  test(`urgencyOf never tints a resolved ${impact} ticket and preserves its labels`, () => {
    assert.deepEqual(urgencyOf(impact, 'RESOLVIDO'), {
      level: impact,
      tinted: false,
      label,
      srLabel,
    });
  });
}

const confirmations: (TicketConfirmation | null | undefined)[] = [
  undefined,
  null,
  'PENDENTE',
  'CONFIRMADA',
  'AUTOMATICA',
];
for (const status of openStatuses) {
  for (const confirmation of confirmations) {
    test(`statusTone keeps ${status} with confirmation ${confirmation}`, () => {
      assert.equal(statusTone(status, confirmation), status);
    });
  }
}
for (const [confirmation, tone] of [
  [undefined, 'RESOLVIDO'],
  [null, 'RESOLVIDO'],
  ['PENDENTE', 'CONFIRMACAO'],
  ['CONFIRMADA', 'RESOLVIDO'],
  ['AUTOMATICA', 'RESOLVIDO'],
] as const) {
  test(`statusTone gives a resolved ticket ${tone} with confirmation ${confirmation}`, () => {
    assert.equal(statusTone('RESOLVIDO', confirmation), tone);
  });
}
