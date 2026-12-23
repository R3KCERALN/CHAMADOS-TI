import { ActionForm, Submit } from '@/components/form';
import { workOrderAction } from '@/app/(private)/os/actions';
import type { WorkOrderAction } from '@/lib/work-orders-ui';

function Hidden({ id, intent }: { id: string; intent: WorkOrderAction }) {
  return (
    <>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}

export function WorkOrderStageActions({
  id,
  actions,
  assessment,
}: {
  id: string;
  actions: WorkOrderAction[];
  assessment: string | null;
}) {
  const simple = [
    ['startAssessment', 'Iniciar avaliação'],
    ['moveToMaintenance', 'Iniciar manutenção'],
    ['moveToVisit', 'Enviar para visita técnica'],
    ['backToMaintenance', 'Voltar à manutenção'],
  ] as const;
  const hasStageActions = actions.some((action) => action !== 'priority' && action !== 'reassign');
  if (!hasStageActions) return null;
  return (
    <section className="panel padded form-stack">
      <h2>Atendimento da OS</h2>
      {actions.includes('registerAssessment') && (
        <ActionForm action={workOrderAction}>
          <Hidden id={id} intent="registerAssessment" />
          <div className="field">
            <label htmlFor="assessment">Avaliação técnica</label>
            <textarea
              id="assessment"
              name="assessment"
              required
              minLength={10}
              maxLength={1000}
              rows={4}
              defaultValue={assessment || ''}
              aria-describedby="assessment-hint"
            />
            <p id="assessment-hint" className="field-hint">
              Registre a avaliação antes de iniciar a manutenção, de 10 a 1000 caracteres.
            </p>
          </div>
          <Submit className="button secondary button-large">Registrar avaliação</Submit>
        </ActionForm>
      )}
      {simple
        .filter(([intent]) => actions.includes(intent))
        .map(([intent, label]) => (
          <ActionForm key={intent} action={workOrderAction}>
            <Hidden id={id} intent={intent} />
            <Submit className="button primary button-large">{label}</Submit>
          </ActionForm>
        ))}
      {actions.includes('conclude') && (
        <ActionForm action={workOrderAction}>
          <Hidden id={id} intent="conclude" />
          <div className="field">
            <label htmlFor="conclusion">Relatório de conclusão</label>
            <textarea
              id="conclusion"
              name="conclusion"
              required
              minLength={10}
              maxLength={1000}
              rows={4}
              aria-describedby="conclusion-hint"
            />
            <p id="conclusion-hint" className="field-hint">
              Conte o que foi feito, de 10 a 1000 caracteres. A conclusão encerra o atendimento.
            </p>
          </div>
          <Submit className="button primary button-large">Concluir OS</Submit>
        </ActionForm>
      )}
    </section>
  );
}

export function WorkOrderReassignment({
  id,
  assigneeId,
  technicians,
}: {
  id: string;
  assigneeId: string;
  technicians: { id: string; name: string }[];
}) {
  return (
    <section className="panel padded">
      <h2>Trocar técnico responsável</h2>
      {technicians.length ? (
        <ActionForm action={workOrderAction}>
          <Hidden id={id} intent="reassign" />
          <div className="field">
            <label htmlFor="newAssigneeId">Técnico responsável</label>
            <select
              id="newAssigneeId"
              name="assigneeId"
              required
              defaultValue={technicians.some((tech) => tech.id === assigneeId) ? assigneeId : ''}
            >
              <option value="" disabled>
                Selecione um técnico da Manutenção
              </option>
              {technicians.map((tech) => (
                <option value={tech.id} key={tech.id}>
                  {tech.name}
                </option>
              ))}
            </select>
          </div>
          <Submit className="button secondary button-large">Salvar responsável</Submit>
        </ActionForm>
      ) : (
        <p className="notice">Nenhum técnico ativo da Manutenção disponível.</p>
      )}
    </section>
  );
}
