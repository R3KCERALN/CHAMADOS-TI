import type { Role, TicketConfirmation, TicketStatus } from '../generated/prisma/client';
import { statusLabels } from './labels';
import { isRequesterRole } from './requester';

export const CONFIRMATION_DAYS = 3;
export const CONFIRMATION_REMINDER_HOURS = 24;

export const confirmationDueAt = (resolvedAt: Date) =>
  new Date(resolvedAt.getTime() + CONFIRMATION_DAYS * 24 * 60 * 60 * 1000);

const resolvedLabels: Record<TicketConfirmation, string> = {
  PENDENTE: 'Resolvido, aguardando confirmação',
  CONFIRMADA: 'Resolvido, confirmado',
  AUTOMATICA: 'Resolvido, fechado automaticamente',
};
export function resolvedLabel(
  status: TicketStatus,
  confirmationStatus: TicketConfirmation | null | undefined,
) {
  if (status !== 'RESOLVIDO') return statusLabels[status];
  return confirmationStatus ? resolvedLabels[confirmationStatus] : statusLabels.RESOLVIDO;
}
// Days shown to the requester: rounded up, never below 1.
export const confirmationDaysLeft = (dueAt: Date, now: Date = new Date()) =>
  Math.max(1, Math.ceil((dueAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
// Single rule for who is asked to confirm a resolution: an active requester-role user other
// than the person resolving. Used by changeStatus and by the resolve form.
export const needsRequesterConfirmation = (input: {
  requesterId: string | null;
  requesterActive: boolean | null | undefined;
  requesterRole: Role | null | undefined;
  actorId: string;
}) =>
  !!input.requesterId &&
  input.requesterActive === true &&
  !!input.requesterRole &&
  isRequesterRole(input.requesterRole) &&
  input.requesterId !== input.actorId;
