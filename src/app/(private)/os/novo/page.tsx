import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireWorkOrdersPage, workOrderTechnicians } from '../access';
import { WorkOrderRequestForm } from '@/components/work-orders/request-form';

export default async function NewWorkOrderPage() {
  const viewer = await requireWorkOrdersPage({ opening: true });
  const technicians = await workOrderTechnicians(viewer.organizationId);
  return (
    <div className="narrow work-order-page">
      <Link href="/os" className="back-link">
        <ArrowLeft size={17} aria-hidden="true" />
        Voltar às OS
      </Link>
      <div className="page-heading">
        <div>
          <span className="eyebrow">MANUTENÇÃO DE PRODUTOS</span>
          <h1>Abrir OS</h1>
          <p>Registre o produto, o defeito e os dados do cliente para iniciar o atendimento.</p>
        </div>
      </div>
      <section className="panel padded">
        <WorkOrderRequestForm technicians={technicians} />
      </section>
    </div>
  );
}
