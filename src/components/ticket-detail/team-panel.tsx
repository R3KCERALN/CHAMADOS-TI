import { ticketAction } from '@/app/actions';
import { ActionForm, Submit } from '@/components/form';
import { Hidden } from './hidden';
import { UserRound, Plus } from 'lucide-react';
import { formatDate } from '@/lib/labels';

export function TeamPanel({
  id,
  assigneeName,
  startedAt,
  participants,
  editable,
  available,
}: {
  id: string;
  assigneeName: string | null;
  startedAt: Date | null;
  participants: { userId: string; user: { name: string; active: boolean } }[];
  editable: boolean;
  available: { id: string; name: string; team: { name: string } | null }[];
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
              {editable && (
                <ActionForm action={ticketAction} className="compact-form">
                  <Hidden id={id} intent="support-remove" />
                  <input type="hidden" name="userId" value={participant.userId} />
                  <Submit className="button subtle small-button">Remover</Submit>
                </ActionForm>
              )}
            </div>
          ))
        ) : (
          <p className="muted small">Nenhum técnico de apoio.</p>
        )}
      </div>
      {editable && (
        <ActionForm action={ticketAction}>
          <Hidden id={id} intent="support-add" />
          <div className="field">
            <label htmlFor="support-user">Adicionar apoio</label>
            <select id="support-user" name="userId" required defaultValue="">
              <option value="" disabled>
                Selecione um técnico
              </option>
              {available.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.team ? `${t.name} · ${t.team.name}` : t.name}
                </option>
              ))}
            </select>
          </div>
          <Submit className="button secondary">
            <Plus size={16} />
            Adicionar apoio
          </Submit>
        </ActionForm>
      )}
    </section>
  );
}
