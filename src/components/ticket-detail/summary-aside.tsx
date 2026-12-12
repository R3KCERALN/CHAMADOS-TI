import { organizationLabels } from '@/lib/organization-labels';

export function SummaryAside({
  assigneeName,
  participants,
  companyName,
  unitName,
  requesterName,
  teamName,
}: {
  assigneeName: string | null;
  participants: { userId: string; user: { name: string; active: boolean } }[];
  companyName: string | null;
  unitName: string | null;
  requesterName: string;
  teamName: string;
}) {
  return (
    <aside className="panel padded ticket-summary" aria-label="Resumo do chamado">
      <h2>Resumo do chamado</h2>
      <dl>
        <dt>Responsável principal</dt>
        <dd>{assigneeName || 'Aguardando atribuição'}</dd>
        <dt>Técnicos de apoio</dt>
        <dd>
          {participants.length
            ? participants.map((p) => (
                <p key={p.userId}>
                  {p.user.name}
                  {!p.user.active && ' (inativo)'}
                </p>
              ))
            : 'Nenhum técnico de apoio.'}
        </dd>
        <dt>{organizationLabels.company}</dt>
        <dd>
          {companyName || organizationLabels.noCompany}
          {unitName && ` · ${unitName}`}
        </dd>
        <dt>Solicitante</dt>
        <dd>{requesterName}</dd>
        <dt>Equipe</dt>
        <dd>{teamName}</dd>
      </dl>
    </aside>
  );
}
