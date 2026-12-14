import { fleetEnabled } from '@/lib/teams';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { vehicleHistory } from '@/lib/vehicle-analytics';
import { AppError } from '@/lib/errors';
import { formatDate, statusLabels, ticketNumber } from '@/lib/labels';
import { formatDuration } from '@/lib/analytics-service';
import { periodLabels, queryString, type SearchParams } from '@/lib/period';
import { resetInvalidFilters } from '@/lib/invalid-filters';
import { InvalidFilterNotice } from '@/components/invalid-filter-notice';
import { Pagination } from '@/components/pagination';

export default async function VehicleHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  if (!fleetEnabled()) notFound();
  if (!['ADMIN', 'GESTOR'].includes(user.role)) notFound();
  const { id } = await params;
  const query = await searchParams;
  const data = await vehicleHistory(user.id, id, query).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    return resetInvalidFilters(error, query, `/gestor/veiculos/${id}`);
  });
  const { filters, vehicle } = data;
  // GESTOR has no operational ticket detail, so only ADMIN gets a link.
  const canOpenTicket = user.role === 'ADMIN';
  return (
    <>
      <Link className="back-link" href={`/gestor/veiculos?${queryString(query, { pagina: '' })}`}>
        ← Veículos
      </Link>
      <div className="page-heading">
        <div>
          <span className="eyebrow">GESTÃO · FROTA</span>
          <h1>
            {vehicle.code} · {vehicle.description}
          </h1>
          <p>
            {vehicle.company?.displayName || 'Sem filial'} · {vehicle.active ? 'Ativo' : 'Inativo'}{' '}
            · {filters.from} a {filters.to} · {filters.zone}
          </p>
        </div>
      </div>
      <InvalidFilterNotice aviso={query.aviso} />
      <form className="filters">
        <label>
          Período
          <select name="periodo" defaultValue={filters.key}>
            {Object.entries(periodLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Início
          <input type="date" name="inicio" defaultValue={filters.from} />
        </label>
        <label>
          Fim
          <input type="date" name="fim" defaultValue={filters.to} />
        </label>
        <button className="button primary">Filtrar</button>
      </form>
      <section className="panel table-scroll">
        <table>
          <thead>
            <tr>
              <th>Chamado</th>
              <th>Abertura</th>
              <th>Categoria</th>
              <th>Situação</th>
              <th>Responsável final</th>
              <th>Tempo total</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.ticketId}>
                <td>
                  {canOpenTicket ? (
                    <Link className="text-link" href={`/chamados/${r.ticketId}`}>
                      {ticketNumber(r.number)}
                    </Link>
                  ) : (
                    ticketNumber(r.number)
                  )}
                </td>
                <td>{formatDate(r.createdAt)}</td>
                <td>{r.categoryName || 'Sem categoria'}</td>
                <td>{statusLabels[r.status as keyof typeof statusLabels] || r.status}</td>
                <td>{r.assigneeName || '—'}</td>
                <td>{formatDuration(r.totalMinutes == null ? null : r.totalMinutes * 60)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.rows.length && <p className="chart-empty">Nenhum chamado no período.</p>}
      </section>
      <Pagination
        path={`/gestor/veiculos/${id}`}
        params={query}
        page={data.page}
        total={data.total}
        size={50}
      />
      <p className="report-caption">
        Chamados abertos no período que estão neste veículo agora. Tempo total só para resolvidos.
      </p>
    </>
  );
}
