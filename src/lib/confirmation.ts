import type { TicketConfirmation, TicketStatus } from '../generated/prisma/client';
import { statusLabels } from './labels';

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
