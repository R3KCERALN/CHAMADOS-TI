import { UserRound } from 'lucide-react';
import { organizationLabels as labels } from '@/lib/organization-labels';
import { formatCnpj } from '@/lib/cnpj';

export function ContextPanel({
  company,
  unit,
  teamName,
  openedByName,
  requesterName,
  requesterId,
  departmentName,
}: {
  company: { displayName: string; cnpj: string } | null;
  unit: { name: string } | null;
  teamName: string;
  openedByName: string | null;
  requesterName: string;
  requesterId: string | null;
  departmentName: string | null;
}) {
  return (
    <section className="panel padded ticket-context">
      <div className="section-title">
        <UserRound size={19} />
        <h2>Contexto do chamado</h2>
      </div>
      <div className="ticket-facts">
        <div>
          <span>{labels.company}</span>
          <strong>
            {company?.displayName || labels.noCompany}
            {unit && ` · ${unit.name}`}
          </strong>
          {company && <small>CNPJ {formatCnpj(company.cnpj)}</small>}
        </div>
        <div>
          <span>Equipe</span>
          <strong>{teamName}</strong>
        </div>
        <div>
          <span>Registrado por</span>
          <strong>{openedByName || 'Não registrado (legado)'}</strong>
        </div>
        <div>
          <span>Solicitante</span>
          <strong>{requesterName}</strong>
          {!requesterId && <small>Solicitante informado manualmente</small>}
        </div>
        <div>
          <span>Setor na abertura</span>
          <strong>{departmentName || 'Sem setor'}</strong>
        </div>
      </div>
    </section>
  );
}
