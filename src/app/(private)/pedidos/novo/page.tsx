import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { locationOptions } from '@/lib/organization-service';
import { PurchaseRequestForm } from '@/components/purchase/request-form';

export default async function NewPurchaseRequestPage() {
  const user = await requireUser();
  if (!['TI', 'ADMIN'].includes(user.role)) notFound();
  const companies = await locationOptions(user.id);
  return (
    <div className="narrow purchase-page">
      <Link className="back-link" href="/pedidos">
        <ArrowLeft size={17} aria-hidden="true" /> Voltar aos pedidos
      </Link>
      <div className="page-heading">
        <div>
          <span className="eyebrow">SOLICITAÇÃO DE MATERIAL</span>
          <h1>Novo pedido</h1>
          <p>Informe o material e onde será usado. O administrador vai analisar seu pedido.</p>
        </div>
      </div>
      <section className="panel padded">
        <PurchaseRequestForm companies={companies} />
      </section>
    </div>
  );
}
