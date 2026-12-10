import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRequesterRole } from '../src/lib/requester';

for (const role of ['FUNCIONARIO', 'GESTOR', 'TI', 'ADMIN'] as const) {
  test(`isRequesterRole classifies ${role}`, () => {
    assert.equal(isRequesterRole(role), role === 'FUNCIONARIO' || role === 'GESTOR');
  });
}
