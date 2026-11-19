import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VehicleField } from '../src/components/vehicle-field';
import { vehicleChangeLabel } from '../src/lib/labels';

const html = (vehicles: { id: string; code: string; label: string }[]) =>
  renderToStaticMarkup(createElement(VehicleField, { vehicles }));

test('sem veículos cadastrados o campo explica o motivo e continua exigindo o veículo', () => {
  const markup = html([]);
  assert.match(markup, /Nenhum veículo cadastrado\. Avise o administrador/);
  assert.doesNotMatch(markup, /<datalist/);
  // O controle obrigatório e vazio faz o navegador bloquear o envio; o servidor também recusa.
  const input = markup.match(/<input[^>]*name="vehicleLabel"[^>]*>/)?.[0] ?? '';
  assert.match(input, /required=""/);
  const inputId = input.match(/id="([^"]+)"/)?.[1];
  assert.ok(inputId);
  assert.match(markup, new RegExp(`<label for="${inputId}">Veículo</label>`));
  assert.match(markup, /<input type="hidden" name="vehicleId" value=""/);
});

test('com veículos o campo mantém a busca pela lista', () => {
  const markup = html([{ id: 'v1', code: 'ABC1D23', label: 'ABC1D23 · Caminhão' }]);
  assert.match(markup, /<datalist/);
  assert.doesNotMatch(markup, /Nenhum veículo cadastrado/);
});

test('linha do tempo: primeiro veículo é "informado" e a troca mostra os dois códigos', () => {
  const codes = new Map([
    ['a', 'ABC1D23'],
    ['b', 'EMP03'],
  ]);
  assert.equal(
    vehicleChangeLabel({ previousVehicleId: null, nextVehicleId: 'b' }, codes),
    'Veículo informado: EMP03',
  );
  assert.equal(vehicleChangeLabel({ nextVehicleId: 'b' }, codes), 'Veículo informado: EMP03');
  assert.equal(
    vehicleChangeLabel({ previousVehicleId: 'a', nextVehicleId: 'b' }, codes),
    'Veículo alterado de ABC1D23 para EMP03',
  );
  assert.equal(
    vehicleChangeLabel({ previousVehicleId: 'x', nextVehicleId: 'b' }, codes),
    'Veículo alterado de outro veículo para EMP03',
  );
  assert.equal(vehicleChangeLabel(null, codes), 'Veículo alterado');
});
