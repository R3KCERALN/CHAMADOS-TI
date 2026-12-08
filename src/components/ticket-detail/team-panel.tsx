import { UserRound } from 'lucide-react';
import { formatDate } from '@/lib/labels';

export function TeamPanel({
  assigneeName,
  startedAt,
  participants,
}: {
  assigneeName: string | null;
  startedAt: Date | null;
  participants: { userId: string; user: { name: string; active: boolean } }[];
}) {
  return (
    <section className="panel padded">
      <div className="section-title">
        <UserRound size={19} />
        <h2>Equipe de atendimento</h2>
      </div>
      <span className="eyebrow">RESPONSÁVEL PRINCIPAL</span>
      <p className="assignee-name">{assigneeName || 'Aguardando atribuição'}</p>
      {startedAt && <p className="muted small">Iniciado em {formatDate(startedAt)}</p>}
      <div className="support-block">
        <span className="eyebrow">TÉCNICOS DE APOIO</span>
        {participants.length ? (
          participants.map((participant) => (
            <div className="support-person" key={participant.userId}>
              <span>
                {participant.user.name}
                {!participant.user.active && <small> (inativo)</small>}
              </span>
            </div>
          ))
        ) : (
          <p className="muted small">Nenhum técnico de apoio.</p>
        )}
      </div>
    </section>
  );
}
