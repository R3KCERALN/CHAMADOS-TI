import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Plus } from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { listPurchaseRequests } from '@/lib/purchase-requests';
import { parsePurchaseListQuery, purchaseStatusLabels } from '@/lib/purchase-ui';
import { formatDate } from '@/lib/labels';
import { formatQuantity } from '@/lib/stock-labels';
import { Pagination } from '@/components/pagination';
import { PurchaseStatus } from '@/components/purchase/status';
import type { SearchParams } from '@/lib/period';

export default async function PurchaseRequestsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  if (!['TI', 'ADMIN'].includes(user.role)) notFound();
  const admin = user.role === 'ADMIN';
  const filters = parsePurchaseListQuery(await searchParams);
  const companyId = admin ? filters.companyId : undefined;
  const [result, companies] = await Promise.all([
    listPurchaseRequests(user.id, { ...filters, companyId }).catch((error) => {
      if (error instanceof AppError && error.status === 404) notFound();
      throw error;
    }),
    admin
      ? db.company.findMany({
          where: { organizationId: user.organizationId },
          select: { id: true, displayName: true, active: true },
          orderBy: { displayName: 'asc' },
        })
      : [],
  ]);
  const params: SearchParams = { status: filters.status, companyId };
  return (
    <div className="purchase-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">SOLICITAÇÕES DE MATERIAL</span>
          <h1>Pedidos</h1>
          <p>
            {admin
              ? 'Analise os pedidos e registre sua decisão.'
              : 'Acompanhe seus pedidos de material e a decisão do administrador.'}
          </p>
        </div>
        <Link href="/pedidos/novo" className="button primary">
          <Plus size={18} aria-hidden="true" /> Novo pedido
        </Link>
      </div>
      <form className="filters" action="/pedidos" method="get">
        <label htmlFor="purchase-status">
          Status
          <select id="purchase-status" name="status" defaultValue={filters.status || ''}>
            <option value="">Todos</option>
            {Object.entries(purchaseStatusLabels).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {admin && (
          <div className="field">
            <label htmlFor="purchase-company">Filial</label>
            <select id="purchase-company" name="companyId" defaultValue={companyId || ''}>
              <option value="">Todas</option>
              {companies.map((company) => (
                <option value={company.id} key={company.id}>
                  {company.displayName}
                  {company.active ? '' : ' (inativa)'}
                </option>
              ))}
            </select>
          </div>
        )}
        <button type="submit" className="button secondary">
          Filtrar
        </button>
      </form>
      {result.items.length ? (
        <div className="stock-grid">
          {result.items.map((request) => (
            <article className="panel padded form-stack" key={request.id}>
              <div>
                <PurchaseStatus status={request.status} />
              </div>
              <div className="purchase-text">
                <h2>{request.item}</h2>
                <p>
                  {formatQuantity(request.quantity)}
                  {request.measure ? ` ${request.measure}` : ''}
                </p>
                <p>
                  {request.company.displayName}
                  <br />
                  {request.usageLocation}
                </p>
                {admin && <p className="muted small">Solicitado por {request.requester.name}</p>}
                <time className="muted small" dateTime={request.createdAt.toISOString()}>
                  {formatDate(request.createdAt)}
                </time>
              </div>
              <Link
                href={`/pedidos/${request.id}`}
                className="button secondary"
                aria-label={`Ver pedido de ${request.item}`}
              >
                Ver pedido
              </Link>
            </article>
          ))}
        </div>
      ) : (
        <section className="panel padded empty">
          <h2>Nenhum pedido encontrado</h2>
          <p>
            {admin
              ? 'Os pedidos recebidos aparecerão aqui.'
              : 'Registre um novo pedido ou altere o filtro de status.'}
          </p>
        </section>
      )}
      <Pagination path="/pedidos" page={filters.page} total={result.total} params={params} />
    </div>
  );
}
