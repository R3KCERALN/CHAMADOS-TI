import type { getTicket } from '@/lib/services';
export type TicketDetail = Awaited<ReturnType<typeof getTicket>>;
export type HistoryEvent = Pick<
  TicketDetail['events'][number],
  | 'id'
  | 'type'
  | 'actor'
  | 'targetUser'
  | 'createdAt'
  | 'metadata'
  | 'fromStatus'
  | 'toStatus'
  | 'waitingReason'
  | 'previousComplexity'
  | 'nextComplexity'
  | 'note'
> & { previousCategory: { name: string } | null; nextCategory: { name: string } | null };
