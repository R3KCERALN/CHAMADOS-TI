import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

// Modelo do relatório de chamados resolvidos (ver README.md ao lado). Só lê o banco (READ ONLY).
// Uso, na raiz do repositório: tsx docs/modelos/relatorio-chamados/gerar-relatorio.ts saida.pdf [dados.json]

type Ticket = {
  number: number;
  area: string;
  tech: string;
  category: string | null;
  complexity: string | null;
  description: string;
  quick: boolean;
  created: string;
  resolved: string;
  seconds: number;
  solution: string | null;
};
type Wait = {
  ticket: number;
  reason: string | null;
  note: string | null;
  since: string;
  seconds: number;
};
type Taken = { name: string; n: number; mean: number | null; median: number | null; quick: number };
type Data = { tickets: Ticket[]; waits: Wait[]; taken: Taken[] };

async function load(): Promise<Data> {
  const pg = createRequire(`${process.cwd()}/package.json`)('pg');
  const e = process.env;
  const client = new pg.Client({
    host: e.POSTGRES_HOST,
    port: Number(e.POSTGRES_PORT),
    user: e.POSTGRES_USER,
    password: e.SUPABASE_DB_PASSWORD,
    database: e.POSTGRES_DB,
    ssl: { ca: readFileSync(`${e.HOME}/.config/central-suporte-prod/prod-ca.crt`, 'utf8') },
  });
  await client.connect();
  const org = [e.APP_ORGANIZATION_ID];
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tickets = (
      await client.query(
        `SELECT t.number, tm.name AS area, coalesce(a.name,'Sem responsável') AS tech, c.name AS category,
          t.complexity::text AS complexity, t.description, t.origin::text='ATENDIMENTO_RAPIDO' AS quick,
          t."createdAt" AT TIME ZONE 'UTC' AS created, t."resolvedAt" AT TIME ZONE 'UTC' AS resolved,
          extract(epoch FROM (t."resolvedAt"-t."createdAt"))::float8 AS seconds,
          (SELECT ev.note FROM "TicketEvent" ev WHERE ev."ticketId"=t.id AND ev."toStatus"='RESOLVIDO'
            ORDER BY ev.sequence DESC LIMIT 1) AS solution
        FROM "Ticket" t JOIN "Team" tm ON tm.id=t."teamId"
        LEFT JOIN "User" a ON a.id=t."assigneeId" LEFT JOIN "Category" c ON c.id=t."categoryId"
        WHERE t."organizationId"=$1 AND t.status='RESOLVIDO' ORDER BY t."resolvedAt"`,
        org,
      )
    ).rows;
    const taken = (
      await client.query(
        `WITH first AS (
          SELECT DISTINCT ON (ev."ticketId") ev."ticketId",
            coalesce(ev."targetUserId",ev."actorId") AS user_id,
            extract(epoch FROM (ev."createdAt"-t."createdAt"))::float8 AS seconds, t.origin::text AS origin
          FROM "TicketEvent" ev JOIN "Ticket" t ON t.id=ev."ticketId"
          WHERE t."organizationId"=$1 AND ev.type='ASSUMIDO' ORDER BY ev."ticketId", ev.sequence
        )
        SELECT u.name, count(*) FILTER (WHERE f.origin='PORTAL')::int AS n,
          avg(f.seconds) FILTER (WHERE f.origin='PORTAL') AS mean,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY f.seconds) FILTER (WHERE f.origin='PORTAL') AS median,
          count(*) FILTER (WHERE f.origin<>'PORTAL')::int AS quick
        FROM first f JOIN "User" u ON u.id=f.user_id GROUP BY u.id, u.name ORDER BY u.name`,
        org,
      )
    ).rows;
    const waits = (
      await client.query(
        `WITH steps AS (
          SELECT ev."ticketId", ev."toStatus", ev."waitingReason", ev.note, ev."createdAt", ev.sequence,
            lead(ev."createdAt") OVER (PARTITION BY ev."ticketId" ORDER BY ev.sequence) AS next_at
          FROM "TicketEvent" ev JOIN "Ticket" k ON k.id=ev."ticketId"
          WHERE k."organizationId"=$1 AND k.status='RESOLVIDO' AND ev."toStatus" IS NOT NULL
            AND ev.type IN ('CRIADO','ASSUMIDO','AGUARDANDO','RETOMADO','RESOLVIDO','STATUS_ALTERADO','EQUIPE_ALTERADA')
        )
        SELECT k.number AS ticket, s."waitingReason"::text AS reason, s.note,
          s."createdAt" AT TIME ZONE 'UTC' AS since,
          extract(epoch FROM (LEAST(coalesce(s.next_at,k."resolvedAt"),k."resolvedAt")-s."createdAt"))::float8 AS seconds
        FROM steps s JOIN "Ticket" k ON k.id=s."ticketId"
        WHERE s."toStatus"='AGUARDANDO' ORDER BY k.number, s.sequence`,
        org,
      )
    ).rows;
    await client.query('COMMIT');
    return { tickets, waits, taken };
  } finally {
    await client.end();
  }
}

const zone = process.env.APP_TIMEZONE || 'America/Belem';
// Todo texto vindo do banco passa por aqui antes de entrar no HTML.
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const short = (v: string | null, max: number) => {
  const s = (v ?? '').replace(/\s+/g, ' ').trim();
  return esc(s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
};
const day = (v: string | Date) =>
  new Date(v).toLocaleDateString('pt-BR', { timeZone: zone, day: '2-digit', month: '2-digit' });
const fullDay = (v: string | Date) => new Date(v).toLocaleDateString('pt-BR', { timeZone: zone });
const duration = (s: number | null) => {
  if (s == null) return '—';
  if (s < 60) return `${Math.round(s)} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  const hours = Math.round(s / 3600);
  return `${Math.floor(hours / 24)} d${hours % 24 ? ` ${hours % 24} h` : ''}`;
};
const sum = (list: { seconds: number }[]) => list.reduce((a, t) => a + t.seconds, 0);
const mean = (list: { seconds: number }[]) => (list.length ? sum(list) / list.length : null);
const code = (n: number) => `CS-${String(n).padStart(4, '0')}`;

const levels = [
  { key: 'CRITICA', label: 'Crítica', cls: 'critica' },
  { key: 'ALTA', label: 'Alta', cls: 'alta' },
  { key: 'MEDIA', label: 'Média', cls: 'media' },
  { key: 'BAIXA', label: 'Baixa', cls: 'baixa' },
  { key: null, label: 'Não classificada', cls: 'nc' },
];
const level = (key: string | null) => levels.find((l) => l.key === key) ?? levels[4];
const reasons: Record<string, [string, string]> = {
  PECA: ['Peça ou material', 'r-peca'],
  USUARIO: ['Retorno do usuário', 'r-usuario'],
  FORNECEDOR: ['Fornecedor', 'r-fornecedor'],
  APROVACAO: ['Aprovação', 'r-aprovacao'],
  OUTRO: ['Outro motivo', 'r-outro'],
};
const reason = (key: string | null) => reasons[key ?? ''] ?? ['Não informado', 'r-outro'];
const areaClass = (area: string) =>
  area === 'TI' ? 'ti' : area === 'Elétrica' ? 'eletrica' : 'outra';
const badge = (text: string, cls: string) => `<span class="badge ${cls}">${esc(text)}</span>`;

const complexityBar = (list: Ticket[]) => {
  const parts = levels
    .map((l) => ({ ...l, n: list.filter((t) => level(t.complexity).cls === l.cls).length }))
    .filter((l) => l.n);
  return `<div class="bar">${parts.map((p) => `<i class="${p.cls}" style="flex:${p.n}"></i>`).join('')}</div>
    <div class="legend">${parts.map((p) => `<span><b class="dot ${p.cls}"></b>${p.label}: <strong>${p.n}</strong></span>`).join('')}</div>`;
};

function html({ tickets, waits, taken }: Data) {
  const queue = tickets.filter((t) => !t.quick);
  const quick = tickets.filter((t) => t.quick);
  const waited = new Set(waits.map((w) => w.ticket));
  const waitOf = (n: number) => sum(waits.filter((w) => w.ticket === n));
  const byNumber = new Map(tickets.map((t) => [t.number, t]));
  const people = [...new Set(tickets.map((t) => JSON.stringify([t.area, t.tech])))]
    .map((k) => JSON.parse(k) as [string, string])
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1], 'pt-BR') : a[0] === 'TI' ? -1 : 1))
    .map(([area, tech]) => ({
      area,
      tech,
      list: tickets.filter((t) => t.area === area && t.tech === tech),
    }));
  const areas = [...new Set(people.map((p) => p.area))];
  const openQuick = taken.reduce((a, t) => a + t.quick, 0) - quick.length;
  const dates = tickets.map((t) => new Date(t.resolved).getTime());
  const kpi = (label: string, value: string, hint: string, cls: string) =>
    `<div class="kpi ${cls}"><span>${label}</span><strong>${value}</strong><small>${hint}</small></div>`;

  const cards = people
    .map(({ area, tech, list }) => {
      const q = list.filter((t) => !t.quick);
      const r = list.filter((t) => t.quick);
      const mine = taken.find((t) => t.name === tech);
      const w = list.filter((t) => waited.has(t.number));
      return `<div class="card ${areaClass(area)}">
        <header><h3>${esc(tech)}</h3>${badge(area, `area-${areaClass(area)}`)}</header>
        <div class="big"><strong>${list.length}</strong> resolvidos
          <em>${q.length} pela fila · ${r.length} rápido(s)</em></div>
        <h4>Tempo para assumir (fila)</h4>
        <dl>
          <dt>Média</dt><dd>${duration(mine?.mean ?? null)}</dd>
          <dt>Mediana (caso típico)</dt><dd>${duration(mine?.median ?? null)}</dd>
          <dt>Chamados assumidos</dt><dd>${mine?.n ?? 0}</dd>
        </dl>
        <h4>Tempo médio de resolução</h4>
        <dl>
          <dt>Pela fila</dt><dd>${duration(mean(q))}</dd>
          <dt>Atendimentos rápidos</dt><dd>${duration(mean(r))}</dd>
          <dt>Todos</dt><dd>${duration(mean(list))}</dd>
        </dl>
        <h4>Chamados com espera</h4>
        <dl><dt>${w.length} chamado(s)</dt><dd>${w.length ? duration(w.reduce((a, t) => a + waitOf(t.number), 0)) : '—'}</dd></dl>
        <h4>Complexidade</h4>${complexityBar(list)}
      </div>`;
    })
    .join('');

  const reasonKeys = [...new Set(waits.map((w) => w.reason))]
    .map((key) => ({ key, list: waits.filter((w) => w.reason === key) }))
    .sort((a, b) => sum(b.list) - sum(a.list));
  const longest = Math.max(1, ...reasonKeys.map((r) => sum(r.list)));
  const reasonRows = reasonKeys
    .map(({ key, list }) => {
      const [label, cls] = reason(key);
      const count = new Set(list.map((w) => w.ticket)).size;
      return `<tr><td>${badge(label, cls)}</td><td class="num">${count}</td><td class="num">${list.length}</td>
        <td class="num"><strong>${duration(sum(list))}</strong></td><td class="num">${duration(sum(list) / count)}</td>
        <td class="meter"><i class="${cls}" style="width:${(sum(list) / longest) * 100}%"></i></td></tr>`;
    })
    .join('');
  const waitRows = waits
    .map((w) => {
      const t = byNumber.get(w.ticket)!;
      const [label, cls] = reason(w.reason);
      return `<tr><td class="code">${code(w.ticket)}${t.quick ? badge('Rápido', 'rapido') : ''}</td>
        <td>${esc(t.tech)}<br>${badge(t.area, `area-${areaClass(t.area)}`)}</td>
        <td>${short(t.description, 140)}</td><td>${badge(label, cls)}</td>
        <td>${short(w.note, 260) || '<span class="muted">Sem explicação</span>'}</td>
        <td class="num">${day(w.since)}</td><td class="num"><strong class="wait">${duration(w.seconds)}</strong></td></tr>`;
    })
    .join('');

  const details = areas
    .map(
      (area) => `<section class="page">
      <h2 class="area-title ${areaClass(area)}">Chamados resolvidos — ${esc(area)}</h2>
      ${people
        .filter((p) => p.area === area)
        .map(
          ({ tech, list }) => `<table class="detail ${areaClass(area)}">
          <colgroup><col style="width:9%"><col style="width:29%"><col style="width:29%"><col style="width:11%"><col style="width:9%"><col style="width:13%"></colgroup>
          <thead>
            <tr class="who"><th colspan="6">${esc(tech)} · ${list.length} chamado(s)</th></tr>
            <tr><th>Chamado</th><th>Problema</th><th>Como foi resolvido</th><th>Complexidade</th><th>Aberto → resolvido</th><th>Tempo de resolução</th></tr>
          </thead>
          <tbody>${list
            .map(
              (t) => `<tr class="${t.quick ? 'is-quick' : ''}">
              <td class="code">${code(t.number)}${t.quick ? badge('Rápido', 'rapido') : badge('Fila', 'fila')}</td>
              <td>${t.category ? `<span class="category">${esc(t.category)}</span>` : ''}${short(t.description, 220)}</td>
              <td>${short(t.solution, 220) || '<span class="muted">Sem nota registrada</span>'}</td>
              <td>${badge(level(t.complexity).label, level(t.complexity).cls)}</td>
              <td class="num">${day(t.created)} → ${day(t.resolved)}</td>
              <td><strong>${duration(t.seconds)}</strong>${waited.has(t.number) ? `<br><span class="badge espera">Espera: ${duration(waitOf(t.number))}</span>` : ''}</td>
            </tr>`,
            )
            .join('')}</tbody></table>`,
        )
        .join('')}
    </section>`,
    )
    .join('');

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Relatório de chamados resolvidos</title>
<style>
  @page { size: A4 landscape; margin: 11mm 10mm 13mm;
    @bottom-left { content: "Central de Suporte · Chamados resolvidos"; font: 7.5pt Helvetica, Arial, sans-serif; color: #64748b; }
    @bottom-right { content: "Página " counter(page) " de " counter(pages); font: 7.5pt Helvetica, Arial, sans-serif; color: #64748b; } }
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font: 8.5pt/1.35 Helvetica, Arial, sans-serif; color: #1e293b; }
  .page { break-before: page; }
  .hero { background: #0f172a; color: #fff; border-radius: 8px; padding: 8px 14px; margin-bottom: 8px; }
  .hero h1 { font-size: 18pt; } .hero p { color: #cbd5e1; margin-top: 2px; }
  h2 { font-size: 12.5pt; margin: 8px 0 6px; padding-left: 8px; border-left: 5px solid #0f172a; }
  h2.ti { border-color: #2563eb; color: #1d4ed8; } h2.eletrica { border-color: #d97706; color: #b45309; }
  .page > h2:first-child { margin-top: 0; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; }
  .kpi { border-radius: 8px; padding: 8px 11px; border-top: 4px solid; }
  .kpi span { display: block; font-size: 8pt; color: #475569; }
  .kpi strong { display: block; font-size: 18pt; line-height: 1.2; }
  .kpi small { color: #64748b; }
  .k-total { background: #eff6ff; border-color: #2563eb; } .k-quick { background: #f5f3ff; border-color: #7c3aed; }
  .k-time { background: #ecfdf5; border-color: #059669; } .k-wait { background: #fff7ed; border-color: #ea580c; }
  .box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 6px 11px; margin-top: 6px; break-inside: avoid; }
  .box h4 { margin-top: 0; }
  .bar { display: flex; height: 9px; border-radius: 5px; overflow: hidden; margin: 3px 0 4px; }
  .legend { display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: 7.5pt; }
  .dot { display: inline-block; width: 7px; height: 7px; border-radius: 4px; margin-right: 3px; }
  i.critica, .dot.critica { background: #dc2626; } i.alta, .dot.alta { background: #f97316; }
  i.media, .dot.media { background: #eab308; } i.baixa, .dot.baixa { background: #22c55e; } i.nc, .dot.nc { background: #cbd5e1; }
  .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; align-items: stretch; }
  .card { border: 1px solid #e2e8f0; border-top: 5px solid #64748b; border-radius: 8px; padding: 8px 10px; break-inside: avoid; }
  .card.ti { border-top-color: #2563eb; } .card.eletrica { border-top-color: #d97706; }
  .card header { min-height: 38px; } .card h3 { font-size: 9.5pt; margin-bottom: 2px; }
  .big { background: #f1f5f9; border-radius: 6px; padding: 4px 8px; margin: 4px 0; }
  .big strong { font-size: 17pt; } .big em { display: block; font-style: normal; color: #475569; font-size: 7.5pt; }
  h4 { font-size: 7pt; text-transform: uppercase; letter-spacing: .04em; color: #64748b; margin: 5px 0 1px; }
  dl { display: grid; grid-template-columns: 1fr auto; gap: 1px 6px; } dd { font-weight: 700; text-align: right; }
  .badge { display: inline-block; border-radius: 9px; padding: 1px 6px; font-size: 7pt; font-weight: 700; white-space: nowrap; }
  .badge.critica { background: #dc2626; color: #fff; } .badge.alta { background: #fed7aa; color: #9a3412; }
  .badge.media { background: #fef08a; color: #854d0e; } .badge.baixa { background: #bbf7d0; color: #166534; }
  .badge.nc { background: #f1f5f9; color: #64748b; }
  .badge.rapido { background: #7c3aed; color: #fff; } .badge.fila { background: #e2e8f0; color: #334155; }
  .badge.espera { background: #ffedd5; color: #9a3412; margin-top: 2px; }
  .badge.area-ti { background: #dbeafe; color: #1e40af; } .badge.area-eletrica { background: #fef3c7; color: #92400e; }
  .badge.area-outra { background: #e2e8f0; color: #334155; }
  .r-peca { background: #fdba74; } .r-usuario { background: #93c5fd; } .r-fornecedor { background: #c4b5fd; }
  .r-aprovacao { background: #86efac; } .r-outro { background: #fda4af; }
  table { width: 100%; border-collapse: collapse; table-layout: auto; }
  th { background: #f1f5f9; text-align: left; font-size: 7.5pt; color: #334155; padding: 4px 6px; border-bottom: 1.5px solid #94a3b8; }
  td { padding: 4px 6px; border-bottom: 1px solid #e2e8f0; vertical-align: top; overflow-wrap: anywhere; }
  tbody tr:nth-child(even) { background: #f8fafc; } tr { break-inside: avoid; }
  .num { white-space: nowrap; } .code { font-weight: 700; white-space: nowrap; } .code .badge { display: block; width: max-content; margin-top: 2px; }
  .muted { color: #94a3b8; } .wait { color: #c2410c; }
  .meter { width: 32%; } .meter i { display: block; height: 9px; border-radius: 5px; margin-top: 2px; }
  table.detail { table-layout: fixed; margin-bottom: 11px; }
  tr.who th { color: #fff; background: #334155; font-size: 9.5pt; border: 0; }
  table.ti tr.who th { background: #1d4ed8; } table.eletrica tr.who th { background: #b45309; }
  tbody tr.is-quick { background: #f5f3ff; }
  .category { display: block; font-size: 7pt; font-weight: 700; color: #475569; text-transform: uppercase; }
  .notes { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 18px; font-size: 7.8pt; color: #475569; }
</style></head><body>

<div class="hero"><h1>Chamados resolvidos</h1>
  <p>${dates.length ? `Resolvidos de ${fullDay(new Date(Math.min(...dates)))} a ${fullDay(new Date(Math.max(...dates)))}` : 'Nenhum chamado resolvido'} · Gerado em ${new Date().toLocaleString('pt-BR', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' })}</p></div>

<div class="kpis">
  ${kpi('Chamados resolvidos', String(tickets.length), `${queue.length} pela fila · ${quick.length} rápidos`, 'k-total')}
  ${kpi('Atendimentos rápidos resolvidos', String(quick.length), `Há mais ${openQuick} ainda não resolvidos`, 'k-quick')}
  ${kpi('Tempo médio de resolução (fila)', duration(mean(queue)), `Rápidos: ${duration(mean(quick))} · todos: ${duration(mean(tickets))}`, 'k-time')}
  ${kpi('Chamados que tiveram espera', String(waited.size), `Total ${duration(sum(waits))} · média ${duration(waited.size ? sum(waits) / waited.size : null)} por chamado`, 'k-wait')}
</div>
<div class="box"><h4>Complexidade dos ${tickets.length} resolvidos</h4>${complexityBar(tickets)}</div>

<h2>Por técnico</h2>
<div class="cards">${cards}</div>

<div class="box notes">
  <div><b>Área</b> é a equipe do chamado. <b>Técnico</b> é o responsável final.</div>
  <div><b>Tempo para assumir</b>: da abertura até alguém assumir pela primeira vez, contado para quem assumiu. Inclui chamados ainda não resolvidos e exclui os rápidos.</div>
  <div><b>Tempo de resolução</b>: da abertura à resolução, incluindo esperas.</div>
  <div><b>Tempos corridos</b>: incluem noites e fins de semana. Atendimento rápido já nasce assumido.</div>
</div>

<section class="page">
  <h2>Esperas por motivo</h2>
  <table><thead><tr><th>Motivo</th><th>Chamados</th><th>Vezes em espera</th><th>Tempo total</th><th>Média por chamado</th><th>Comparação do tempo total</th></tr></thead>
    <tbody>${reasonRows || '<tr><td colspan="6">Nenhuma espera registrada.</td></tr>'}</tbody></table>
  <h2>Cada espera dos chamados resolvidos</h2>
  <table><thead><tr><th>Chamado</th><th>Técnico</th><th>Problema</th><th>Motivo</th><th>Explicação registrada</th><th>Desde</th><th>Duração</th></tr></thead>
    <tbody>${waitRows}</tbody></table>
</section>

${details}
</body></html>`;
}

async function main() {
  const [target, sample] = process.argv.slice(2);
  if (!target) throw new Error('Informe o caminho do PDF de saída.');
  const out = resolve(target);
  if (existsSync(out)) throw new Error('Esse PDF já existe; mude o nome.');
  const data: Data = sample ? JSON.parse(readFileSync(sample, 'utf8')) : await load();
  // O HTML intermediário tem dados pessoais: pasta própria, apagada ao final.
  const work = mkdtempSync(join(tmpdir(), 'relatorio-'));
  try {
    const page = join(work, 'relatorio.html');
    writeFileSync(page, html(data), { mode: 0o600 });
    execFileSync(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      [
        '--headless=new',
        '--disable-gpu',
        `--user-data-dir=${join(work, 'profile')}`,
        '--no-pdf-header-footer',
        `--print-to-pdf=${out}`,
        `file://${page}`,
      ],
      { stdio: 'ignore', timeout: 90000 },
    );
    chmodSync(out, 0o600);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  console.log(
    `PDF gerado em ${out}: ${data.tickets.length} resolvidos, ${data.tickets.filter((t) => t.quick).length} rápidos, ${new Set(data.waits.map((w) => w.ticket)).size} com espera.`,
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
