import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Plus } from 'lucide-react';
import { requireWorkOrdersPage, workOrderTechnicians } from './access';
import { listWorkOrders } from '@/lib/work-orders';
import {
  canOpenWorkOrder,
  parseWorkOrdersQuery,
  workOrderStatusLabels,
} from '@/lib/work-orders-ui';
import { AppError } from '@/lib/errors';
import { formatDate } from '@/lib/labels';
import { WorkOrderStatusBadge } from '@/components/work-orders/status';
import { Pagination } from '@/components/pagination';
import type { SearchParams } from '@/lib/period';

export default async function WorkOrdersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await requireWorkOrdersPage();
  const filters = parseWorkOrdersQuery(await searchParams);
  const [result, technicians] = await Promise.all([
    listWorkOrders(viewer.id, {
      status: filters.status,
      assigneeId: filters.assigneeId,
      page: filters.page,
    }).catch((error) => {
      if (error instanceof AppError && error.status === 404) notFound();
      throw error;
    }),
    workOrderTechnicians(viewer.organizationId, true),
  ]);
  return (
    <div className="work-order-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">MANUTENÇÃO DE PRODUTOS</span>
          <h1>Ordens de serviço</h1>
          <p>Acompanhe a avaliação, a manutenção e a conclusão dos atendimentos.</p>
        </div>
        {canOpenWorkOrder(viewer) && (
          <Link href="/os/novo" className="button primary">
            <Plus size={18} aria-hidden="true" />
            Abrir OS
          </Link>
        )}
      </div>
      <form className="filters" method="get" action="/os">
        <div className="field">
          <label htmlFor="os-status">Status</label>
          <select id="os-status" name="status" defaultValue={filters.status || ''}>
            <option value="">Todos</option>
            {Object.entries(workOrderStatusLabels).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="os-assignee">Técnico</label>
          <select id="os-assignee" name="assigneeId" defaultValue={filters.assigneeId || ''}>
            <option value="">Todos</option>
            {technicians.map((tech) => (
              <option value={tech.id} key={tech.id}>
                {tech.name}
                {tech.active ? '' : ' (inativo)'}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="button secondary">
          Filtrar
        </button>
      </form>
      {result.items.length ? (
        <div className="stock-grid">
          {result.items.map((order) => (
            <article key={order.id} className="panel padded form-stack work-order-text">
              <div>
                <WorkOrderStatusBadge status={order.status} />
              </div>
              <div>
                <h2>{order.productType}</h2>
                <p>
                  {order.productBrand} · {order.productModel}
                </p>
                <p>Cliente: {order.customerName || 'Dados pessoais removidos'}</p>
                <p>Técnico: {order.assignee.name}</p>
                {viewer.role === 'TI' &&
                  order.assigneeId === viewer.id &&
                  order.status !== 'CONCLUIDA' && (
                    <p>Prioridade na minha fila: {order.priorityPosition}</p>
                  )}
                <time className="muted small" dateTime={order.createdAt.toISOString()}>
                  {formatDate(order.createdAt)}
                </time>
              </div>
              <Link
                className="button secondary"
                href={`/os/${order.id}`}
                aria-label={`Ver OS de ${order.productType} ${order.productModel}`}
              >
                Ver OS
              </Link>
            </article>
          ))}
        </div>
      ) : (
        <section className="panel padded empty">
          <h2>Nenhuma OS encontrada</h2>
          <p>Altere os filtros ou aguarde um novo atendimento.</p>
        </section>
      )}
      <Pagination
        path="/os"
        page={result.page}
        total={result.total}
        params={{ status: filters.status, assigneeId: filters.assigneeId }}
      />
    </div>
  );
}
