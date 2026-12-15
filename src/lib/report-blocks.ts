import { z } from 'zod';
import { AppError } from './errors';
import { resolvePeriod, type SearchParams } from './period';

export const reportBlockKeys = ['resumo', 'tempos', 'esperas', 'chamados', 'pendencias'] as const;
export type ReportBlockKey = (typeof reportBlockKeys)[number];

export const reportSubOptionKeys = [
  'descricao',
  'solucao',
  'complexidade',
  'datas',
  'explicacao',
  'listaPendentes',
] as const;
export type ReportSubOptionKey = (typeof reportSubOptionKeys)[number];

// Em quais blocos cada subopção tem efeito. Descrição vale também para esperas e pendências.
const optionBlocks: Record<ReportSubOptionKey, ReportBlockKey[]> = {
  descricao: ['chamados', 'esperas', 'pendencias'],
  solucao: ['chamados'],
  complexidade: ['chamados'],
  datas: ['chamados'],
  explicacao: ['esperas'],
  listaPendentes: ['pendencias'],
};

type CatalogOption = { key: ReportSubOptionKey; label: string };
type CatalogBlock = { key: ReportBlockKey; label: string; hint: string; options?: CatalogOption[] };

// Grupos da página de emissão, na ordem em que aparecem.
export const reportCatalog: { key: string; label: string; blocks: CatalogBlock[] }[] = [
  {
    key: 'resumo',
    label: 'Resumo',
    blocks: [
      {
        key: 'resumo',
        label: 'Indicadores e cartões por técnico',
        hint: 'Resolvidos, tempo médio, chamados com espera e complexidade.',
      },
    ],
  },
  {
    key: 'tempos',
    label: 'Tempos',
    blocks: [
      {
        key: 'tempos',
        label: 'Tempo para assumir e tempo de resolução',
        hint: 'Média e mediana por técnico.',
      },
    ],
  },
  {
    key: 'esperas',
    label: 'Esperas',
    blocks: [
      {
        key: 'esperas',
        label: 'Esperas por motivo',
        hint: 'Total por motivo e cada espera dos chamados resolvidos.',
        options: [{ key: 'explicacao', label: 'Explicação registrada' }],
      },
    ],
  },
  {
    key: 'chamados',
    label: 'Chamados resolvidos',
    blocks: [
      {
        key: 'chamados',
        label: 'Lista por área e técnico',
        hint: 'A opção Descrição também aparece nas esperas e nas pendências.',
        options: [
          { key: 'descricao', label: 'Descrição' },
          { key: 'solucao', label: 'Nota de resolução' },
          { key: 'complexidade', label: 'Complexidade' },
          { key: 'datas', label: 'Datas' },
        ],
      },
    ],
  },
  {
    key: 'pendencias',
    label: 'Pendências atuais',
    blocks: [
      {
        key: 'pendencias',
        label: 'Pendentes por técnico',
        hint: 'Sem corte de período: o que está aberto agora.',
        options: [{ key: 'listaPendentes', label: 'Lista de pendentes' }],
      },
    ],
  },
];

export type ReportRequest = {
  period: ReturnType<typeof resolvePeriod>;
  teamId: string | null;
  blocks: ReportBlockKey[];
  options: ReportSubOptionKey[];
};

const values = (value: SearchParams[string]): string[] =>
  value === undefined ? [] : (Array.isArray(value) ? value : [value]).filter((v) => v !== '');

export function parseReportRequest(input: SearchParams, now = new Date()): ReportRequest {
  const period = resolvePeriod(input, now);

  const team = z
    .string()
    .max(100)
    .safeParse(typeof input.equipe === 'string' ? input.equipe.trim() : '');
  if (!team.success) throw new AppError('Equipe inválida.');

  const requested = values(input.bloco);
  if (requested.some((v) => !(reportBlockKeys as readonly string[]).includes(v)))
    throw new AppError('Bloco inválido.');
  const blocks = reportBlockKeys.filter((key) => requested.includes(key));
  if (!blocks.length) throw new AppError('Marque pelo menos um bloco.');

  const chosen = values(input.opcao);
  if (
    chosen.some(
      (v) =>
        !(reportSubOptionKeys as readonly string[]).includes(v) ||
        !optionBlocks[v as ReportSubOptionKey].some((block) => blocks.includes(block)),
    )
  )
    throw new AppError('Opção inválida.');
  const options = reportSubOptionKeys.filter((key) => chosen.includes(key));

  return { period, teamId: team.data || null, blocks, options };
}
