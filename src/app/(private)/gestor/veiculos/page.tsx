import { fleetEnabled } from '@/lib/teams';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { vehicleReport } from '@/lib/vehicle-analytics';
import { periodLabels, queryString, type SearchParams } from '@/lib/period';
import { resetInvalidFilters } from '@/lib/invalid-filters';
import { InvalidFilterNotice } from '@/components/invalid-filter-notice';
import { Pagination } from '@/components/pagination';

const situations = { ativos: 'Ativos', inativos: 'Inativos', todos: 'Todos' };
export default async function VehicleReportPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  if (!fleetEnabled()) notFound();
  if (!['ADMIN', 'GESTOR'].includes(user.role)) notFound();
  const params = await searchParams;
  const [data, companies] = await Promise.all([
    vehicleReport(user.id, params),
    db.company.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { displayName: 'asc' },
      select: { id: true, displayName: true, active: true },
    }),
  ]).catch((error) => resetInvalidFilters(error, params, '/gestor/veiculos'));
  const { filters } = data;
  return (
    <>
      <Link href="/gestor" className="back-link">
        ← Panorama
      </Link>
      <div className="page-heading">
        <div>
          <span className="eyebrow">GESTÃO · FROTA</span>
          <h1>Veículos</h1>
          <p>
            {filters.from} a {filters.to} · {filters.zone}
          </p>
        </div>
      </div>
      <InvalidFilterNotice aviso={params.aviso} />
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
        <label>
          Filial do veículo
          <select name="company" defaultValue={filters.company || ''}>
            <option value="">Todas</option>
            <option value="none">Sem filial</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
                {!c.active ? ' (inativa)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Situação
          <select name="situacao" defaultValue={filters.situacao}>
            {Object.entries(situations).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <button className="button primary">Filtrar</button>
      </form>
      <section className="panel table-scroll">
        <table>
          <thead>
            <tr>
              <th>Placa ou código</th>
              <th>Descrição</th>
              <th>Filial</th>
              <th>Situação</th>
              <th>Chamados no período</th>
              <th>Abertos agora</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((v) => (
              <tr key={v.id}>
                <td>
                  <Link
                    className="text-link"
                    href={`/gestor/veiculos/${v.id}?${queryString(params, { pagina: '' })}`}
                  >
                    {v.code}
                  </Link>
                </td>
                <td>{v.description}</td>
                <td>{v.companyName || 'Sem filial'}</td>
                <td>{v.active ? 'Ativo' : 'Inativo'}</td>
                <td>{v.periodTickets}</td>
                <td>{v.openTickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.rows.length && <p className="chart-empty">Nenhum veículo encontrado.</p>}
      </section>
      <Pagination
        path="/gestor/veiculos"
        params={params}
        page={data.page}
        total={data.total}
        size={50}
      />
      <p className="report-caption">
        Chamados contados pela data de abertura, para o veículo que têm agora. Abertos agora é a
        posição atual, sem corte de período. A filial é a do veículo.
      </p>
    </>
  );
}
