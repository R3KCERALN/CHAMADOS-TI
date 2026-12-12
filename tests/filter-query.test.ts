import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFilterQuery, countActiveFilters, isValidDateRange } from '../src/lib/filter-query';

test('buildFilterQuery omits empty and whitespace-only values', () => {
  assert.equal(
    buildFilterQuery([
      ['companyId', ''],
      ['unitId', '  '],
    ]),
    '',
  );
});

test('buildFilterQuery keeps trimmed values', () => {
  assert.equal(buildFilterQuery([['q', '  manutenção  ']]), 'q=manuten%C3%A7%C3%A3o');
});

test('buildFilterQuery drops pagina by default when changing a filter', () => {
  assert.equal(
    buildFilterQuery([
      ['pagina', '2'],
      ['impact', 'ALTO'],
    ]),
    'impact=ALTO',
  );
});

test('buildFilterQuery custom drop replaces the default', () => {
  assert.equal(
    buildFilterQuery(
      [
        ['pagina', '2'],
        ['q', 'x'],
        ['companyId', 'c1'],
      ],
      { drop: ['q'] },
    ),
    'companyId=c1&pagina=2',
  );
});

test('buildFilterQuery accepts an empty drop list', () => {
  assert.equal(buildFilterQuery([['pagina', '2']], { drop: [] }), 'pagina=2');
});

test('buildFilterQuery preserves filtro, carteira and q', () => {
  assert.equal(
    buildFilterQuery([
      ['filtro', 'abertos'],
      ['carteira', 'minha'],
      ['q', 'x'],
    ]),
    'carteira=minha&filtro=abertos&q=x',
  );
});

test('buildFilterQuery sorts keys in stable code-unit order', () => {
  assert.equal(
    buildFilterQuery([
      ['z', '1'],
      ['á', '2'],
      ['a', '3'],
      ['Z', '4'],
    ]),
    'Z=4&a=3&z=1&%C3%A1=2',
  );
  assert.equal(
    buildFilterQuery([
      ['Z', '4'],
      ['a', '3'],
      ['á', '2'],
      ['z', '1'],
    ]),
    'Z=4&a=3&z=1&%C3%A1=2',
  );
});

test('buildFilterQuery uses the last repeated value', () => {
  assert.equal(
    buildFilterQuery([
      ['q', 'old'],
      ['q', '  new  '],
    ]),
    'q=new',
  );
});

test('buildFilterQuery omits a repeated key when its last value is empty', () => {
  assert.equal(
    buildFilterQuery([
      ['q', 'old'],
      ['q', '  '],
    ]),
    '',
  );
});

test('buildFilterQuery returns an empty query for no filters', () => {
  assert.equal(buildFilterQuery([]), '');
});

test('buildFilterQuery clears Unidade when Filial changes', () => {
  assert.equal(
    buildFilterQuery([
      ['companyId', 'c1'],
      ['unitId', ''],
    ]),
    'companyId=c1',
  );
});

test('buildFilterQuery encodes spaces and reserved characters without a leading question mark', () => {
  assert.equal(buildFilterQuery([['q', 'a b&c=+?']]), 'q=a+b%26c%3D%2B%3F');
});

test('buildFilterQuery accepts URLSearchParams as an iterable', () => {
  assert.equal(buildFilterQuery(new URLSearchParams('q=first&pagina=2&q=last')), 'q=last');
});

test('countActiveFilters ignores q and empty unitId', () => {
  assert.equal(countActiveFilters({ companyId: 'c1', q: 'x', unitId: '' }, ['q']), 1);
});

test('countActiveFilters ignores undefined and whitespace-only values', () => {
  assert.equal(countActiveFilters({ companyId: undefined, unitId: '  ', q: '' }, []), 0);
});

test('countActiveFilters counts trimmed nonempty values including zero', () => {
  assert.equal(countActiveFilters({ companyId: ' c1 ', q: '0' }, []), 2);
});

test('countActiveFilters counts no ignored keys even when populated', () => {
  assert.equal(countActiveFilters({ companyId: 'c1', q: 'x' }, ['companyId', 'q']), 0);
});

test('countActiveFilters returns zero for no filters', () => {
  assert.equal(countActiveFilters({}, []), 0);
});

const dateCases: { name: string; from: string; to: string; valid: boolean }[] = [
  { name: 'ordered dates', from: '2026-12-01', to: '2026-12-09', valid: true },
  { name: 'equal dates', from: '2026-12-09', to: '2026-12-09', valid: true },
  { name: 'reversed dates', from: '2026-12-09', to: '2026-12-01', valid: false },
  { name: 'missing start', from: '', to: '2026-12-09', valid: false },
  { name: 'missing end', from: '2026-12-01', to: '', valid: false },
  { name: 'both dates missing', from: '', to: '', valid: false },
  { name: 'February 30', from: '2026-02-30', to: '2026-12-09', valid: false },
  { name: 'invalid end date', from: '2026-02-01', to: '2026-02-30', valid: false },
  { name: 'month 13', from: '2026-13-01', to: '2027-01-01', valid: false },
  { name: 'month zero', from: '2026-00-01', to: '2026-12-09', valid: false },
  { name: 'day zero', from: '2026-12-00', to: '2026-12-09', valid: false },
  { name: 'April 31', from: '2026-04-31', to: '2026-12-09', valid: false },
  { name: 'leap day', from: '2028-02-29', to: '2028-02-29', valid: true },
  { name: 'non-leap day', from: '2027-02-29', to: '2027-03-01', valid: false },
  { name: 'non-leap century', from: '2100-02-29', to: '2100-03-01', valid: false },
  { name: 'leap century', from: '2000-02-29', to: '2000-03-01', valid: true },
  { name: 'Brazilian format', from: '01/12/2026', to: '2026-12-09', valid: false },
  { name: 'unpadded month', from: '2026-2-01', to: '2026-12-09', valid: false },
  { name: 'unpadded day', from: '2026-12-1', to: '2026-12-09', valid: false },
  { name: 'surrounding spaces', from: ' 2026-12-01 ', to: '2026-12-09', valid: false },
  { name: 'timestamp', from: '2026-12-01T00:00:00Z', to: '2026-12-09', valid: false },
  { name: 'trailing newline', from: '2026-12-01\n', to: '2026-12-09', valid: false },
  { name: 'year boundary', from: '2026-12-31', to: '2027-01-01', valid: true },
];

for (const { name, from, to, valid } of dateCases) {
  test(`isValidDateRange handles ${name}`, () => {
    assert.equal(isValidDateRange(from, to), valid);
  });
}

const managementDateLimits = { maxSpanDays: 366 * 5, minYear: 1900 };
const dayMs = 86400000;
const boundaryStart = '2020-01-01';
const boundaryEnd = new Date(
  Date.parse(boundaryStart) + managementDateLimits.maxSpanDays * dayMs - dayMs,
)
  .toISOString()
  .slice(0, 10);

for (const { name, from, to, valid } of [
  { name: 'inclusive server boundary', from: boundaryStart, to: boundaryEnd, valid: true },
  {
    name: 'one day beyond server boundary',
    from: boundaryStart,
    to: new Date(Date.parse(boundaryEnd) + dayMs).toISOString().slice(0, 10),
    valid: false,
  },
  { name: 'six years', from: '2020-01-01', to: '2026-01-01', valid: false },
  { name: 'intermediate year 0002', from: '0002-12-01', to: '0002-12-31', valid: false },
  { name: 'year below minimum', from: '1899-12-31', to: '1900-01-01', valid: false },
  { name: 'minimum year', from: '1900-01-01', to: '1900-01-31', valid: true },
  { name: 'valid pair', from: '2026-12-01', to: '2026-12-09', valid: true },
  { name: 'inverted pair', from: '2026-12-09', to: '2026-12-01', valid: false },
  { name: 'missing start', from: '', to: '2026-12-09', valid: false },
  { name: 'missing end', from: '2026-12-01', to: '', valid: false },
]) {
  test(`isValidDateRange with management limits handles ${name}`, () => {
    assert.equal(isValidDateRange(from, to, managementDateLimits), valid);
  });
}

test('isValidDateRange remains unrestricted without options', () => {
  assert.equal(isValidDateRange('0002-12-01', '0002-12-31'), true);
  assert.equal(isValidDateRange('2020-01-01', '2026-01-01'), true);
});
