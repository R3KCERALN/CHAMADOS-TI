import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Paperclip } from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { AppError } from '@/lib/errors';
import { getPurchaseRequest } from '@/lib/purchase-requests';
import { formatDate, ticketNumber } from '@/lib/labels';
import { formatQuantity } from '@/lib/stock-labels';
import { PurchaseStatus } from '@/components/purchase/status';
import { PurchaseDecisionForm } from '@/components/purchase/decision-form';
import type { SearchParams } from '@/lib/period';

export default async function PurchaseRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  if (!['TI', 'ADMIN'].includes(user.role)) notFound();
  const { id } = await params;
  const request = await getPurchaseRequest(user.id, id).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const search = await searchParams;
  return (
    <div className="narrow purchase-page form-stack">
      <Link className="back-link" href="/pedidos">
        <ArrowLeft size={17} aria-hidden="true" /> Voltar aos pedidos
      </Link>
      <div className="page-heading">
        <div>
          <span className="eyebrow">SOLICITAÇÃO DE MATERIAL</span>
          <h1>Pedido de material</h1>
          <p>Registrado em {formatDate(request.createdAt)}</p>
        </div>
        <PurchaseStatus status={request.status} />
      </div>
      {search.criado === '1' && (
        <p className="notice success" role="status">
          Pedido registrado com sucesso. Acompanhe a decisão aqui.
        </p>
      )}
      {search.decidido === '1' && (
        <p className="notice success" role="status">
          Decisão registrada com sucesso.
        </p>
      )}
      <section className="panel padded purchase-text">
        <h2>{request.item}</h2>
        <div className="ticket-facts">
          <div>
            <span>Quantidade</span>
            <strong>{formatQuantity(request.quantity)}</strong>
          </div>
          <div>
            <span>Unidade de medida</span>
            <strong>{request.measure || 'Não informada'}</strong>
          </div>
          <div>
            <span>Filial</span>
            <strong>{request.company.displayName}</strong>
          </div>
          <div>
            <span>Unidade</span>
            <strong>{request.unit?.name || 'Não informada'}</strong>
          </div>
          <div>
            <span>Local de uso</span>
            <strong>{request.usageLocation}</strong>
          </div>
          <div>
            <span>Solicitado por</span>
            <strong>{request.requester.name}</strong>
          </div>
          <div>
            <span>Equipe na solicitação</span>
            <strong>{request.requesterTeam?.name || 'Sem equipe (administrador)'}</strong>
          </div>
          <div>
            <span>Chamado relacionado</span>
            <strong>
              {request.ticket ? ticketNumber(request.ticket.number) : 'Não informado'}
            </strong>
          </div>
          <div>
            <span>Última atualização</span>
            <strong>{formatDate(request.updatedAt)}</strong>
          </div>
        </div>
      </section>
      <section className="panel padded">
        <h2>Motivo</h2>
        <p className="description">{request.reason}</p>
      </section>
      <section className="panel padded purchase-text">
        <h2>Orçamento</h2>
        {request.attachment ? (
          <>
            <p>
              {request.attachment.originalName || 'Orçamento anexado'} ·{' '}
              {new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(
                request.attachment.size / 1024,
              )}{' '}
              KB
            </p>
            <p className="muted small">Anexado em {formatDate(request.attachment.createdAt)}</p>
            <a className="button secondary" href={`/api/pedidos-compra/${id}/anexo`}>
              <Paperclip size={18} aria-hidden="true" />
              {request.attachment.kind === 'PDF'
                ? 'Baixar orçamento (PDF)'
                : 'Ver orçamento (imagem)'}
            </a>
          </>
        ) : (
          <p className="muted">Nenhum orçamento anexado.</p>
        )}
      </section>
      {request.status !== 'SOLICITADO' && (
        <section className="panel padded">
          <h2>Decisão</h2>
          <p>
            {request.decidedBy?.name}
            {request.decidedAt && ` · ${formatDate(request.decidedAt)}`}
          </p>
          <p className="description">{request.decisionNote || 'Sem observação.'}</p>
        </section>
      )}
      {user.role === 'ADMIN' && request.status === 'SOLICITADO' && <PurchaseDecisionForm id={id} />}
    </div>
  );
}
