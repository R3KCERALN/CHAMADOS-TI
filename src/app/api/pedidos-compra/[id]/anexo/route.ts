import { apiError, operationalSession, privateHeaders } from '@/lib/api-auth';
import { readPurchaseAttachment } from '@/lib/purchase-requests';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await operationalSession({ allowManager: true });
    const attachment = await readPurchaseAttachment(user.id, (await params).id);
    return new Response(Buffer.from(attachment.data), {
      headers: {
        ...privateHeaders,
        'Content-Type': attachment.mime,
        'Content-Disposition':
          attachment.kind === 'PDF'
            ? 'attachment; filename="orcamento.pdf"'
            : 'inline; filename="orcamento.webp"',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
