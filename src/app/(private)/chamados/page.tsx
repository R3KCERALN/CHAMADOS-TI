import { LIVE_POLL_MS } from '@/lib/config';
import { LiveUpdates } from '@/components/live-updates';
import { operationalRevision } from '@/lib/live-updates';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Plus } from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { isRequesterRole } from '@/lib/requester';
import { listTickets } from '@/lib/services';
import { listTicketHistory } from '@/lib/ticket-history';
import { AppError } from '@/lib/errors';
import { resetInvalidFilters, INVALID_FILTER_NOTICE } from '@/lib/invalid-filters';
import { InvalidFilterNotice } from '@/components/invalid-filter-notice';
import { TicketList } from '@/components/tickets';
import { Pagination } from '@/components/pagination';
import { db } from '@/lib/db';
import { locationOptions } from '@/lib/organization-service';
import { LocationFilter } from '@/components/location-fields';
import { queryString, param, type SearchParams } from '@/lib/period';
import { complexityLabels, impactLabels } from '@/lib/labels';
import { teamOptions } from '@/lib/teams';
import { countActiveFilters } from '@/lib/filter-query';
import { organizationLabels as labels } from '@/lib/organization-labels';
import { AutoApplyForm, UrlSyncedFields } from '@/components/filters/auto-apply-form';
import { FilterDrawer } from '@/components/filters/filter-drawer';
import { ActiveFilterChips } from '@/components/filters/active-filter-chips';
import { HistoryTabs } from '@/components/history/tabs';
import { HistoryPeriodFilter } from '@/components/history/period-filter';
import { TicketHistoryTable } from '@/components/history/ticket-table';
import { buildHistoryQuery } from '@/components/history/query';
import historyStyles from '@/components/history/history.module.css';
import type { Role } from '@/generated/prisma/client';
export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  const revision = await operationalRevision(user.id);
  // `movida` is a one-shot notice: keep it out of the tab and pagination links.
  const { movida, ...params } = await searchParams,
    employee = isRequesterRole(user.role);
  if (param(params, 'aba') === 'historico') {
    if (employee) notFound();
    const result = await listTicketHistory(user.id, params).catch((error) => {
      if (error instanceof AppError && error.status === 404) notFound();
      if (error instanceof AppError && error.status === 400)
        redirect(`/chamados?aba=historico&aviso=${INVALID_FILTER_NOTICE}`);
      throw error;
    });
    const technicians =
      user.role === 'ADMIN'
        ? await db.user.findMany({
            where: { organizationId: user.organizationId, role: { in: ['TI', 'ADMIN'] } },
            select: { id: true, name: true, active: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
          })
        : undefined;
    return (
      <>
        <LiveUpdates initialRevision={revision} intervalMs={LIVE_POLL_MS} />
        <TicketsHeading role={user.role} />
        <HistoryTabs
          path="/chamados"
          params={params}
          active="historico"
          label="Visualização dos chamados"
        />
        <InvalidFilterNotice aviso={params.aviso} />
        <HistoryPeriodFilter
          key={buildHistoryQuery(params)}
          path="/chamados"
          params={params}
          technicians={technicians}
        />
        <TicketHistoryTable items={result.items} total={result.total} />
        <div className={historyStyles.pagination}>
          <Pagination
            path="/chamados"
            params={params}
            page={result.page}
            total={result.total}
            keyName="page"
          />
        </div>
      </>
    );
  }
  const serverQuery = new URLSearchParams(
    Object.entries({ ...params, movida }).flatMap(([key, value]) =>
      (typeof value === 'string' ? [value] : (value ?? [])).map((item) => [key, item]),
    ),
  ).toString();
  const filter = [
    'novos',
    'meus',
    'aguardando',
    'atendimento',
    'minha-espera',
    'resolvidos-hoje',
    'apoio',
  ].includes(param(params, 'filtro'))
    ? param(params, 'filtro')
    : 'todos';
  const fields = Object.fromEntries(
    [
      'companyId',
      'unitId',
      'categoryId',
      'departmentId',
      'impact',
      'complexity',
      'q',
      ...(user.role === 'ADMIN' ? ['teamId'] : []),
    ].map((k) => [k, param(params, k)]),
  );
  const { tickets, total, page } = await listTickets(
    user.id,
    filter,
    Number(params.pagina || 1),
    fields,
  ).catch((error) => resetInvalidFilters(error, params, '/chamados'));
  const options = employee
    ? null
    : await Promise.all([
        db.category.findMany({
          where: {
            organizationId: user.organizationId,
            ...(user.role === 'TI' && { teamId: user.teamId ?? '' }),
          },
          orderBy: { name: 'asc' },
          select: { id: true, name: true },
        }),
        db.department.findMany({
          where: { organizationId: user.organizationId },
          orderBy: { name: 'asc' },
          select: { id: true, name: true },
        }),
      ]);
  const companies = employee ? [] : await locationOptions(user.id, false);
  const teams = user.role === 'ADMIN' ? await teamOptions(db, user.organizationId) : [];
  const additionalFilterCount = countActiveFilters(fields, ['q']);
  const filterValues: [string, string, string | undefined][] = [
    ['teamId', 'Equipe', teams.find((team) => team.id === fields.teamId)?.name],
    [
      'companyId',
      labels.company,
      fields.companyId === 'none'
        ? labels.noCompany
        : companies.find((company) => company.id === fields.companyId)?.displayName,
    ],
    [
      'unitId',
      labels.unit,
      fields.unitId === 'none'
        ? labels.noUnit
        : companies.flatMap((company) => company.units).find((unit) => unit.id === fields.unitId)
            ?.name,
    ],
    [
      'categoryId',
      'Categoria',
      fields.categoryId === 'none'
        ? 'Sem categoria'
        : options?.[0].find((category) => category.id === fields.categoryId)?.name,
    ],
    [
      'departmentId',
      'Setor',
      options?.[1].find((department) => department.id === fields.departmentId)?.name,
    ],
    ['impact', 'Impacto', impactLabels[fields.impact as keyof typeof impactLabels]],
    [
      'complexity',
      'Complexidade',
      fields.complexity === 'none'
        ? 'Não classificada'
        : complexityLabels[fields.complexity as keyof typeof complexityLabels],
    ],
  ];
  const chips = filterValues
    .filter(([key]) => fields[key])
    .map(([id, label, value]) => ({
      id,
      label: `${label}: ${value ?? 'Não disponível'}`,
      href: `/chamados?${queryString(params, { [id]: '', pagina: '' })}`,
    }));
  const clearQuery = queryString(params, {
    companyId: '',
    unitId: '',
    categoryId: '',
    departmentId: '',
    impact: '',
    complexity: '',
    teamId: '',
    pagina: '',
  });
  return (
    <>
      <LiveUpdates initialRevision={revision} intervalMs={LIVE_POLL_MS} />
      <TicketsHeading role={user.role} />
      <InvalidFilterNotice aviso={params.aviso} />
      {movida === '1' && (
        <p className="notice success" role="status">
          Chamado movido para a outra equipe. Ele voltou como novo na fila dela.
        </p>
      )}
      {!employee && (
        <>
          <HistoryTabs
            path="/chamados"
            params={params}
            active="abertos"
            label="Visualização dos chamados"
          />
          <nav className="tabs" aria-label="Filtrar chamados">
            {[
              ['todos', 'Todos'],
              ['novos', 'Novos na fila'],
              ['meus', 'Meus atendimentos'],
              ['aguardando', 'Aguardando'],
            ].map(([key, label]) => (
              <Link
                key={key}
                href={`/chamados?${queryString(params, { filtro: key, pagina: '' })}`}
                className={filter === key ? 'active' : ''}
                aria-current={filter === key ? 'page' : undefined}
              >
                {label}
              </Link>
            ))}
          </nav>
          <AutoApplyForm className="panel auto-apply-form queue-filter-bar" path="/chamados">
            <input type="hidden" name="filtro" value={filter} />
            <UrlSyncedFields serverQuery={serverQuery}>
              <div className="field queue-search">
                <label htmlFor="q">Buscar chamado</label>
                <input
                  id="q"
                  name="q"
                  type="search"
                  maxLength={200}
                  placeholder="Número, solicitante ou descrição"
                  defaultValue={fields.q}
                />
              </div>
            </UrlSyncedFields>
            <FilterDrawer
              activeCount={additionalFilterCount}
              resultCount={total}
              resultLabel={{ one: 'chamado', many: 'chamados' }}
              clearHref={`/chamados${clearQuery ? `?${clearQuery}` : ''}`}
            >
              <UrlSyncedFields serverQuery={serverQuery}>
                <div className="drawer-filter-fields">
                  {user.role === 'ADMIN' && (
                    <div className="field">
                      <label htmlFor="teamId">Equipe</label>
                      <select id="teamId" name="teamId" defaultValue={fields.teamId}>
                        <option value="">Todas</option>
                        {teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <LocationFilter
                    companies={companies}
                    company={fields.companyId}
                    unit={fields.unitId}
                    companyName="companyId"
                    unitName="unitId"
                  />
                  <div className="field">
                    <label htmlFor="categoryId">Categoria</label>
                    <select id="categoryId" name="categoryId" defaultValue={fields.categoryId}>
                      <option value="">Todas</option>
                      <option value="none">Sem categoria</option>
                      {options![0].map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="departmentId">Setor</label>
                    <select
                      id="departmentId"
                      name="departmentId"
                      defaultValue={fields.departmentId}
                    >
                      <option value="">Todos</option>
                      {options![1].map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="impact">Impacto</label>
                    <select id="impact" name="impact" defaultValue={fields.impact}>
                      <option value="">Todos</option>
                      {Object.entries(impactLabels).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="complexity">Complexidade</label>
                    <select id="complexity" name="complexity" defaultValue={fields.complexity}>
                      <option value="">Todas</option>
                      <option value="none">Não classificada</option>
                      {Object.entries(complexityLabels).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </UrlSyncedFields>
            </FilterDrawer>
          </AutoApplyForm>
          <ActiveFilterChips chips={chips} />
        </>
      )}
      <section className="panel list-panel">
        <div className="section-heading">
          <h2>
            {total} {total === 1 ? 'chamado' : 'chamados'}
          </h2>
          <span className="muted small">
            {!employee && filter === 'novos' ? 'Mais antigos primeiro' : 'Mais recentes primeiro'}
          </span>
        </div>
        <TicketList tickets={tickets} employee={employee} />
      </section>
      <Pagination path="/chamados" params={params} page={page} total={total} />
    </>
  );
}

function TicketsHeading({ role }: { role: Role }) {
  const employee = isRequesterRole(role);
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">ACOMPANHAMENTO</span>
        <h1>{employee ? 'Meus chamados' : 'Chamados'}</h1>
        <p>
          {employee
            ? 'Veja como está cada solicitação.'
            : 'Uma fila organizada, um próximo passo claro.'}
        </p>
      </div>
      {role === 'ADMIN' ? (
        <div className="ticket-entry-actions">
          <Link href="/atendimento-rapido" className="button primary">
            <Plus size={18} /> Atendimento rápido
          </Link>
          <Link href="/chamados/novo" className="button secondary">
            <Plus size={18} /> Abrir chamado
          </Link>
        </div>
      ) : (
        <Link href={employee ? '/chamados/novo' : '/atendimento-rapido'} className="button primary">
          <Plus size={18} />
          {employee ? 'Abrir chamado' : 'Atendimento rápido'}
        </Link>
      )}
    </div>
  );
}
