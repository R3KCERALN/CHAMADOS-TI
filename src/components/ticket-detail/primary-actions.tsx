import { ticketAction } from '@/app/actions';
import { ActionForm, FieldError, Submit } from '@/components/form';
import { Hidden } from './hidden';
import { ArrowRightLeft, CheckCircle2 } from 'lucide-react';
import { CONFIRMATION_DAYS } from '@/lib/confirmation';
import { RESOLUTION_NOTE_MIN } from '@/lib/validation';
import { waitingLabels, complexityLabels } from '@/lib/labels';
import type { TicketStatus, Complexity } from '@/generated/prisma/client';

export function PrimaryActions({
  id,
  status,
  canClaim,
  editable,
  complexity,
  willConfirm,
  technicians,
  moveTargets,
  isFleet,
}: {
  id: string;
  status: TicketStatus;
  canClaim: boolean;
  editable: boolean;
  complexity: Complexity | null;
  willConfirm: boolean;
  technicians: { id: string; name: string }[];
  moveTargets: { id: string; name: string }[];
  isFleet: boolean;
}) {
  return (
    <section className="panel padded primary-actions">
      <div className="section-title">
        <ArrowRightLeft size={19} />
        <h2>Próximo passo</h2>
      </div>
      {status === 'NOVO' && canClaim && (
        <ActionForm action={ticketAction}>
          <Hidden id={id} intent="claim" />
          <Submit className="button primary button-large">Assumir chamado</Submit>
        </ActionForm>
      )}
      {editable && status === 'AGUARDANDO' && (
        <ActionForm action={ticketAction}>
          <Hidden id={id} intent="status" />
          <input type="hidden" name="status" value="EM_ATENDIMENTO" />
          <Submit className="button primary button-large">Retomar atendimento</Submit>
        </ActionForm>
      )}
      {editable && status === 'EM_ATENDIMENTO' && (
        <details className="action-details">
          <summary>Colocar em aguardando</summary>
          <ActionForm action={ticketAction}>
            <Hidden id={id} intent="status" />
            <input type="hidden" name="status" value="AGUARDANDO" />
            <div className="field">
              <label htmlFor="waitingReason">Motivo da espera</label>
              <select id="waitingReason" name="waitingReason" required defaultValue="">
                <option value="" disabled>
                  Selecione o motivo
                </option>
                {Object.entries(waitingLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="waiting-note">Detalhes da espera</label>
              <textarea
                id="waiting-note"
                name="note"
                rows={2}
                maxLength={1000}
                placeholder="Obrigatório para outro motivo"
              />
            </div>
            <Submit className="button secondary">Confirmar espera</Submit>
          </ActionForm>
        </details>
      )}
      {editable && (
        <>
          <details className="action-details">
            <summary className="resolve-summary button primary button-large">
              <CheckCircle2 size={17} />
              Resolver chamado
            </summary>
            <ActionForm action={ticketAction}>
              <Hidden id={id} intent="status" />
              <input type="hidden" name="status" value="RESOLVIDO" />
              <div className="field">
                <label htmlFor="resolution-complexity">Complexidade operacional</label>
                <select
                  id="resolution-complexity"
                  name="complexity"
                  required
                  defaultValue={complexity || ''}
                  aria-describedby="resolution-complexity-error"
                >
                  <option value="" disabled>
                    Selecione a complexidade
                  </option>
                  {Object.entries(complexityLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                <FieldError name="complexity" id="resolution-complexity-error" />
              </div>
              <div className="field">
                <label htmlFor="resolution">Relatório da resolução</label>
                <textarea
                  id="resolution"
                  name="note"
                  rows={3}
                  required
                  minLength={RESOLUTION_NOTE_MIN}
                  maxLength={1000}
                  aria-describedby="resolution-hint resolution-error"
                />
                <FieldError name="note" id="resolution-error" />
                <p id="resolution-hint" className="muted small">
                  Conte o que foi feito, com pelo menos {RESOLUTION_NOTE_MIN} caracteres.
                </p>
              </div>
              <p className="muted small">
                {willConfirm
                  ? `O solicitante será avisado e terá ${CONFIRMATION_DAYS} dias para confirmar.`
                  : 'Este chamado será encerrado direto, sem confirmação do solicitante.'}
              </p>
              <Submit className="button primary button-large">Confirmar resolução</Submit>
            </ActionForm>
          </details>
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
        </>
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
    </section>
  );
}
