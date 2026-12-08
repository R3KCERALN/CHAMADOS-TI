import { MessageSquareText, Clock3, CheckCircle2 } from 'lucide-react';
import { formatDate, impactLabels, waitingLabels } from '@/lib/labels';
import type { Impact, WaitingReason } from '@/generated/prisma/client';

export function DescriptionPanel({
  impact,
  vehicleLabel,
  vehicleActive,
  description,
  waitingReason,
  waitingNote,
  resolvedAt,
  showConfirmationDeadline,
  confirmationDueAt,
}: {
  impact: Impact;
  vehicleLabel: string | null;
  vehicleActive: boolean | null;
  description: string;
  waitingReason: WaitingReason | null;
  waitingNote: string | null;
  resolvedAt: Date | null;
  showConfirmationDeadline: boolean;
  confirmationDueAt: Date | null;
}) {
  return (
    <section className="panel padded">
      <div className="section-title">
        <MessageSquareText size={19} />
        <h2>O que precisamos resolver</h2>
      </div>
      <p className="ticket-impact">
        <span>Impacto informado</span>
        <strong className={impact === 'BLOQUEADO' ? 'danger-text' : ''}>
          {impactLabels[impact]}
        </strong>
      </p>
      {vehicleLabel && (
        <p className="ticket-impact">
          Veículo: <strong>{vehicleLabel}</strong>
          {!vehicleActive && <span>(inativo)</span>}
        </p>
      )}
      <p className="description">{description}</p>
      {waitingReason && (
        <div className="waiting-note">
          <Clock3 size={18} />
          <div>
            <strong>Aguardando: {waitingLabels[waitingReason]}</strong>
            {waitingNote && <p>{waitingNote}</p>}
          </div>
        </div>
      )}
      {resolvedAt && (
        <p className="resolved-note">
          <CheckCircle2 size={18} />
          Resolvido em {formatDate(resolvedAt)}
          {showConfirmationDeadline && <> · confirmação até {formatDate(confirmationDueAt!)}</>}
        </p>
      )}
    </section>
  );
}
