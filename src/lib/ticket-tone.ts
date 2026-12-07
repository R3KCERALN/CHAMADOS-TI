import type { Impact, TicketConfirmation, TicketStatus } from '../generated/prisma/client';

const urgencyLabels: Record<Impact, { label: string | null; srLabel: string }> = {
  BLOQUEADO: { label: 'Bloqueado', srLabel: 'Urgência bloqueada' },
  PARCIAL: { label: 'Parcial', srLabel: 'Urgência parcial' },
  BAIXO: { label: null, srLabel: 'Urgência baixa' },
};

export function urgencyOf(
  impact: Impact,
  status: TicketStatus,
): { level: Impact; tinted: boolean; label: string | null; srLabel: string } {
  return {
    level: impact,
    tinted: status !== 'RESOLVIDO' && (impact === 'BLOQUEADO' || impact === 'PARCIAL'),
    ...urgencyLabels[impact],
  };
}

export function statusTone(
  status: TicketStatus,
  confirmation?: TicketConfirmation | null,
): 'NOVO' | 'EM_ATENDIMENTO' | 'AGUARDANDO' | 'RESOLVIDO' | 'CONFIRMACAO' {
  return status === 'RESOLVIDO' && confirmation === 'PENDENTE' ? 'CONFIRMACAO' : status;
}
