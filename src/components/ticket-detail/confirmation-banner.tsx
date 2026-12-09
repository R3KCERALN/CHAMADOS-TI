import { ticketAction } from '@/app/actions';
import { ActionForm, FieldError, Submit } from '@/components/form';
import { Hidden } from './hidden';

export function ConfirmationBanner({ id, daysLeft }: { id: string; daysLeft: number }) {
  return (
    <section className="notice confirmation-banner" aria-labelledby="confirmation-title">
      <p id="confirmation-title">
        <strong>O técnico marcou como resolvido.</strong> Confira se está funcionando. Se não
        responder, fecha sozinho em {daysLeft} {daysLeft === 1 ? 'dia' : 'dias'}.
      </p>
      <div className="confirmation-actions">
        <ActionForm action={ticketAction}>
          <Hidden id={id} intent="confirm" />
          <Submit className="button primary button-large">Resolveu</Submit>
        </ActionForm>
        <details className="action-details">
          <summary className="button danger">Continua com problema</summary>
          <ActionForm action={ticketAction}>
            <Hidden id={id} intent="reject" />
            <div className="field">
              <label htmlFor="reject-reason">O que continua errado?</label>
              <textarea
                id="reject-reason"
                name="reason"
                rows={3}
                minLength={3}
                maxLength={1000}
                required
                aria-describedby="reason-error"
              />
              <FieldError name="reason" id="reason-error" />
            </div>
            <Submit className="button secondary">Enviar</Submit>
          </ActionForm>
        </details>
      </div>
    </section>
  );
}
