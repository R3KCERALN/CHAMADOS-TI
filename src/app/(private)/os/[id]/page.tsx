import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Paperclip } from 'lucide-react';
import { requireWorkOrdersPage, workOrderTechnicians } from '../access';
import { getWorkOrder } from '@/lib/work-orders';
import {
  parseWorkOrdersQuery,
  workOrderActions,
  workOrderEventSummary,
} from '@/lib/work-orders-ui';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { formatDate } from '@/lib/labels';
import { WorkOrderStatusBadge } from '@/components/work-orders/status';
import {
  WorkOrderStageActions,
  WorkOrderReassignment,
} from '@/components/work-orders/stage-actions';
import { WorkOrderPriorityControls } from '@/components/work-orders/priority-controls';
import { Pagination } from '@/components/pagination';
import type { SearchParams } from '@/lib/period';

export default async function WorkOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await requireWorkOrdersPage();
  const { id } = await params;
  const search = await searchParams;
  const { eventsPage } = parseWorkOrdersQuery(search);
  const order = await getWorkOrder(viewer.id, id, eventsPage).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const actions = workOrderActions(viewer, order);
  const [technicians, queueSize] = await Promise.all([
    actions.includes('reassign') ? workOrderTechnicians(viewer.organizationId) : [],
    actions.includes('priority')
      ? db.workOrder.count({
          where: {
            organizationId: viewer.organizationId,
            assigneeId: viewer.id,
            status: { not: 'CONCLUIDA' },
          },
        })
      : 0,
  ]);
  return (
    <div className="narrow work-order-page form-stack">
      <Link href="/os" className="back-link">
        <ArrowLeft size={17} aria-hidden="true" />
        Voltar às OS
      </Link>
      <div className="page-heading">
        <div>
          <span className="eyebrow">MANUTENÇÃO DE PRODUTOS</span>
          <h1>Ordem de serviço</h1>
          <p>Aberta em {formatDate(order.createdAt)}</p>
        </div>
        <WorkOrderStatusBadge status={order.status} />
      </div>
      {search.criado === '1' && (
        <p className="notice success" role="status">
          OS registrada com sucesso.
        </p>
      )}
      <section className="panel padded work-order-text">
        <h2>{order.productType}</h2>
        <div className="ticket-facts">
          <div>
            <span>Marca</span>
            <strong>{order.productBrand}</strong>
          </div>
          <div>
            <span>Modelo</span>
            <strong>{order.productModel}</strong>
          </div>
          <div>
            <span>Número de série</span>
            <strong>{order.serialNumber || 'Não informado'}</strong>
          </div>
          <div>
            <span>Técnico responsável</span>
            <strong>{order.assignee.name}</strong>
          </div>
          {order.status !== 'CONCLUIDA' && (
            <div>
              <span>Posição na fila do técnico</span>
              <strong>{order.priorityPosition}</strong>
            </div>
          )}
          <div>
            <span>Aberta por</span>
            <strong>{order.openedBy.name}</strong>
          </div>
          <div>
            <span>Última atualização</span>
            <strong>{formatDate(order.updatedAt)}</strong>
          </div>
          {order.concludedAt && (
            <div>
              <span>Concluída em</span>
              <strong>{formatDate(order.concludedAt)}</strong>
            </div>
          )}
        </div>
      </section>
      <section className="panel padded work-order-text">
        <h2>Cliente</h2>
        {order.personalDataPurgedAt ? (
          <p className="muted">
            Dados pessoais removidos em {formatDate(order.personalDataPurgedAt)}.
          </p>
        ) : (
          <div className="ticket-facts">
            <div>
              <span>Nome</span>
              <strong>{order.customerName || 'Não informado'}</strong>
            </div>
            <div>
              <span>Telefone</span>
              <strong>{order.customerPhone || 'Não informado'}</strong>
            </div>
          </div>
        )}
      </section>
      <section className="panel padded">
        <h2>Defeito relatado</h2>
        <p className="description">
          {order.reportedDefect ?? 'Texto removido pela retenção de dados.'}
        </p>
      </section>
      {order.assessment && (
        <section className="panel padded">
          <h2>Avaliação técnica</h2>
          <p className="description">{order.assessment}</p>
        </section>
      )}
      {order.conclusion && (
        <section className="panel padded">
          <h2>Relatório de conclusão</h2>
          <p className="description">{order.conclusion}</p>
        </section>
      )}
      <section className="panel padded work-order-text">
        <h2>Pedido</h2>
        {order.attachment ? (
          <>
            <p>
              {order.attachment.originalName || 'Pedido anexado'} ·{' '}
              {order.attachment.kind === 'PDF' ? 'PDF' : 'Imagem'} ·{' '}
              {new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(
                order.attachment.size / 1024,
              )}{' '}
              KB
            </p>
            <p className="muted small">Anexado em {formatDate(order.attachment.createdAt)}</p>
            <a href={`/api/os/${id}/anexo`} className="button secondary">
              <Paperclip size={18} aria-hidden="true" />
              {order.attachment.kind === 'PDF' ? 'Baixar pedido (PDF)' : 'Ver pedido (imagem)'}
            </a>
          </>
        ) : (
          <p className="muted">
            {order.personalDataPurgedAt
              ? 'Pedido removido após o prazo de retenção.'
              : 'Pedido indisponível.'}
          </p>
        )}
      </section>
      <WorkOrderStageActions id={id} actions={actions} assessment={order.assessment} />
      {actions.includes('priority') && (
        <WorkOrderPriorityControls id={id} position={order.priorityPosition} total={queueSize} />
      )}
      {actions.includes('reassign') && (
        <WorkOrderReassignment id={id} assigneeId={order.assigneeId} technicians={technicians} />
      )}
      <section className="panel padded">
        <h2>Histórico da OS</h2>
        <ol className="timeline">
          {order.events.map((event) => (
            <li key={event.id}>
              <span
                className={`timeline-dot${event.type === 'CONCLUIDA' ? ' completed' : ''}`}
                aria-hidden="true"
              />
              <div>
                <strong>{workOrderEventSummary(event)}</strong>
                <p>
                  {event.actor?.name || 'Rotina automática'} ·{' '}
                  <time dateTime={event.createdAt.toISOString()}>
                    {formatDate(event.createdAt)}
                  </time>
                </p>
              </div>
            </li>
          ))}
        </ol>
        <Pagination
          path={`/os/${id}`}
          page={order.eventsPage}
          total={order._count.events}
          size={20}
          params={{}}
          keyName="eventos"
        />
      </section>
    </div>
  );
}
