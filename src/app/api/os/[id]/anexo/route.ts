import { apiError, operationalSession, privateHeaders } from '@/lib/api-auth';
import { readWorkOrderAttachment } from '@/lib/work-orders';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await operationalSession({ allowManager: true });
    const attachment = await readWorkOrderAttachment(user.id, (await params).id);
    return new Response(Buffer.from(attachment.data), {
      headers: {
        ...privateHeaders,
        'Content-Type': attachment.mime,
        'Content-Disposition':
          attachment.kind === 'PDF'
            ? 'attachment; filename="pedido.pdf"'
            : 'inline; filename="pedido.webp"',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
