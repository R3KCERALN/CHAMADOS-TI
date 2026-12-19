import { enabledTeamKeys } from '@/lib/teams';
import { LIVE_POLL_MS } from '@/lib/config';
import { TicketMaterials } from '@/components/stock/ticket-materials';
import { LiveUpdates } from '@/components/live-updates';
import { operationalRevision } from '@/lib/live-updates';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { getTicket } from '@/lib/services';
import { db } from '@/lib/db';
import { locationOptions } from '@/lib/organization-service';
import { vehicleOptions, vehicleLabel } from '@/lib/vehicle-service';
import { AppError } from '@/lib/errors';
import { confirmationDaysLeft, needsRequesterConfirmation } from '@/lib/confirmation';
import { ConfirmationBanner } from '@/components/ticket-detail/confirmation-banner';
import { DescriptionPanel } from '@/components/ticket-detail/description-panel';
import { ActionBar } from '@/components/ticket-detail/action-bar';
import { MoreActions } from '@/components/ticket-detail/more-actions';
import { SummaryAside } from '@/components/ticket-detail/summary-aside';
import { actionBarKind } from '@/lib/ticket-action';
import { PrimaryActions } from '@/components/ticket-detail/primary-actions';
import { CommentsPanel } from '@/components/ticket-detail/comments-panel';
import { ResolutionPhotos } from '@/components/ticket-detail/resolution-photos';
import { HistoryPanel } from '@/components/ticket-detail/history-panel';
import { ContextPanel } from '@/components/ticket-detail/context-panel';
import { DataFormsPanel } from '@/components/ticket-detail/data-forms-panel';
import { TeamPanel } from '@/components/ticket-detail/team-panel';
import { TicketHeader } from '@/components/ticket-detail/header';
import { TabsNav } from '@/components/ticket-detail/tabs-nav';
import { parseTicketTab, ticketTabs } from '@/lib/ticket-tabs';
import { organizationLabels } from '@/lib/organization-labels';
// Vehicle ids are stored in the event metadata; the codes come from one batched lookup.
function vehicleIdsOf(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object') return [];
  const { previousVehicleId, nextVehicleId } = metadata as Record<string, unknown>;
  return [previousVehicleId, nextVehicleId].filter((v): v is string => typeof v === 'string');
}

export default async function TicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    criado?: string;
    eventos?: string;
    comentarios?: string;
    aba?: string | string[];
  }>;
}) {
  const user = await requireUser();
  const revision = await operationalRevision(user.id);
  const { id } = await params;
  const search = await searchParams;
  const tab = parseTicketTab(search.aba, user.role);
  const eventsPage = Math.max(1, Number(search.eventos) || 1),
    commentsPage = Math.max(1, Number(search.comentarios) || 1);
  const ticket = await getTicket(user.id, id, eventsPage, commentsPage).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const tech = ['TI', 'ADMIN'].includes(user.role);
  const companies = tech && tab === 'detalhes' ? await locationOptions(user.id) : [];
  const manage = user.role === 'ADMIN' || (user.role === 'TI' && ticket.assigneeId === user.id);
  const editable = manage && !!ticket.assigneeId && ticket.status !== 'RESOLVIDO';
  // Only the ticket's team (or an ADMIN) can claim; a support technician of the other team cannot.
  const canClaim = user.role === 'ADMIN' || (user.role === 'TI' && user.teamId === ticket.teamId);
  const [technicians, supportCandidates] =
    editable && tab === 'atendimento'
      ? await Promise.all([
          // Principal: an ADMIN or a technician of the ticket's team.
          db.user.findMany({
            where: {
              organizationId: user.organizationId,
              active: true,
              id: { not: ticket.assigneeId! },
              OR: [{ role: 'ADMIN' }, { role: 'TI', teamId: ticket.teamId }],
            },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          }),
          // Support: any active technician of the organization, from either team.
          db.user.findMany({
            where: {
              organizationId: user.organizationId,
              role: 'TI',
              active: true,
              id: { not: ticket.assigneeId! },
            },
            select: { id: true, name: true, team: { select: { name: true } } },
            orderBy: { name: 'asc' },
          }),
        ])
      : [[], []];
  const available = supportCandidates.filter(
    (t) => !ticket.participants.some((p) => p.userId === t.id),
  );
  const created = search.criado;
  // Only the requester answers the confirmation; technicians and ADMIN just see the deadline.
  const pending = ticket.status === 'RESOLVIDO' && ticket.confirmationStatus === 'PENDENTE';
  const renderedAt = new Date();
  // After the deadline the click returns 409 until the sweep closes the ticket.
  const awaitingMe =
    pending &&
    ticket.requesterId === user.id &&
    !!ticket.confirmationDueAt &&
    ticket.confirmationDueAt > renderedAt;
  const confirmationDeadline = pending && !awaitingMe && tech ? ticket.confirmationDueAt : null;
  const willConfirm = needsRequesterConfirmation({
    requesterId: ticket.requesterId,
    requesterActive: ticket.requester?.active,
    requesterRole: ticket.requester?.role,
    actorId: user.id,
  });
  const daysLeft = ticket.confirmationDueAt ? confirmationDaysLeft(ticket.confirmationDueAt) : 1;
  // Also for the requester: the timeline shows the team move by name.
  const teams =
    tab !== 'detalhes'
      ? await db.team.findMany({
          where: { organizationId: user.organizationId },
          select: { id: true, name: true, active: true, key: true },
        })
      : [];
  const teamNames = new Map(teams.map((t) => [t.id, t.name]));
  // The principal or an ADMIN can send an unresolved ticket to the other (active) team.
  const enabledKeys = enabledTeamKeys();
  const moveTargets =
    manage && ticket.status !== 'RESOLVIDO'
      ? teams.filter(
          (t) => t.active && enabledKeys.some((key) => key === t.key) && t.id !== ticket.teamId,
        )
      : [];
  const isFleet = ticket.team.key === 'FROTA';
  const showVehicleNotice = !ticket.vehicle && ticket.status !== 'RESOLVIDO';
  // Whoever can reclassify can also fix the vehicle, while the ticket is not resolved.
  const canSetVehicle = tech && isFleet && ticket.status !== 'RESOLVIDO';
  const vehicleChoices =
    canSetVehicle && tab === 'detalhes'
      ? [
          ...(await vehicleOptions(user.id)),
          // The current vehicle stays visible and selectable even after it was deactivated.
          ...(ticket.vehicle && !ticket.vehicle.active ? [ticket.vehicle] : []),
        ].map((v) => ({ id: v.id, code: v.code, label: vehicleLabel(v) }))
      : [];
  const eventVehicleIds = [...new Set(ticket.events.flatMap((e) => vehicleIdsOf(e.metadata)))];
  const vehicleCodes = new Map(
    (tab === 'historico' && eventVehicleIds.length
      ? await db.vehicle.findMany({
          where: { organizationId: user.organizationId, id: { in: eventVehicleIds } },
          select: { id: true, code: true },
        })
      : []
    ).map((v) => [v.id, v.code]),
  );
  const categories =
    tech && tab === 'detalhes'
      ? await db.category.findMany({
          where: {
            organizationId: user.organizationId,
            teamId: ticket.teamId,
            OR: [{ active: true }, ...(ticket.categoryId ? [{ id: ticket.categoryId }] : [])],
          },
          orderBy: { name: 'asc' },
        })
      : [];
  const contextPanel = (
    <ContextPanel
      company={
        ticket.company
          ? { displayName: ticket.company.displayName, cnpj: ticket.company.cnpj }
          : null
      }
      unit={ticket.unit ? { name: ticket.unit.name } : null}
      teamName={ticket.team.name}
      openedByName={ticket.openedByUser?.name ?? null}
      requesterName={ticket.requesterName}
      requesterId={ticket.requesterId}
      departmentName={ticket.department?.name ?? null}
    />
  );
  const teamPanel = (
    <TeamPanel
      assigneeName={ticket.assignee?.name ?? null}
      startedAt={ticket.startedAt}
      participants={ticket.participants.map(({ userId, user: { name, active } }) => ({
        userId,
        user: { name, active },
      }))}
    />
  );
  return (
    <div
      className={`ticket-detail-page${actionBarKind({ status: ticket.status, canClaim, editable }) ? ' has-action-bar' : ''}`}
    >
      <LiveUpdates initialRevision={revision} intervalMs={LIVE_POLL_MS} />
      <Link href="/chamados" className="back-link">
        <ArrowLeft size={17} />
        Voltar aos chamados
      </Link>
      <TicketHeader ticket={ticket} />
      <ActionBar id={id} status={ticket.status} canClaim={canClaim} editable={editable} />
      {created && (
        <p className="notice success" role="status">
          Chamado registrado com sucesso. Você pode acompanhar cada etapa aqui.
        </p>
      )}
      {awaitingMe && <ConfirmationBanner id={id} daysLeft={daysLeft} />}
      <TabsNav ticketId={id} active={tab} tabs={ticketTabs(user.role)} counts={ticket._count} />
      <div className="ticket-tab-content">
        {tab === 'atendimento' && (
          <div className={tech ? 'ticket-atendimento-layout' : undefined}>
            <div className="ticket-atendimento-main">
              <DescriptionPanel
                impact={ticket.impact}
                vehicleLabel={ticket.vehicle ? vehicleLabel(ticket.vehicle) : null}
                vehicleActive={ticket.vehicle?.active ?? null}
                description={ticket.description}
                waitingReason={ticket.waitingReason}
                waitingNote={ticket.waitingNote}
                resolvedAt={ticket.resolvedAt}
                confirmationDeadline={confirmationDeadline}
              />
              {editable && (
                <PrimaryActions
                  id={id}
                  status={ticket.status}
                  editable={editable}
                  complexity={ticket.complexity}
                  willConfirm={willConfirm}
                  needsVehicle={editable && isFleet && showVehicleNotice}
                />
              )}
              {tech && (
                <MoreActions
                  id={id}
                  editable={editable}
                  technicians={technicians}
                  moveTargets={moveTargets.map(({ id, name }) => ({ id, name }))}
                  isFleet={isFleet}
                  participants={ticket.participants}
                  available={available}
                />
              )}
              {ticket.status === 'RESOLVIDO' && (
                <ResolutionPhotos
                  id={id}
                  number={ticket.number}
                  photos={ticket.photos}
                  canUpload={manage}
                />
              )}
              <CommentsPanel
                id={id}
                number={ticket.number}
                comments={ticket.comments.map(({ id, author, createdAt, content, photos }) => ({
                  id,
                  author,
                  createdAt,
                  content,
                  photos,
                }))}
                total={ticket._count.comments}
                search={{ ...search, aba: tab }}
                commentsPage={commentsPage}
              />
              {!tech && (
                <>
                  {contextPanel}
                  {teamPanel}
                </>
              )}
            </div>
            {tech && (
              <SummaryAside
                assigneeName={ticket.assignee?.name ?? null}
                participants={ticket.participants}
                companyName={ticket.company?.displayName ?? null}
                unitName={ticket.unit?.name ?? null}
                requesterName={ticket.requesterName}
                teamName={ticket.team.name}
              />
            )}
          </div>
        )}
        {tab === 'historico' && (
          <HistoryPanel
            id={id}
            events={ticket.events.map(
              ({
                id,
                type,
                actor,
                targetUser,
                createdAt,
                metadata,
                fromStatus,
                toStatus,
                waitingReason,
                previousComplexity,
                nextComplexity,
                note,
                previousCategory,
                nextCategory,
              }) => ({
                id,
                type,
                actor,
                targetUser,
                createdAt,
                metadata,
                fromStatus,
                toStatus,
                waitingReason,
                previousComplexity,
                nextComplexity,
                note,
                previousCategory: previousCategory ? { name: previousCategory.name } : null,
                nextCategory: nextCategory ? { name: nextCategory.name } : null,
              }),
            )}
            origin={ticket.origin}
            teamNames={teamNames}
            vehicleCodes={vehicleCodes}
            search={{ ...search, aba: tab }}
            eventsPage={eventsPage}
            total={ticket._count.events}
          />
        )}
        {tab === 'detalhes' && tech && (
          <>
            {contextPanel}
            {teamPanel}
            <DataFormsPanel
              id={id}
              companyId={ticket.companyId}
              unitId={ticket.unitId}
              companies={companies}
              locationLabel={`${ticket.company?.displayName || organizationLabels.noCompany}${ticket.unit ? ` · ${ticket.unit.name}` : ''}`}
              showVehicleSection={
                isFleet && (canSetVehicle || (!ticket.vehicle && ticket.status !== 'RESOLVIDO'))
              }
              showVehicleNotice={showVehicleNotice}
              canSetVehicle={canSetVehicle}
              vehicleId={ticket.vehicleId}
              vehicleChoices={vehicleChoices}
              categoryId={ticket.categoryId}
              complexity={ticket.complexity}
              categories={categories.map(({ id, name, active }) => ({ id, name, active }))}
            />
            <TicketMaterials actorId={user.id} ticketId={id} />
          </>
        )}
      </div>
    </div>
  );
}
