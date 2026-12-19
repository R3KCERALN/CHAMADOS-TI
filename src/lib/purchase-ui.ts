import type { LocationCompany } from '@/components/location-fields';
import type { PurchaseRequestStatus } from '@/generated/prisma/client';
import type { SearchParams } from './period';

export const purchaseStatusLabels: Record<PurchaseRequestStatus, string> = {
  SOLICITADO: 'Solicitado',
  APROVADO: 'Aprovado',
  NEGADO: 'Negado',
};

export function purchaseUnits(companies: LocationCompany[], companyId: string) {
  return (
    companies
      .find((company) => company.id === companyId && company.active !== false)
      ?.units.filter((unit) => unit.active !== false) ?? []
  );
}

export function parsePurchaseTicketNumber(value: string): number | null {
  const match = /^(?:CS-)?(\d{1,10})$/i.exec(value.trim());
  const number = match ? Number(match[1]) : 0;
  return number > 0 && number <= 2147483647 ? number : null;
}

export function parsePurchaseListQuery(params: SearchParams) {
  const status =
    typeof params.status === 'string' &&
    ['SOLICITADO', 'APROVADO', 'NEGADO'].includes(params.status)
      ? (params.status as PurchaseRequestStatus)
      : undefined;
  const company = typeof params.companyId === 'string' ? params.companyId.trim() : '';
  const page =
    typeof params.pagina === 'string' && /^\d+$/.test(params.pagina)
      ? Math.max(1, Math.min(100000, Number(params.pagina)))
      : 1;
  return { status, companyId: company && company.length <= 100 ? company : undefined, page };
}
