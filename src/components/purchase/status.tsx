import type { PurchaseRequestStatus } from '@/generated/prisma/client';
import { purchaseStatusLabels } from '@/lib/purchase-ui';

export function PurchaseStatus({ status }: { status: PurchaseRequestStatus }) {
  const tone = { SOLICITADO: 'NOVO', APROVADO: 'RESOLVIDO', NEGADO: 'AGUARDANDO' }[status];
  return (
    <span className={`status status-${tone}`}>
      <span aria-hidden="true" />
      {purchaseStatusLabels[status]}
    </span>
  );
}
