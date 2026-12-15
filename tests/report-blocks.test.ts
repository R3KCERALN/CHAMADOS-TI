import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../src/lib/errors';
import { parseReportRequest } from '../src/lib/report-blocks';

const now = new Date('2026-09-18T15:00:00Z');

const rejects = (input: Record<string, string | string[]>) =>
  assert.throws(
    () => parseReportRequest(input, now),
    (error) => error instanceof AppError && error.status === 400,
  );

test('lê blocos e opções marcados, com período padrão de 30 dias e sem equipe', () => {
  const request = parseReportRequest({ bloco: ['resumo', 'chamados'], opcao: ['descricao'] }, now);

  assert.deepEqual(request.blocks, ['resumo', 'chamados']);
  assert.deepEqual(request.options, ['descricao']);
  assert.equal(request.period.key, '30dias');
  assert.equal(request.teamId, null);
});

test('aceita um único bloco enviado como texto, não como lista', () => {
  const request = parseReportRequest({ bloco: 'pendencias' }, now);

  assert.deepEqual(request.blocks, ['pendencias']);
});

test('bloco fora da lista fixa é recusado', () => {
  rejects({ bloco: ['xpto'] });
});

test('sem nenhum bloco marcado é recusado', () => {
  rejects({ periodo: '7dias' });
});

test('opção sem nenhum bloco que a use marcado é recusada', () => {
  rejects({ bloco: ['resumo'], opcao: ['solucao'] });
});

test('descrição vale para esperas e pendências mesmo sem o bloco de chamados', () => {
  const request = parseReportRequest({ bloco: ['esperas'], opcao: ['descricao'] }, now);

  assert.deepEqual(request.options, ['descricao']);
});

test('período personalizado com início depois do fim é recusado', () => {
  rejects({ bloco: ['resumo'], periodo: 'personalizado', inicio: '2026-09-30', fim: '2026-09-01' });
});

test('período personalizado com data inexistente é recusado', () => {
  rejects({ bloco: ['resumo'], periodo: 'personalizado', inicio: '2026-02-30', fim: '2026-03-01' });
});

test('período personalizado com mais de cinco anos é recusado', () => {
  rejects({ bloco: ['resumo'], periodo: 'personalizado', inicio: '2020-01-01', fim: '2026-01-01' });
});

test('equipe vazia vira nenhuma equipe e equipe com mais de 100 caracteres é recusada', () => {
  assert.equal(parseReportRequest({ bloco: ['resumo'], equipe: '' }, now).teamId, null);
  rejects({ bloco: ['resumo'], equipe: 'x'.repeat(101) });
});
