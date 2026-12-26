import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHistoryQuery } from '../src/components/history/query';

const values = (query: string) => Object.fromEntries(new URLSearchParams(query));

test('trocar para histórico preserva filtros e busca, descartando páginas e avisos antigos', () => {
  assert.deepEqual(
    values(
      buildHistoryQuery(
        {
          filtro: 'meus',
          companyId: 'filial-1',
          q: 'impressão & rede',
          pagina: '3',
          page: '2',
          movida: '1',
          aviso: 'filtro-invalido',
        },
        { aba: 'historico' },
      ),
    ),
    {
      aba: 'historico',
      filtro: 'meus',
      companyId: 'filial-1',
      q: 'impressão & rede',
    },
  );
});

test('voltar para em aberto usa a aba padrão e preserva filtros de ambas as visualizações', () => {
  assert.deepEqual(
    values(
      buildHistoryQuery(
        {
          aba: 'historico',
          filtro: 'aguardando',
          periodo: '30dias',
          technician: 'tecnico-1',
          page: '8',
        },
        { aba: 'abertos' },
      ),
    ),
    {
      filtro: 'aguardando',
      periodo: '30dias',
      technician: 'tecnico-1',
    },
  );
});

test('trocar para preset limpa datas personalizadas sem perder técnico nem outros filtros', () => {
  assert.deepEqual(
    values(
      buildHistoryQuery(
        {
          aba: 'historico',
          periodo: 'personalizado',
          inicio: '2026-12-01',
          fim: '2026-12-26',
          technician: 'tecnico-1',
          teamId: 'equipe-1',
          page: '2',
        },
        { periodo: 'hoje' },
      ),
    ),
    {
      aba: 'historico',
      periodo: 'hoje',
      technician: 'tecnico-1',
      teamId: 'equipe-1',
    },
  );
});

test('aplicar intervalo personalizado substitui datas e permite limpar o técnico', () => {
  assert.deepEqual(
    values(
      buildHistoryQuery(
        {
          aba: 'historico',
          periodo: 'hoje',
          technician: 'tecnico-1',
          q: 'rede',
        },
        { periodo: 'personalizado', inicio: '2026-12-01', fim: '2026-12-26', technician: '' },
      ),
    ),
    {
      aba: 'historico',
      periodo: 'personalizado',
      inicio: '2026-12-01',
      fim: '2026-12-26',
      q: 'rede',
    },
  );
});

test('montar campos preservados do formulário não altera os parâmetros originais', () => {
  const params = {
    aba: 'historico',
    periodo: 'hoje',
    technician: 'tecnico-1',
    filtro: 'novos',
    page: '4',
  };
  assert.deepEqual(
    values(
      buildHistoryQuery(params, {
        periodo: '',
        inicio: '',
        fim: '',
        technician: '',
      }),
    ),
    { aba: 'historico', filtro: 'novos' },
  );
  assert.deepEqual(params, {
    aba: 'historico',
    periodo: 'hoje',
    technician: 'tecnico-1',
    filtro: 'novos',
    page: '4',
  });
});

test('consulta genérica preserva parâmetros de outro recurso e não interpreta valores repetidos', () => {
  assert.deepEqual(
    values(
      buildHistoryQuery(
        {
          status: 'CONCLUIDA',
          assigneeId: 'tecnico-os',
          page: '3',
          q: ['um', 'dois'],
        },
        { aba: 'historico' },
      ),
    ),
    {
      aba: 'historico',
      status: 'CONCLUIDA',
      assigneeId: 'tecnico-os',
    },
  );
});
