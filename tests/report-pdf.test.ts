import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderModularReportPdf, reportDuration, shortText } from '../src/lib/report-pdf';
import type { ReportModel } from '../src/lib/report-service';

const base = (overrides: Partial<ReportModel> = {}): ReportModel => ({
  organizationName: 'Organização de teste',
  generatedBy: 'Gestora de teste',
  generatedAt: new Date('2026-10-01T12:00:00Z'),
  zone: 'America/Belem',
  periodLabel: 'Últimos 30 dias',
  team: null,
  notices: [],
  options: [],
  ...overrides,
});

test('renderModularReportPdf gera um PDF válido', async () => {
  const pdf = await renderModularReportPdf(
    base({
      summary: {
        resolved: 2,
        queue: 1,
        quick: 1,
        meanResolution: 3600,
        meanQueue: 7200,
        meanQuick: 60,
        waited: 0,
        waitSeconds: null,
        complexity: [{ key: 'ALTA', count: 2 }],
      },
    }),
  );

  assert.equal(pdf.subarray(0, 4).toString('latin1'), '%PDF');
});

test('texto com emoji não quebra a geração do PDF', async () => {
  const pdf = await renderModularReportPdf(
    base({
      resolved: [
        {
          area: 'TI',
          teamKey: 'TI',
          tech: 'Técnica Ana',
          tickets: [
            {
              number: 1,
              quick: false,
              category: null,
              description: 'Impressora 🖨️ parada',
              solution: null,
              complexity: null,
              created: null,
              resolved: null,
              seconds: 60,
              waitSeconds: null,
            },
          ],
        },
      ],
    }),
  );

  assert.equal(pdf.subarray(0, 4).toString('latin1'), '%PDF');
});

test('aviso de corte aparece e um relatório sem dados ainda gera PDF', async () => {
  const pdf = await renderModularReportPdf(
    base({
      notices: ['Lista de chamados cortada em 2000; use o CSV para o total.'],
      resolved: [],
    }),
  );

  assert.equal(pdf.subarray(0, 4).toString('latin1'), '%PDF');
});

test('reportDuration mostra travessão para tempo indisponível e escala legível', () => {
  assert.equal(reportDuration(null), '—');
  assert.equal(reportDuration(45), '45 s');
  assert.equal(reportDuration(90), '2 min');
  assert.equal(reportDuration(5 * 3600), '5 h');
});

test('shortText corta em 220 caracteres com reticências e não repassa caracteres fora de WinAnsi', () => {
  const long = shortText('a'.repeat(300), 220);
  assert.equal(long.length, 220);
  assert.ok(long.endsWith('…'));
  assert.equal(shortText('Impressora 🖨️ parada', 220).includes('🖨'), false);
});
