import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { teamOptions } from '@/lib/teams';
import { ReportForm } from '@/components/management/report-form';

export default async function ReportsPage() {
  const user = await requireUser();
  if (!['GESTOR', 'ADMIN'].includes(user.role)) notFound();
  const teams = await teamOptions(db, user.organizationId);
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">GESTÃO · RELATÓRIOS</span>
          <h1>Relatórios</h1>
          <p>Escolha o período e as informações. O PDF sai com o visual do modelo.</p>
        </div>
      </div>
      <ReportForm teams={teams} />
    </>
  );
}
