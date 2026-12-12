import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionBarKind } from '../src/lib/ticket-action';
import type { TicketStatus } from '../src/generated/prisma/client';

// Columns: neither permission, editable only, canClaim only, both permissions.
const matrix: [TicketStatus, (string | null)[]][] = [
  ['NOVO', [null, null, 'claim', 'claim']],
  ['AGUARDANDO', [null, 'resume', null, 'resume']],
  ['EM_ATENDIMENTO', [null, 'resolve', null, 'resolve']],
  ['RESOLVIDO', [null, null, null, null]],
];
for (const [status, expected] of matrix) {
  for (const [index, [canClaim, editable]] of [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ].entries()) {
    test(`actionBarKind: ${status}, canClaim=${canClaim}, editable=${editable}`, () => {
      assert.equal(actionBarKind({ status, canClaim, editable }), expected[index]);
    });
  }
}
