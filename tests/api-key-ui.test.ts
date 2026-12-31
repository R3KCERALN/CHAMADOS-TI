import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiKeyCard } from '../src/components/api-keys/api-key-card';
import { formatDate } from '../src/lib/labels';

const createdAt = new Date('2026-03-01T12:00:00Z');
const base = {
  name: 'Sistema de agentes',
  prefix: 'cs_Ab12Cd34',
  createdAt,
  lastUsedAt: null as Date | null,
  revokedAt: null as Date | null,
};
const html = (apiKey: typeof base) =>
  renderToStaticMarkup(
    createElement(ApiKeyCard, { apiKey }, createElement('button', null, 'Revogar')),
  );

test('chave ativa e nunca usada mostra prefixo, criação, situação e o controle de revogar', () => {
  const markup = html(base);
  assert.match(markup, /<h2>Sistema de agentes<\/h2>/);
  assert.match(markup, /cs_Ab12Cd34…/);
  assert.ok(markup.includes(`Criada em ${formatDate(createdAt)}`));
  assert.match(markup, /Nunca usada/);
  assert.match(markup, />Ativa</);
  assert.match(markup, /<button>Revogar<\/button>/);
});

test('chave revogada mostra último uso e data da revogação, sem controle de revogar', () => {
  const lastUsedAt = new Date('2026-03-02T15:30:00Z');
  const revokedAt = new Date('2026-03-03T01:10:00Z');
  const markup = html({ ...base, lastUsedAt, revokedAt });
  assert.ok(markup.includes(`Último uso: ${formatDate(lastUsedAt)}`));
  assert.ok(markup.includes(`Revogada em ${formatDate(revokedAt)}`));
  assert.doesNotMatch(markup, /Nunca usada|>Ativa<|<button/);
});
