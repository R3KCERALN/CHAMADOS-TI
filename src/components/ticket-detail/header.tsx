import { AlertTriangle } from 'lucide-react';
import { Status } from '@/components/tickets';
import { formatDate, ticketNumber } from '@/lib/labels';
import { urgencyOf } from '@/lib/ticket-tone';
import type { TicketDetail } from './types';

export function TicketHeader({
  ticket,
}: {
  ticket: Pick<
    TicketDetail,
    | 'number'
    | 'origin'
    | 'team'
    | 'description'
    | 'createdAt'
    | 'status'
    | 'confirmationStatus'
    | 'impact'
    | 'assignee'
  >;
}) {
  const urgency = urgencyOf(ticket.impact, ticket.status);
  return (
    <div className="page-heading ticket-header">
      <div>
        <span className="eyebrow">
          {ticketNumber(ticket.number)} <span className="separator">/</span>{' '}
          {ticket.origin === 'ATENDIMENTO_RAPIDO' ? 'ATENDIMENTO RÁPIDO' : 'CHAMADO'}{' '}
          <span className="separator">/</span> EQUIPE {ticket.team.name.toUpperCase()}
        </span>
        <div className="ticket-header-badges">
          <Status status={ticket.status} confirmation={ticket.confirmationStatus} />
          <span
            className="ticket-header-urgency"
            data-urgency={urgency.level}
            data-tinted={urgency.tinted ? 'true' : undefined}
          >
            <span className="sr-only">{urgency.srLabel}</span>
            {urgency.label && (
              <>
                <AlertTriangle size={16} aria-hidden="true" />
                <span aria-hidden="true">{urgency.label}</span>
              </>
            )}
          </span>
        </div>
        <h1>{ticket.description}</h1>
        <p>{ticket.assignee ? `Com ${ticket.assignee.name}` : 'Aguardando um técnico'}</p>
        <p>Aberto em {formatDate(ticket.createdAt)}</p>
      </div>
    </div>
  );
}
