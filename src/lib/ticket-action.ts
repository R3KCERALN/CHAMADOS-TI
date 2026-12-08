import type { TicketStatus } from '@/generated/prisma/client';

export function actionBarKind({
  status,
  canClaim,
  editable,
}: {
  status: TicketStatus;
  canClaim: boolean;
  editable: boolean;
}): 'claim' | 'resume' | 'resolve' | null {
  if (status === 'NOVO' && canClaim) return 'claim';
  if (editable && status === 'AGUARDANDO') return 'resume';
  if (editable && status === 'EM_ATENDIMENTO') return 'resolve';
  return null;
}
