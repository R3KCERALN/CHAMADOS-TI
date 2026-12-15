import PDFDocument from 'pdfkit';
import { pdfText } from './pdf-report';
import type { ComplexityCount, ReportModel, ResolvedTicket } from './report-service';

// Renderizador do relatório modular (visual do modelo em docs/modelos/relatorio-chamados).
// Só Helvetica embutida; todo texto passa por pdfText. Não importa o banco.

const MARGIN = 36;
const FOOTER = 22;
const INK = '#1e293b';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const HEAD = '#f1f5f9';
const DARK = '#0f172a';
const ZEBRA = '#f8fafc';
const MAX_TEXT = 220;

const TEAM_COLOR: Record<string, string> = {
  TI: '#2563eb',
  ELETRICA: '#d97706',
  FROTA: '#059669',
  OBRAS: '#64748b',
};
const teamColor = (key: string) => TEAM_COLOR[key] ?? '#475569';

const COMPLEXITY = [
  { key: 'CRITICA', label: 'Crítica', color: '#dc2626' },
  { key: 'ALTA', label: 'Alta', color: '#f97316' },
  { key: 'MEDIA', label: 'Média', color: '#eab308' },
  { key: 'BAIXA', label: 'Baixa', color: '#22c55e' },
  { key: null, label: 'Não classificada', color: '#cbd5e1' },
];
const complexityOf = (key: string | null) =>
  COMPLEXITY.find((c) => c.key === key) ?? COMPLEXITY[COMPLEXITY.length - 1];

const REASONS: Record<string, string> = {
  PECA: 'Peça ou material',
  USUARIO: 'Retorno do usuário',
  FORNECEDOR: 'Fornecedor',
  APROVACAO: 'Aprovação',
  OUTRO: 'Outro motivo',
};

const STATUS: Record<string, string> = {
  NOVO: 'Novo',
  EM_ATENDIMENTO: 'Em atendimento',
  AGUARDANDO: 'Aguardando',
  RESOLVIDO: 'Resolvido',
};

// Mesma escala de formatDuration (analytics-service), sem importar o banco.
export function reportDuration(seconds: number | null | undefined) {
  if (seconds == null) return '—';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86400)
    return `${(seconds / 3600).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h`;
  const days = (seconds / 86400).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  return `${days} ${days === '1' ? 'dia' : 'dias'}`;
}

export function shortText(value: string | null | undefined, max = MAX_TEXT) {
  const s = (value ?? '').replace(/\s+/g, ' ').trim();
  return pdfText(s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
}

const code = (n: number) => `CS-${String(n).padStart(4, '0')}`;

type Column = { title: string; weight: number; align?: 'left' | 'right'; show?: boolean };

export async function renderModularReportPdf(model: ReportModel): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    bufferPages: true,
    info: { Title: 'Relatório de chamados', Author: pdfText(model.organizationName) },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN - FOOTER;
  const ensure = (height: number) => {
    if (doc.y + height > bottom()) doc.addPage();
  };
  const when = (value: Date | null | undefined) =>
    value
      ? new Intl.DateTimeFormat('pt-BR', {
          timeZone: model.zone,
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(value)
      : '—';
  const day = (value: Date | null | undefined) =>
    value
      ? new Intl.DateTimeFormat('pt-BR', {
          timeZone: model.zone,
          day: '2-digit',
          month: '2-digit',
        }).format(value)
      : '—';
  const shows = (option: string) => model.options.includes(option as never);

  const write = (
    value: string,
    x: number,
    y: number,
    size: number,
    opts: { font?: string; color?: string; w?: number; align?: 'left' | 'right' } = {},
  ) =>
    doc
      .font(opts.font ?? 'Helvetica')
      .fontSize(size)
      .fillColor(opts.color ?? INK)
      .text(pdfText(value), x, y, { width: opts.w ?? width, align: opts.align ?? 'left' });

  const section = (title: string, color = DARK) => {
    ensure(40);
    const y = doc.y;
    doc.rect(MARGIN, y, 4, 16).fill(color);
    write(title, MARGIN + 10, y + 1, 12, { font: 'Helvetica-Bold', color });
    doc.y = y + 26;
  };

  const empty = (text: string) => {
    ensure(20);
    write(text, MARGIN, doc.y, 9, { color: MUTED });
    doc.y += 16;
  };

  const notice = (text: string) => {
    const h = doc.heightOfString(pdfText(text), { width: width - 16, align: 'left' }) + 10;
    ensure(h + 6);
    const y = doc.y;
    doc.rect(MARGIN, y, width, h).fill('#fff7ed');
    write(text, MARGIN + 8, y + 5, 8.5, { color: '#9a3412', w: width - 16 });
    doc.y = y + h + 6;
  };

  const bar = (
    segments: { color: string; value: number }[],
    x: number,
    y: number,
    w: number,
    h = 9,
  ) => {
    const total = segments.reduce((a, s) => a + s.value, 0);
    if (!total) return;
    let cursor = x;
    for (const s of segments) {
      const sw = (s.value / total) * w;
      if (sw > 0) doc.rect(cursor, y, sw, h).fill(s.color);
      cursor += sw;
    }
  };

  const complexityBlock = (list: ComplexityCount[]) => {
    const parts = COMPLEXITY.map((c) => ({
      ...c,
      n: list.filter((x) => (x.key ?? null) === c.key).reduce((a, x) => a + x.count, 0),
    })).filter((c) => c.n);
    ensure(34);
    const y = doc.y;
    bar(
      parts.map((p) => ({ color: p.color, value: p.n })),
      MARGIN,
      y,
      width,
    );
    const legend = parts.map((p) => `${p.label}: ${p.n}`).join('   ·   ');
    write(legend || 'Nenhum chamado para classificar.', MARGIN, y + 14, 8, { color: MUTED });
    doc.y = y + 30;
  };

  // Cabeçalho escuro com período, equipe e autoria.
  const top = doc.y;
  doc.rect(MARGIN, top, width, 60).fill(DARK);
  write('Relatório de chamados', MARGIN + 14, top + 10, 18, {
    font: 'Helvetica-Bold',
    color: '#ffffff',
    w: width - 28,
  });
  const sub = [
    model.organizationName,
    model.periodLabel,
    model.team ? `Equipe: ${model.team}` : null,
    `Gerado em ${when(model.generatedAt)} por ${model.generatedBy}`,
  ]
    .filter(Boolean)
    .join(' · ');
  write(sub, MARGIN + 14, top + 36, 8.5, { color: '#cbd5e1', w: width - 28 });
  doc.y = top + 72;

  for (const text of model.notices) notice(text);

  if (model.summary) {
    const s = model.summary;
    section('Resumo');
    const kpis = [
      {
        label: 'Chamados resolvidos',
        value: String(s.resolved),
        hint: `${s.queue} pela fila · ${s.quick} rápidos`,
        color: '#2563eb',
        bg: '#eff6ff',
      },
      {
        label: 'Tempo médio (fila)',
        value: reportDuration(s.meanQueue),
        hint: `Rápidos: ${reportDuration(s.meanQuick)} · todos: ${reportDuration(s.meanResolution)}`,
        color: '#059669',
        bg: '#ecfdf5',
      },
      {
        label: 'Atendimentos rápidos',
        value: String(s.quick),
        hint: 'Já nascem assumidos',
        color: '#7c3aed',
        bg: '#f5f3ff',
      },
      {
        label: 'Com espera',
        value: String(s.waited),
        hint: `Espera total: ${reportDuration(s.waitSeconds)}`,
        color: '#ea580c',
        bg: '#fff7ed',
      },
    ];
    const gap = 10;
    const kw = (width - gap * 3) / 4;
    ensure(64);
    const kpiTop = doc.y;
    kpis.forEach((k, i) => {
      const x = MARGIN + i * (kw + gap);
      const y = kpiTop;
      doc.rect(x, y, kw, 60).fill(k.bg);
      doc.rect(x, y, kw, 3).fill(k.color);
      write(k.label, x + 8, y + 8, 8, { color: MUTED, w: kw - 16 });
      write(k.value, x + 8, y + 19, 17, { font: 'Helvetica-Bold', w: kw - 16 });
      write(k.hint, x + 8, y + 42, 7.5, { color: MUTED, w: kw - 16 });
    });
    doc.y = kpiTop + 68;
    complexityBlock(s.complexity);
  }

  if (model.cards) {
    section('Por técnico');
    const gap = 8;
    const cw = (width - gap * 3) / 4;
    const ch = 124;
    if (!model.cards.length) empty('Nenhum chamado resolvido no período.');
    let rowTop = doc.y;
    model.cards.forEach((c, i) => {
      const col = i % 4;
      if (col === 0) {
        ensure(ch + gap);
        rowTop = doc.y;
      }
      const x = MARGIN + col * (cw + gap);
      doc.rect(x, rowTop, cw, ch).lineWidth(0.8).strokeColor(LINE).stroke();
      doc.rect(x, rowTop, cw, 4).fill(teamColor(c.teamKey));
      write(c.tech, x + 8, rowTop + 10, 10, { font: 'Helvetica-Bold', w: cw - 16 });
      write(c.area, x + 8, rowTop + 24, 8, {
        color: teamColor(c.teamKey),
        font: 'Helvetica-Bold',
        w: cw - 16,
      });
      doc.rect(x + 6, rowTop + 38, cw - 12, 30).fill('#f1f5f9');
      write(String(c.resolved), x + 12, rowTop + 40, 15, { font: 'Helvetica-Bold', w: 50 });
      write(`resolvidos · ${c.queue} pela fila · ${c.quick} rápido(s)`, x + 52, rowTop + 46, 7, {
        color: MUTED,
        w: cw - 60,
      });
      const lines: [string, string][] = [
        ['Tempo médio de resolução', reportDuration(c.meanResolution)],
        ['Com espera', c.waited ? `${c.waited} · ${reportDuration(c.waitSeconds)}` : '—'],
      ];
      lines.forEach(([label, value], k) => {
        write(label, x + 8, rowTop + 74 + k * 13, 7.5, { color: MUTED, w: cw - 16 });
        write(value, x + 8, rowTop + 74 + k * 13, 7.5, {
          font: 'Helvetica-Bold',
          w: cw - 16,
          align: 'right',
        });
      });
      const parts = COMPLEXITY.map((cx) => ({
        color: cx.color,
        value: c.complexity
          .filter((q) => (q.key ?? null) === cx.key)
          .reduce((a, q) => a + q.count, 0),
      }));
      bar(parts, x + 8, rowTop + ch - 14, cw - 16, 5);
      if (col === 3 || i === model.cards!.length - 1) doc.y = rowTop + ch + gap;
    });
    doc.y += 4;
  }

  const table = (columns: Column[], rows: string[][]) => {
    const cols = columns.filter((c) => c.show !== false);
    const total = cols.reduce((a, c) => a + c.weight, 0);
    const widths = cols.map((c) => (c.weight / total) * width);
    const header = () => {
      ensure(22);
      const y = doc.y;
      doc.rect(MARGIN, y, width, 20).fill(HEAD);
      let x = MARGIN;
      cols.forEach((c, i) => {
        write(c.title, x + 4, y + 6, 8, {
          font: 'Helvetica-Bold',
          w: widths[i] - 8,
          align: c.align,
        });
        x += widths[i];
      });
      doc.y = y + 20;
    };
    header();
    rows.forEach((row, r) => {
      const values = cols.map((c) => {
        const index = columns.indexOf(c);
        return pdfText(row[index] ?? '');
      });
      doc.font('Helvetica').fontSize(8);
      const h =
        Math.max(14, ...values.map((v, i) => doc.heightOfString(v, { width: widths[i] - 8 }))) + 8;
      if (doc.y + h > bottom()) {
        doc.addPage();
        header();
      }
      const y = doc.y;
      if (r % 2) doc.rect(MARGIN, y, width, h).fill(ZEBRA);
      let x = MARGIN;
      values.forEach((v, i) => {
        write(v, x + 4, y + 4, 8, { w: widths[i] - 8, align: cols[i].align });
        x += widths[i];
      });
      doc.y = y + h;
      doc
        .moveTo(MARGIN, doc.y)
        .lineTo(MARGIN + width, doc.y)
        .lineWidth(0.5)
        .strokeColor(LINE)
        .stroke();
    });
    doc.y += 10;
  };

  if (model.resolutionTimes || model.assume) {
    section('Tempos');
    if (model.resolutionTimes) {
      const rows = model.resolutionTimes.map((r) => [
        r.tech,
        r.area,
        reportDuration(r.queue),
        reportDuration(r.quick),
        reportDuration(r.all),
      ]);
      table(
        [
          { title: 'Técnico', weight: 0.3 },
          { title: 'Equipe', weight: 0.2 },
          { title: 'Resolução pela fila', weight: 0.17, align: 'right' },
          { title: 'Resolução rápida', weight: 0.16, align: 'right' },
          { title: 'Todos', weight: 0.17, align: 'right' },
        ],
        rows,
      );
    }
    if (model.assume) {
      ensure(60);
      write(
        'Tempo para assumir (abertura até o primeiro assumir, creditado a quem assumiu)',
        MARGIN,
        doc.y,
        8,
        { color: MUTED },
      );
      doc.y += 14;
      const rows = model.assume.map((a) => [
        a.tech,
        a.area,
        String(a.n),
        reportDuration(a.mean),
        reportDuration(a.median),
      ]);
      table(
        [
          { title: 'Técnico', weight: 0.3 },
          { title: 'Equipe', weight: 0.2 },
          { title: 'Chamados assumidos', weight: 0.17, align: 'right' },
          { title: 'Média', weight: 0.16, align: 'right' },
          { title: 'Mediana', weight: 0.17, align: 'right' },
        ],
        rows,
      );
    }
  }

  if (model.waitReasons || model.waits) {
    section('Esperas');
    if (model.waitReasons) {
      if (!model.waitReasons.length) empty('Nenhuma espera registrada.');
      else
        table(
          [
            { title: 'Motivo', weight: 0.3 },
            { title: 'Chamados', weight: 0.12, align: 'right' },
            { title: 'Vezes em espera', weight: 0.14, align: 'right' },
            { title: 'Tempo total', weight: 0.2, align: 'right' },
            { title: 'Média por chamado', weight: 0.24, align: 'right' },
          ],
          model.waitReasons.map((r) => [
            r.label,
            String(r.tickets),
            String(r.times),
            reportDuration(r.seconds),
            reportDuration(r.meanPerTicket),
          ]),
        );
    }
    if (model.waits) {
      if (!model.waits.length) empty('Nenhuma espera nos chamados do período.');
      else
        table(
          [
            { title: 'Chamado', weight: 0.1 },
            { title: 'Técnico', weight: 0.16 },
            { title: 'Problema', weight: 0.26, show: shows('descricao') },
            { title: 'Motivo', weight: 0.12 },
            { title: 'Explicação registrada', weight: 0.24, show: shows('explicacao') },
            { title: 'Desde', weight: 0.1, align: 'right' },
            { title: 'Duração', weight: 0.1, align: 'right' },
          ],
          model.waits.map((w) => [
            `${code(w.ticket)}${w.quick ? ' · Rápido' : ''}`,
            `${w.tech} (${w.area})`,
            shortText(w.description),
            w.reason ? (REASONS[w.reason] ?? 'Outro motivo') : 'Sem motivo',
            shortText(w.note) || 'Sem explicação',
            day(w.since),
            reportDuration(w.seconds),
          ]),
        );
    }
  }

  if (model.resolved) {
    if (!model.resolved.length) {
      section('Chamados resolvidos');
      empty('Nenhum chamado resolvido no período.');
    }
    for (const group of model.resolved) {
      section(`Chamados resolvidos — ${group.area} · ${group.tech}`, teamColor(group.teamKey));
      table(
        [
          { title: 'Chamado', weight: 0.11 },
          { title: 'Problema', weight: 0.27, show: shows('descricao') },
          { title: 'Como foi resolvido', weight: 0.25, show: shows('solucao') },
          { title: 'Complexidade', weight: 0.1, show: shows('complexidade') },
          { title: 'Aberto e resolvido', weight: 0.12, show: shows('datas') },
          { title: 'Tempo de resolução', weight: 0.15 },
        ],
        group.tickets.map((t: ResolvedTicket) => [
          `${code(t.number)}${t.quick ? ' · Rápido' : ''}${t.category ? `\n${t.category}` : ''}`,
          shortText(t.description),
          shortText(t.solution) || 'Sem nota registrada',
          complexityOf(t.complexity).label,
          `${day(t.created)} a ${day(t.resolved)}`,
          `${reportDuration(t.seconds)}${t.waitSeconds ? ` · espera ${reportDuration(t.waitSeconds)}` : ''}`,
        ]),
      );
    }
  }

  if (model.pending) {
    section('Pendências atuais', DARK);
    if (!model.pending.rows.length) empty('Nenhum chamado pendente.');
    else
      table(
        [
          { title: 'Equipe', weight: 0.16 },
          { title: 'Técnico', weight: 0.26 },
          { title: 'Total', weight: 0.1, align: 'right' },
          { title: 'Em atendimento / novos', weight: 0.18, align: 'right' },
          { title: 'Aguardando', weight: 0.14, align: 'right' },
          { title: 'Mais antigo', weight: 0.16, align: 'right' },
        ],
        model.pending.rows.map((r) => [
          r.area,
          r.tech,
          String(r.total),
          String(r.open),
          String(r.waiting),
          reportDuration(r.oldestSeconds),
        ]),
      );
    if (model.pending.list) {
      if (!model.pending.list.length) empty('Nenhum chamado pendente.');
      else
        table(
          [
            { title: 'Chamado', weight: 0.1 },
            { title: 'Equipe', weight: 0.12 },
            { title: 'Técnico', weight: 0.18 },
            { title: 'Status', weight: 0.14 },
            { title: 'Aberto em', weight: 0.14 },
            { title: 'Idade', weight: 0.1, align: 'right' },
            { title: 'Descrição', weight: 0.22, show: shows('descricao') },
          ],
          model.pending.list.map((p) => [
            code(p.number),
            p.area,
            p.tech,
            STATUS[p.status] ?? p.status,
            when(p.created),
            reportDuration(p.seconds),
            shortText(p.description),
          ]),
        );
    }
  }

  // Rodapé em todas as páginas, dentro da margem inferior (como em pdf-report.ts).
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc.page.margins.bottom = 0;
    write('Central de Suporte · Relatório de chamados', MARGIN, doc.page.height - MARGIN, 7.5, {
      color: MUTED,
      w: width / 2,
    });
    write(`Página ${i + 1} de ${range.count}`, MARGIN, doc.page.height - MARGIN, 7.5, {
      color: MUTED,
      align: 'right',
    });
  }
  doc.end();
  return done;
}
