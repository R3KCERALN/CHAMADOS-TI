import Link from 'next/link';
import { organizationLabels as labels } from '@/lib/organization-labels';
import { ArrowUpRight, Inbox, ChevronRight, CircleAlert, TriangleAlert } from 'lucide-react';
import { formatDate, ticketNumber } from '@/lib/labels';
import { resolvedLabel } from '@/lib/confirmation';
import { statusTone, urgencyOf } from '@/lib/ticket-tone';
import type { TicketStatus, Impact, TicketConfirmation } from '@/generated/prisma/client';
export function Status({
  status,
  confirmation,
}: {
  status: TicketStatus;
  confirmation?: TicketConfirmation | null;
}) {
  return (
    <span className={`status status-${status} status-tone-${statusTone(status, confirmation)}`}>
      <span />
      {resolvedLabel(status, confirmation)}
    </span>
  );
}
type TicketSummary = {
  id: string;
  number: number;
  description: string;
  impact: Impact;
  status: TicketStatus;
  confirmationStatus?: TicketConfirmation | null;
  createdAt: Date;
  requester: { name: string } | null;
  requesterName: string;
  company?: { displayName: string } | null;
  unit?: { name: string } | null;
  department: { name: string } | null;
  team?: { name: string } | null;
  assignee: { name: string } | null;
};
export function TicketList({
  tickets,
  employee = false,
}: {
  tickets: TicketSummary[];
  employee?: boolean;
}) {
  if (!tickets.length)
    return (
      <div className="empty">
        <span className="empty-icon">
          <Inbox size={28} />
        </span>
        <h3>Tudo em dia por aqui</h3>
        <p>Nenhum chamado nesta visualização.</p>
        {employee && (
          <Link href="/chamados/novo" className="text-link">
            Precisa de ajuda? Abra um chamado <ArrowUpRight size={16} />
          </Link>
        )}
      </div>
    );
  return (
    <div className="ticket-list">
      {tickets.map((ticket) => {
        const urgency = urgencyOf(ticket.impact, ticket.status);
        const UrgencyIcon = urgency.level === 'BLOQUEADO' ? CircleAlert : TriangleAlert;
        return (
          <Link
            className={`ticket-row${urgency.tinted ? ' ticket-row-urgent' : ''}`}
            data-urgency={urgency.level}
            data-tinted={urgency.tinted ? 'true' : undefined}
            href={`/chamados/${ticket.id}`}
            key={ticket.id}
          >
            <div className="ticket-row-heading">
              {urgency.tinted && (
                <span className="ticket-urgency">
                  <UrgencyIcon size={16} aria-hidden="true" />
                  <span aria-hidden="true">{urgency.label}</span>
                  <span className="sr-only">{urgency.srLabel}</span>
                </span>
              )}
              {urgency.level === 'BAIXO' && <span className="sr-only">{urgency.srLabel}</span>}
              <Status status={ticket.status} confirmation={ticket.confirmationStatus} />
            </div>
            <div className="ticket-main">
              <div className="ticket-eyebrow">
                <span>{ticketNumber(ticket.number)}</span>
                <span>{ticket.department?.name || 'Sem setor'}</span>
                {ticket.team && <span className="team-label">Equipe {ticket.team.name}</span>}
              </div>
              <div className="location-badge">
                {ticket.company?.displayName || labels.noCompany}
                {ticket.unit && ` · ${ticket.unit.name}`}
              </div>
              <h3>{ticket.description}</h3>
              <p>
                {employee
                  ? ticket.assignee
                    ? `Com ${ticket.assignee.name}`
                    : 'Aguardando um técnico'
                  : ticket.requesterName}{' '}
                <span>·</span> {formatDate(ticket.createdAt)}
              </p>
            </div>
            <ChevronRight size={18} className="row-chevron" aria-hidden="true" />
          </Link>
        );
      })}
    </div>
  );
}
