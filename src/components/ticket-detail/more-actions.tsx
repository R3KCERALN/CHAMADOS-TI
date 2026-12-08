import { ticketAction } from '@/app/actions';
import { ActionForm, Submit } from '@/components/form';
import { Hidden } from './hidden';
import { ChevronDown, Plus } from 'lucide-react';

export function MoreActions({
  id,
  editable,
  technicians,
  moveTargets,
  isFleet,
  participants,
  available,
}: {
  id: string;
  editable: boolean;
  technicians: { id: string; name: string }[];
  moveTargets: { id: string; name: string }[];
  isFleet: boolean;
  participants: { userId: string; user: { name: string; active: boolean } }[];
  available: { id: string; name: string; team: { name: string } | null }[];
}) {
  if (!editable && !moveTargets.length) return null;
  return (
    <details className="panel padded more-actions">
      <summary>
        Mais ações <ChevronDown size={18} aria-hidden="true" />
      </summary>
      {editable && (
        <details className="action-details">
          <summary>Transferir responsável</summary>
          <ActionForm action={ticketAction}>
            <Hidden id={id} intent="assign" />
            <div className="field">
              <label htmlFor="assign-user">Novo responsável principal</label>
              <select id="assign-user" name="userId" required defaultValue="">
                <option value="" disabled>
                  Selecione um técnico
                </option>
                {technicians.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <Submit className="button secondary">Transferir chamado</Submit>
          </ActionForm>
        </details>
      )}
      {moveTargets.length > 0 && (
        <details className="action-details">
          <summary>Mudar de equipe</summary>
          <ActionForm action={ticketAction}>
            <Hidden id={id} intent="team-move" />
            <div className="field">
              <label htmlFor="move-team">Nova equipe</label>
              <select id="move-team" name="teamId" required defaultValue="">
                <option value="" disabled>
                  Selecione a equipe
                </option>
                {moveTargets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <p className="muted small">
              O chamado volta como novo, sem responsável, para a equipe escolhida. A categoria
              técnica é limpa{isFleet ? ', o veículo é removido' : ''} e os técnicos de apoio
              continuam.
            </p>
            <Submit className="button secondary">Mover chamado</Submit>
          </ActionForm>
        </details>
      )}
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
    </details>
  );
}
