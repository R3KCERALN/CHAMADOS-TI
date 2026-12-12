import { Clock3 } from 'lucide-react';
import { Pagination } from '@/components/pagination';
import {
  formatDate,
  eventLabels,
  statusLabels,
  waitingLabels,
  vehicleChangeLabel,
  complexityLabels,
} from '@/lib/labels';
import type { SearchParams } from '@/lib/period';
import type { HistoryEvent, TicketDetail } from './types';
// Team ids are stored in the event metadata; the names come from the organization's teams.
function teamMove(metadata: unknown, names: Map<string, string>) {
  if (!metadata || typeof metadata !== 'object') return null;
  const { previousTeamId, nextTeamId } = metadata as Record<string, unknown>;
  const name = (teamId: unknown) =>
    (typeof teamId === 'string' && names.get(teamId)) || 'outra equipe';
  return `de ${name(previousTeamId)} para ${name(nextTeamId)}`;
}

export function HistoryPanel({
  id,
  events,
  origin,
  teamNames,
  vehicleCodes,
  search,
  eventsPage,
  total,
}: {
  id: string;
  events: HistoryEvent[];
  origin: TicketDetail['origin'];
  teamNames: Map<string, string>;
  vehicleCodes: Map<string, string>;
  search: SearchParams;
  eventsPage: number;
  total: number;
}) {
  return (
    <section className="panel padded">
      <div className="section-title">
        <Clock3 size={19} />
        <h2>Histórico do chamado</h2>
      </div>
      <ol className="timeline">
        {events.map((event) => (
          <li key={event.id}>
            <span
              className={`timeline-dot ${
                ['RESOLVIDO', 'CONFIRMADO', 'CONFIRMADO_AUTOMATICO'].includes(event.type)
                  ? 'completed'
                  : ''
              }`}
            />
            <div>
              <strong>
                {event.type === 'CRIADO' && origin === 'ATENDIMENTO_RAPIDO'
                  ? `Atendimento rápido registrado por ${event.actor.name}`
                  : eventLabels[event.type]}
              </strong>
              {event.targetUser && <span className="event-target"> · {event.targetUser.name}</span>}
              <p>
                {event.actor.name} <span>·</span>{' '}
                <time dateTime={event.createdAt.toISOString()}>{formatDate(event.createdAt)}</time>
              </p>
              {event.type === 'EQUIPE_ALTERADA' && (
                <p className="event-detail">{teamMove(event.metadata, teamNames)}</p>
              )}
              {event.fromStatus && event.toStatus && event.fromStatus !== event.toStatus && (
                <p className="event-detail">
                  {statusLabels[event.fromStatus]} → {statusLabels[event.toStatus]}
                </p>
              )}
              {event.waitingReason && (
                <p className="event-detail">{waitingLabels[event.waitingReason]}</p>
              )}
              {event.type === 'VEICULO_ALTERADO' && (
                <p className="event-detail">{vehicleChangeLabel(event.metadata, vehicleCodes)}</p>
              )}
              {event.type === 'CATEGORIA_ALTERADA' && (
                <p className="event-detail">
                  {event.previousCategory?.name || 'Sem categoria'} →{' '}
                  {event.nextCategory?.name || 'Sem categoria'}
                </p>
              )}
              {event.type === 'COMPLEXIDADE_ALTERADA' && (
                <p className="event-detail">
                  {event.previousComplexity
                    ? complexityLabels[event.previousComplexity]
                    : 'Não classificada'}{' '}
                  →{' '}
                  {event.nextComplexity
                    ? complexityLabels[event.nextComplexity]
                    : 'Não classificada'}
                </p>
              )}
              {event.note && <p className="event-note">{event.note}</p>}
            </div>
          </li>
        ))}
      </ol>
      <Pagination
        path={`/chamados/${id}`}
        params={search}
        page={eventsPage}
        total={total}
        size={30}
        keyName="eventos"
      />
    </section>
  );
}
