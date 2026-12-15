import { apiError, operationalSession, privateHeaders } from '@/lib/api-auth';
import { readTicketPhoto } from '@/lib/ticket-photos';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; photoId: string }> },
) {
  try {
    const { user } = await operationalSession();
    const { id, photoId } = await params;
    const photo = await readTicketPhoto(user.id, id, photoId);
    return new Response(Buffer.from(photo.data), {
      headers: {
        ...privateHeaders,
        'Content-Type': photo.mime,
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
