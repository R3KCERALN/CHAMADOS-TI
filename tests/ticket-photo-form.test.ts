import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoSelectionError, photoUploadError } from '../src/lib/ticket-photo-form';

test('a seleção aceita até três fotos e recusa a quarta', () => {
  assert.equal(photoSelectionError(0), '');
  assert.equal(photoSelectionError(1), '');
  assert.equal(photoSelectionError(3), '');
  assert.ok(photoSelectionError(4));
});

test('a seleção respeita as vagas restantes da resolução', () => {
  assert.equal(photoSelectionError(1, 1), '');
  assert.ok(photoSelectionError(2, 1));
  assert.ok(photoSelectionError(1, 0));
});

test('o erro preserva a mensagem JSON enviada pelo servidor', () => {
  assert.equal(photoUploadError('{"error":"Chamado não encontrado."}'), 'Chamado não encontrado.');
  assert.equal(photoUploadError('{"message":"Envio recusado."}'), 'Envio recusado.');
});

test('o erro preserva texto e oferece fallback para uma resposta vazia ou sem mensagem', () => {
  assert.equal(
    photoUploadError('O envio passa do tamanho permitido.'),
    'O envio passa do tamanho permitido.',
  );
  for (const body of ['', '  ', '{}', '{"error":null}', 'null']) {
    assert.equal(photoUploadError(body), 'Não foi possível enviar as fotos. Tente novamente.');
  }
});
