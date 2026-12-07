import { LIVE_POLL_MS } from '@/lib/config';
import { TicketMaterials } from '@/components/stock/ticket-materials';
import { LiveUpdates } from '@/components/live-updates';
import { operationalRevision } from '@/lib/live-updates';
import { Fragment } from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  ArrowLeft,
  Clock3,
  MessageSquareText,
  UserRound,
  CheckCircle2,
  Plus,
  ArrowRightLeft,
} from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { getTicket } from '@/lib/services';
import { db } from '@/lib/db';
import { locationOptions } from '@/lib/organization-service';
import { LocationFields } from '@/components/location-fields';
import { VehicleField } from '@/components/vehicle-field';
import { vehicleOptions, vehicleLabel } from '@/lib/vehicle-service';
import { organizationLabels as labels } from '@/lib/organization-labels';
import { formatCnpj } from '@/lib/cnpj';
import { AppError } from '@/lib/errors';
import { ticketAction } from '@/app/actions';
import { ActionForm, FieldError, Submit } from '@/components/form';
import { Pagination } from '@/components/pagination';
import { Status } from '@/components/tickets';
import {
  CONFIRMATION_DAYS,
  confirmationDaysLeft,
  needsRequesterConfirmation,
} from '@/lib/confirmation';
import { RESOLUTION_NOTE_MIN } from '@/lib/validation';
import {
  formatDate,
  eventLabels,
  impactLabels,
  waitingLabels,
  ticketNumber,
  statusLabels,
  complexityLabels,
  vehicleChangeLabel,
} from '@/lib/labels';
// Team ids are stored in the event metadata; the names come from the organization's teams.
function teamMove(metadata: unknown, names: Map<string, string>) {
  if (!metadata || typeof metadata !== 'object') return null;
  const { previousTeamId, nextTeamId } = metadata as Record<string, unknown>;
  const name = (teamId: unknown) =>
    (typeof teamId === 'string' && names.get(teamId)) || 'outra equipe';
  return `de ${name(previousTeamId)} para ${name(nextTeamId)}`;
}
// Vehicle ids are stored in the event metadata; the codes come from one batched lookup.
function vehicleIdsOf(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object') return [];
  const { previousVehicleId, nextVehicleId } = metadata as Record<string, unknown>;
  return [previousVehicleId, nextVehicleId].filter((v): v is string => typeof v === 'string');
}
function Hidden({ id, intent }: { id: string; intent: string }) {
  return (
    <>
      <input type="hidden" name="ticketId" value={id} />
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}
export default async function TicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ criado?: string; eventos?: string; comentarios?: string }>;
}) {
  const user = await requireUser();
  if (user.role === 'GESTOR') redirect('/gestor');
  const revision = await operationalRevision(user.id);
  const { id } = await params;
  const search = await searchParams;
  const eventsPage = Math.max(1, Number(search.eventos) || 1),
    commentsPage = Math.max(1, Number(search.comentarios) || 1);
  const ticket = await getTicket(user.id, id, eventsPage, commentsPage).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const tech = ['TI', 'ADMIN'].includes(user.role);
  const companies = tech ? await locationOptions(user.id) : [];
  const manage = user.role === 'ADMIN' || (user.role === 'TI' && ticket.assigneeId === user.id);
  const editable = manage && !!ticket.assigneeId && ticket.status !== 'RESOLVIDO';
  // Only the ticket's team (or an ADMIN) can claim; a support technician of the other team cannot.
  const canClaim = user.role === 'ADMIN' || (user.role === 'TI' && user.teamId === ticket.teamId);
  const [technicians, supportCandidates] = editable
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
  const willConfirm = needsRequesterConfirmation({
    requesterId: ticket.requesterId,
    requesterActive: ticket.requester?.active,
    requesterRole: ticket.requester?.role,
    actorId: user.id,
  });
  const daysLeft = ticket.confirmationDueAt ? confirmationDaysLeft(ticket.confirmationDueAt) : 1;
  // Also for the requester: the timeline shows the team move by name.
  const teams = await db.team.findMany({
    where: { organizationId: user.organizationId },
    select: { id: true, name: true, active: true },
  });
  const teamNames = new Map(teams.map((t) => [t.id, t.name]));
  // The principal or an ADMIN can send an unresolved ticket to the other (active) team.
  const moveTargets =
    manage && ticket.status !== 'RESOLVIDO'
      ? teams.filter((t) => t.active && t.id !== ticket.teamId)
      : [];
  const isFleet = ticket.team.key === 'FROTA';
  // Whoever can reclassify can also fix the vehicle, while the ticket is not resolved.
  const canSetVehicle = tech && isFleet && ticket.status !== 'RESOLVIDO';
  const vehicleChoices = canSetVehicle
    ? [
        ...(await vehicleOptions(user.id)),
        // The current vehicle stays visible and selectable even after it was deactivated.
        ...(ticket.vehicle && !ticket.vehicle.active ? [ticket.vehicle] : []),
      ].map((v) => ({ id: v.id, code: v.code, label: vehicleLabel(v) }))
    : [];
  const eventVehicleIds = [...new Set(ticket.events.flatMap((e) => vehicleIdsOf(e.metadata)))];
  const vehicleCodes = new Map(
    (eventVehicleIds.length
      ? await db.vehicle.findMany({
          where: { organizationId: user.organizationId, id: { in: eventVehicleIds } },
          select: { id: true, code: true },
        })
      : []
    ).map((v) => [v.id, v.code]),
  );
  const categories = tech
    ? await db.category.findMany({
        where: {
          organizationId: user.organizationId,
          teamId: ticket.teamId,
          OR: [{ active: true }, ...(ticket.categoryId ? [{ id: ticket.categoryId }] : [])],
        },
        orderBy: { name: 'asc' },
      })
    : [];
  return (
    <>
      <LiveUpdates initialRevision={revision} intervalMs={LIVE_POLL_MS} />
      <Link href="/chamados" className="back-link">
        <ArrowLeft size={17} />
        Voltar aos chamados
      </Link>
      <div className="page-heading">
        <div>
          <span className="eyebrow">
            {ticketNumber(ticket.number)} <span className="separator">/</span>{' '}
            {ticket.origin === 'ATENDIMENTO_RAPIDO' ? 'ATENDIMENTO RÁPIDO' : 'CHAMADO'}{' '}
            <span className="separator">/</span> EQUIPE {ticket.team.name.toUpperCase()}
          </span>
          <h1>Detalhes do atendimento</h1>
          <p>Aberto em {formatDate(ticket.createdAt)}</p>
        </div>
        <Status status={ticket.status} confirmation={ticket.confirmationStatus} />
      </div>
      {created && (
        <p className="notice success" role="status">
          Chamado registrado com sucesso. Você pode acompanhar cada etapa aqui.
        </p>
      )}
      {awaitingMe && (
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
      )}
      <div className="detail-grid">
        <div className="detail-main">
          <section className="panel padded">
            <div className="section-title">
              <MessageSquareText size={19} />
              <h2>O que precisamos resolver</h2>
            </div>
            <p className="ticket-impact">
              <span>Impacto informado</span>
              <strong className={ticket.impact === 'BLOQUEADO' ? 'danger-text' : ''}>
                {impactLabels[ticket.impact]}
              </strong>
            </p>
            {ticket.vehicle && (
              <p className="ticket-impact">
                Veículo: <strong>{vehicleLabel(ticket.vehicle)}</strong>
                {!ticket.vehicle.active && <span>(inativo)</span>}
              </p>
            )}
            <p className="description">{ticket.description}</p>
            {ticket.waitingReason && (
              <div className="waiting-note">
                <Clock3 size={18} />
                <div>
                  <strong>Aguardando: {waitingLabels[ticket.waitingReason]}</strong>
                  {ticket.waitingNote && <p>{ticket.waitingNote}</p>}
                </div>
              </div>
            )}
            {ticket.resolvedAt && (
              <p className="resolved-note">
                <CheckCircle2 size={18} />
                Resolvido em {formatDate(ticket.resolvedAt)}
                {pending && !awaitingMe && tech && ticket.confirmationDueAt && (
                  <> · confirmação até {formatDate(ticket.confirmationDueAt)}</>
                )}
              </p>
            )}
          </section>
          {tech && ((ticket.status === 'NOVO' && canClaim) || editable) && (
            <section className="panel padded primary-actions">
              <div className="section-title">
                <ArrowRightLeft size={19} />
                <h2>Próximo passo</h2>
              </div>
              {ticket.status === 'NOVO' && canClaim && (
                <ActionForm action={ticketAction}>
                  <Hidden id={id} intent="claim" />
                  <Submit className="button primary button-large">Assumir chamado</Submit>
                </ActionForm>
              )}
              {editable && ticket.status === 'AGUARDANDO' && (
                <ActionForm action={ticketAction}>
                  <Hidden id={id} intent="status" />
                  <input type="hidden" name="status" value="EM_ATENDIMENTO" />
                  <Submit className="button primary button-large">Retomar atendimento</Submit>
                </ActionForm>
              )}
              {editable && ticket.status === 'EM_ATENDIMENTO' && (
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
                          defaultValue={ticket.complexity || ''}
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
                      O chamado volta como novo, sem responsável, para a equipe escolhida. A
                      categoria técnica é limpa{isFleet ? ', o veículo é removido' : ''} e os
                      técnicos de apoio continuam.
                    </p>
                    <Submit className="button secondary">Mover chamado</Submit>
                  </ActionForm>
                </details>
              )}
            </section>
          )}
          <section className="panel padded">
            <div className="section-title">
              <MessageSquareText size={19} />
              <h2>
                Comentários <span className="count-pill">{ticket._count.comments}</span>
              </h2>
            </div>
            <div className="comments">
              {ticket.comments.length ? (
                ticket.comments.map((comment) => (
                  <article className="comment" key={comment.id}>
                    <div className="comment-header">
                      <strong>{comment.author.name}</strong>
                      <time dateTime={comment.createdAt.toISOString()}>
                        {formatDate(comment.createdAt)}
                      </time>
                    </div>
                    <p>{comment.content}</p>
                  </article>
                ))
              ) : (
                <p className="muted small">
                  Alguma informação a acrescentar? Deixe um comentário para o atendimento.
                </p>
              )}
            </div>
            <Pagination
              path={`/chamados/${id}`}
              params={search}
              page={commentsPage}
              total={ticket._count.comments}
              size={20}
              keyName="comentarios"
            />
            <ActionForm action={ticketAction}>
              <Hidden id={id} intent="comment" />
              <div className="field">
                <label htmlFor="content">Adicionar comentário</label>
                <textarea
                  id="content"
                  name="content"
                  rows={3}
                  maxLength={3000}
                  required
                  placeholder="Compartilhe uma atualização ou detalhe importante…"
                />
              </div>
              <Submit className="button secondary button-large">Enviar comentário</Submit>
            </ActionForm>
          </section>
          <section className="panel padded">
            <div className="section-title">
              <Clock3 size={19} />
              <h2>Histórico do chamado</h2>
            </div>
            <ol className="timeline">
              {ticket.events.map((event) => (
                <li key={event.id}>
                  <span
                    className={`timeline-dot ${
                      ['RESOLVIDO', 'CONFIRMADO', 'CONFIRMADO_AUTOMATICO'].includes(event.type)
                        ? 'completed'
                        : ''
                    }`}
                  />
                  <div>
                    <strong>
                      {event.type === 'CRIADO' && ticket.origin === 'ATENDIMENTO_RAPIDO'
                        ? `Atendimento rápido registrado por ${event.actor.name}`
                        : eventLabels[event.type]}
                    </strong>
                    {event.targetUser && (
                      <span className="event-target"> · {event.targetUser.name}</span>
                    )}
                    <p>
                      {event.actor.name} <span>·</span>{' '}
                      <time dateTime={event.createdAt.toISOString()}>
                        {formatDate(event.createdAt)}
                      </time>
                    </p>
                    {event.type === 'EQUIPE_ALTERADA' && (
                      <p className="event-detail">{teamMove(event.metadata, teamNames)}</p>
                    )}
                    {event.fromStatus && event.toStatus && event.fromStatus !== event.toStatus && (
                      <p className="event-detail">
                        {statusLabels[event.fromStatus]} → {statusLabels[event.toStatus]}
                      </p>
                    )}
                    {event.waitingReason && (
                      <p className="event-detail">{waitingLabels[event.waitingReason]}</p>
                    )}
                    {event.type === 'VEICULO_ALTERADO' && (
                      <p className="event-detail">
                        {vehicleChangeLabel(event.metadata, vehicleCodes)}
                      </p>
                    )}
                    {event.type === 'CATEGORIA_ALTERADA' && (
                      <p className="event-detail">
                        {event.previousCategory?.name || 'Sem categoria'} →{' '}
                        {event.nextCategory?.name || 'Sem categoria'}
                      </p>
                    )}
                    {event.type === 'COMPLEXIDADE_ALTERADA' && (
                      <p className="event-detail">
                        {event.previousComplexity
                          ? complexityLabels[event.previousComplexity]
                          : 'Não classificada'}{' '}
                        →{' '}
                        {event.nextComplexity
                          ? complexityLabels[event.nextComplexity]
                          : 'Não classificada'}
                      </p>
                    )}
                    {event.note && <p className="event-note">{event.note}</p>}
                  </div>
                </li>
              ))}
            </ol>
            <Pagination
              path={`/chamados/${id}`}
              params={search}
              page={eventsPage}
              total={ticket._count.events}
              size={30}
              keyName="eventos"
            />
          </section>
        </div>
        <aside className="detail-aside">
          <section className="panel padded ticket-context">
            <div className="section-title">
              <UserRound size={19} />
              <h2>Contexto do chamado</h2>
            </div>
            <div className="ticket-facts">
              <div>
                <span>{labels.company}</span>
                <strong>
                  {ticket.company?.displayName || labels.noCompany}
                  {ticket.unit && ` · ${ticket.unit.name}`}
                </strong>
                {ticket.company && <small>CNPJ {formatCnpj(ticket.company.cnpj)}</small>}
              </div>
              <div>
                <span>Equipe</span>
                <strong>{ticket.team.name}</strong>
              </div>
              <div>
                <span>Registrado por</span>
                <strong>{ticket.openedByUser?.name || 'Não registrado (legado)'}</strong>
              </div>
              <div>
                <span>Solicitante</span>
                <strong>{ticket.requesterName}</strong>
                {!ticket.requesterId && <small>Solicitante informado manualmente</small>}
              </div>
              <div>
                <span>Setor na abertura</span>
                <strong>{ticket.department?.name || 'Sem setor'}</strong>
              </div>
            </div>
          </section>
          {tech && (
            <section className="panel padded">
              <h2>Localização</h2>
              <ActionForm action={ticketAction}>
                <input type="hidden" name="ticketId" value={id} />
                <input type="hidden" name="intent" value="location" />
                {/* Key the fields, not the form: refreshed values replace stale ones and the
                    form keeps its success message. */}
                <LocationFields
                  key={`location-${ticket.companyId}-${ticket.unitId}`}
                  companies={companies}
                  initialCompanyId={ticket.companyId}
                  initialUnitId={ticket.unitId}
                />
                <Submit className="button secondary">Corrigir localização</Submit>
              </ActionForm>
              {isFleet && (canSetVehicle || (!ticket.vehicle && ticket.status !== 'RESOLVIDO')) && (
                <>
                  <h2>Veículo</h2>
                  {!ticket.vehicle && ticket.status !== 'RESOLVIDO' && (
                    <p className="notice" role="status">
                      Informe o veículo
                    </p>
                  )}
                  {canSetVehicle && (
                    <ActionForm action={ticketAction}>
                      <Hidden id={id} intent="vehicle" />
                      <Fragment key={`vehicle-${ticket.vehicleId}`}>
                        <VehicleField
                          vehicles={vehicleChoices}
                          defaultId={ticket.vehicleId || ''}
                        />
                      </Fragment>
                      <Submit className="button secondary">Salvar veículo</Submit>
                    </ActionForm>
                  )}
                </>
              )}
              <h2>Classificação técnica</h2>
              <p className="muted small">
                Opcional. Não altera o impacto informado pelo solicitante.
              </p>
              <ActionForm action={ticketAction}>
                <Hidden id={id} intent="classify" />
                <Fragment key={`classify-${ticket.categoryId}-${ticket.complexity}`}>
                  <div className="field">
                    <label htmlFor="technical-category">Categoria técnica</label>
                    <select
                      id="technical-category"
                      name="categoryId"
                      defaultValue={ticket.categoryId || ''}
                      aria-describedby="categoryId-error"
                    >
                      <option value="">Sem categoria</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {!c.active ? ' (inativa)' : ''}
                        </option>
                      ))}
                    </select>
                    <FieldError name="categoryId" id="categoryId-error" />
                  </div>
                  <div className="field">
                    <label htmlFor="technical-complexity">Complexidade operacional</label>
                    <select
                      id="technical-complexity"
                      name="complexity"
                      defaultValue={ticket.complexity || ''}
                      aria-describedby="complexity-error"
                    >
                      <option value="">Não classificada</option>
                      {Object.entries(complexityLabels).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <FieldError name="complexity" id="complexity-error" />
                  </div>
                </Fragment>
                <Submit className="button secondary">Salvar classificação</Submit>
              </ActionForm>
            </section>
          )}
          <section className="panel padded">
            <div className="section-title">
              <UserRound size={19} />
              <h2>Equipe de atendimento</h2>
            </div>
            <span className="eyebrow">RESPONSÁVEL PRINCIPAL</span>
            <p className="assignee-name">{ticket.assignee?.name || 'Aguardando atribuição'}</p>
            {ticket.startedAt && (
              <p className="muted small">Iniciado em {formatDate(ticket.startedAt)}</p>
            )}
            <div className="support-block">
              <span className="eyebrow">TÉCNICOS DE APOIO</span>
              {ticket.participants.length ? (
                ticket.participants.map((participant) => (
                  <div className="support-person" key={participant.userId}>
                    <span>
                      {participant.user.name}
                      {!participant.user.active && <small> (inativo)</small>}
                    </span>
                    {editable && (
                      <ActionForm action={ticketAction} className="compact-form">
                        <Hidden id={id} intent="support-remove" />
                        <input type="hidden" name="userId" value={participant.userId} />
                        <Submit className="button subtle small-button">Remover</Submit>
                      </ActionForm>
                    )}
                  </div>
                ))
              ) : (
                <p className="muted small">Nenhum técnico de apoio.</p>
              )}
            </div>
            {editable && (
              <ActionForm action={ticketAction}>
                <Hidden id={id} intent="support-add" />
                <div className="field">
                  <label htmlFor="support-user">Adicionar apoio</label>
                  <select id="support-user" name="userId" required defaultValue="">
                    <option value="" disabled>
                      Selecione um técnico
                    </option>
                    {available.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.team ? `${t.name} · ${t.team.name}` : t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <Submit className="button secondary">
                  <Plus size={16} />
                  Adicionar apoio
                </Submit>
              </ActionForm>
            )}
          </section>
          <p className="aside-note">Cada atualização fica registrada no histórico deste chamado.</p>
        </aside>
      </div>
      {tech && <TicketMaterials actorId={user.id} ticketId={id} />}
    </>
  );
}
