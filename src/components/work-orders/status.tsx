import type { WorkOrderStatus } from '@/generated/prisma/client';
import { workOrderStatusLabels } from '@/lib/work-orders-ui';

export function WorkOrderStatusBadge({ status }: { status: WorkOrderStatus }) {
  const tone = {
    ABERTA: 'NOVO',
    EM_AVALIACAO: 'AGUARDANDO',
    EM_MANUTENCAO: 'EM_ATENDIMENTO',
    EM_VISITA_TECNICA: 'AGUARDANDO',
    CONCLUIDA: 'RESOLVIDO',
  }[status];
  return (
    <span className={`status status-${tone}`}>
      <span aria-hidden="true" />
      {workOrderStatusLabels[status]}
    </span>
  );
}
