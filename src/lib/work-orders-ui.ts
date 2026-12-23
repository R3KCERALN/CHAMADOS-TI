import type { Role, WorkOrderStatus, WorkOrderEventType } from '@/generated/prisma/client';
import type { SearchParams } from './period';

export type WorkOrderAccess = {
  role: Role;
  podeAbrirOS?: boolean;
  teamKey?: string | null;
  teamActive?: boolean;
};
export type WorkOrderAction =
  | 'startAssessment'
  | 'registerAssessment'
  | 'moveToMaintenance'
  | 'moveToVisit'
  | 'backToMaintenance'
  | 'conclude'
  | 'priority'
  | 'reassign';
export const workOrderStatusLabels: Record<WorkOrderStatus, string> = {
  ABERTA: 'Aberta',
  EM_AVALIACAO: 'Em avaliação',
  EM_MANUTENCAO: 'Em manutenção',
  EM_VISITA_TECNICA: 'Em visita técnica',
  CONCLUIDA: 'Concluída',
};
const eventLabels: Record<WorkOrderEventType, string> = {
  CRIADA: 'OS aberta',
  ETAPA_ALTERADA: 'Etapa alterada',
  ATRIBUIDA: 'Responsável alterado',
  PRIORIDADE_ALTERADA: 'Prioridade alterada',
  AVALIACAO_REGISTRADA: 'Avaliação registrada',
  CONCLUIDA: 'OS concluída',
  DADOS_PESSOAIS_REMOVIDOS: 'Dados pessoais removidos',
};
export function canOpenWorkOrder(viewer: WorkOrderAccess) {
  return viewer.role !== 'GESTOR' && viewer.podeAbrirOS === true;
}
export function workOrderMenuVisible(viewer: WorkOrderAccess) {
  return (
    viewer.role !== 'GESTOR' &&
    (viewer.role === 'ADMIN' ||
      viewer.podeAbrirOS === true ||
      (viewer.role === 'TI' && viewer.teamKey === 'MANUTENCAO' && viewer.teamActive === true))
  );
}
export function workOrderSectionAllowed(viewer: WorkOrderAccess, hasOwnedOrder = false) {
  return viewer.role !== 'GESTOR' && (workOrderMenuVisible(viewer) || hasOwnedOrder);
}
export function workOrderActions(
  viewer: { id: string; role: Role },
  order: {
    status: WorkOrderStatus;
    openedById: string;
    assigneeId: string;
    assessment: string | null;
  },
): WorkOrderAction[] {
  if (viewer.role === 'GESTOR') return [];
  const result: WorkOrderAction[] = [];
  const responsible = viewer.role === 'TI' && viewer.id === order.assigneeId;
  if (viewer.role === 'ADMIN' || responsible) {
    if (order.status === 'ABERTA') result.push('startAssessment');
    if (order.status === 'EM_AVALIACAO') {
      result.push('registerAssessment');
      const length = order.assessment?.trim().length ?? 0;
      if (length >= 10 && length <= 1000) result.push('moveToMaintenance');
    }
    if (order.status === 'EM_MANUTENCAO') result.push('moveToVisit', 'conclude');
    if (order.status === 'EM_VISITA_TECNICA') result.push('backToMaintenance', 'conclude');
  }
  if (responsible && order.status !== 'CONCLUIDA') result.push('priority');
  if (viewer.role === 'ADMIN' || viewer.id === order.openedById) result.push('reassign');
  return result;
}
type QueueRow = { id: string; priorityPosition: number };
export function orderedWorkOrderQueue<T extends QueueRow>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) => a.priorityPosition - b.priorityPosition || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
export function shiftWorkOrderPriority(
  rows: readonly QueueRow[],
  id: string,
  direction: 'up' | 'down',
): string[] | null {
  const ids = orderedWorkOrderQueue(rows).map((row) => row.id);
  const from = ids.indexOf(id),
    to = from + (direction === 'up' ? -1 : 1);
  if (from < 0 || to < 0 || to >= ids.length) return null;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids;
}
export function parseWorkOrdersQuery(params: SearchParams) {
  const status =
    typeof params.status === 'string' && Object.keys(workOrderStatusLabels).includes(params.status)
      ? (params.status as WorkOrderStatus)
      : undefined;
  const assignee = typeof params.assigneeId === 'string' ? params.assigneeId.trim() : '';
  const page = (value: string | string[] | undefined) =>
    typeof value === 'string' && /^\d+$/.test(value)
      ? Math.max(1, Math.min(100000, Number(value)))
      : 1;
  return {
    status,
    assigneeId: assignee && assignee.length <= 100 ? assignee : undefined,
    page: page(params.pagina),
    eventsPage: page(params.eventos),
  };
}
export function workOrderEventSummary(event: {
  type: WorkOrderEventType;
  fromStatus: WorkOrderStatus | null;
  toStatus: WorkOrderStatus | null;
}) {
  const label = eventLabels[event.type];
  return event.fromStatus && event.toStatus && event.fromStatus !== event.toStatus
    ? `${label}: ${workOrderStatusLabels[event.fromStatus]} → ${workOrderStatusLabels[event.toStatus]}`
    : label;
}
export function parseWorkOrderOpeningPermission(value: unknown): boolean | undefined {
  if (value === null) return false;
  return value === 'on' ? true : undefined;
}
