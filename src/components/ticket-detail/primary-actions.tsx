import Link from 'next/link';
import { tabHref } from '@/lib/ticket-tabs';
import { ticketAction } from '@/app/actions';
import { ActionForm, FieldError, Submit } from '@/components/form';
import { Hidden } from './hidden';
import { CONFIRMATION_DAYS } from '@/lib/confirmation';
import { RESOLUTION_NOTE_MIN } from '@/lib/validation';
import { waitingLabels, complexityLabels } from '@/lib/labels';
import type { TicketStatus, Complexity } from '@/generated/prisma/client';

export function PrimaryActions({
  id,
  status,
  editable,
  complexity,
  willConfirm,
  needsVehicle,
}: {
  id: string;
  status: TicketStatus;
  editable: boolean;
  complexity: Complexity | null;
  willConfirm: boolean;
  needsVehicle: boolean;
}) {
  const resolutionForm = (
    <>
      {needsVehicle && (
        <p className="notice" role="status">
          Este chamado da Frota precisa de um veículo antes de ser resolvido.{' '}
          <Link href={tabHref(id, 'detalhes')}>Informar veículo</Link>
        </p>
      )}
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
    </>
  );
  return (
    <section className="panel padded primary-actions">
      {editable && status === 'EM_ATENDIMENTO' && (
        <details className="action-details">
          <summary className="button secondary">Colocar em aguardando</summary>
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
      {editable &&
        (status === 'EM_ATENDIMENTO' ? (
          <section
            id="resolver"
            className="resolution-block resolution-open"
            aria-label="Resolução do chamado"
          >
            <h2>Resolução do chamado</h2>
            {resolutionForm}
          </section>
        ) : (
          <details id="resolver" className="action-details resolution-block">
            <summary className="resolve-summary button secondary">Resolver chamado</summary>
            {resolutionForm}
          </details>
        ))}
    </section>
  );
}
