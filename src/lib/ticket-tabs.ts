import type { Role } from '../generated/prisma/client';

export type TicketTab = 'atendimento' | 'historico' | 'detalhes';

export function parseTicketTab(value: string | string[] | undefined, role: Role): TicketTab {
  if (value === 'historico') return 'historico';
  if (value === 'detalhes' && role !== 'FUNCIONARIO') return 'detalhes';
  return 'atendimento';
}

export function ticketTabs(role: Role): TicketTab[] {
  return role === 'FUNCIONARIO'
    ? ['atendimento', 'historico']
    : ['atendimento', 'historico', 'detalhes'];
}

export function tabHref(ticketId: string, tab: TicketTab): string {
  return `/chamados/${ticketId}?aba=${tab}`;
}

export const ticketTabLabels: Record<TicketTab, string> = {
  atendimento: 'Atendimento',
  historico: 'Histórico',
  detalhes: 'Detalhes',
};
