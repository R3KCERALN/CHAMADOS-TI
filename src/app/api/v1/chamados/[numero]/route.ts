import { apiTicket, respondReadApi } from '@/lib/read-api';

export const dynamic = 'force-dynamic';

export function GET(request: Request, { params }: { params: Promise<{ numero: string }> }) {
  return respondReadApi(request, async (organizationId, query) =>
    apiTicket(organizationId, (await params).numero, query),
  );
}
