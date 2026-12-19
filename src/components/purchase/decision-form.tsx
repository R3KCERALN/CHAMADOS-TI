import { ActionForm, Submit } from '@/components/form';
import { purchaseDecisionAction } from '@/app/(private)/pedidos/actions';

export function PurchaseDecisionForm({ id }: { id: string }) {
  return (
    <section className="panel padded form-stack">
      <h2>Analisar pedido</h2>
      <ActionForm action={purchaseDecisionAction}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="APROVADO" />
        <div className="field">
          <label htmlFor="approval-note">Observação da aprovação (opcional)</label>
          <textarea id="approval-note" name="note" rows={3} maxLength={500} />
        </div>
        <Submit className="button primary button-large">Aprovar pedido</Submit>
      </ActionForm>
      <details className="action-details">
        <summary className="button secondary">Negar pedido</summary>
        <ActionForm action={purchaseDecisionAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="decision" value="NEGADO" />
          <div className="field">
            <label htmlFor="denial-note">Motivo da negativa</label>
            <textarea
              id="denial-note"
              name="note"
              required
              minLength={3}
              maxLength={500}
              rows={3}
              aria-describedby="denial-hint"
            />
            <p id="denial-hint" className="field-hint">
              Explique a negativa, de 3 a 500 caracteres.
            </p>
          </div>
          <Submit className="button danger button-large">Confirmar negativa</Submit>
        </ActionForm>
      </details>
    </section>
  );
}
