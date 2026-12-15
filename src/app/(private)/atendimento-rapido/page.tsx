import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Zap } from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { locationOptions } from '@/lib/organization-service';
import { fleetEnabled, teamOptions } from '@/lib/teams';
import { vehicleOptions, vehicleLabel } from '@/lib/vehicle-service';
import { db } from '@/lib/db';
import { TicketForm } from '@/components/ticket-form';
import { RequesterPicker } from '@/components/requester-picker';
export default async function QuickPage() {
  const user = await requireUser();
  if (!['TI', 'ADMIN'].includes(user.role)) notFound();
  const [companies, teams, vehicles, ownTeam] = await Promise.all([
    locationOptions(user.id),
    user.role === 'ADMIN' ? teamOptions(db, user.organizationId) : [],
    fleetEnabled() ? vehicleOptions(user.id) : [],
    // O técnico atende pela própria equipe; se for a Frota, o veículo é obrigatório.
    user.role === 'TI' && user.teamId
      ? db.team.findFirst({
          where: { id: user.teamId, organizationId: user.organizationId },
          select: { key: true },
        })
      : null,
  ]);
  return (
    <div className="narrow">
      <Link className="back-link" href="/">
        <ArrowLeft size={17} />
        Voltar ao início
      </Link>
      <div className="page-heading">
        <div>
          <span className="eyebrow">
            <Zap size={14} /> REGISTRE. ATENDA. PRONTO.
          </span>
          <h1>Atendimento rápido</h1>
          <p>Transforme uma conversa em um atendimento registrado.</p>
        </div>
      </div>
      <section className="panel padded">
        <TicketForm
          quick
          teams={teams}
          vehicles={vehicles.map((v) => ({ id: v.id, code: v.code, label: vehicleLabel(v) }))}
          fixedTeamKey={ownTeam?.key}
        >
          <RequesterPicker companies={companies} />
        </TicketForm>
      </section>
    </div>
  );
}
