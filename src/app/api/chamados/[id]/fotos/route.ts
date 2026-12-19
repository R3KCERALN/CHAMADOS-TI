import { z } from 'zod';
import { apiError, operationalSession, privateHeaders, verifyOrigin } from '@/lib/api-auth';
import { AppError } from '@/lib/errors';
import { schedulePushDispatch } from '@/lib/push-dispatch';
import { MAX_PHOTO_BYTES, processAuthorizationPhoto } from '@/lib/stock-photo';
import { addCommentWithPhotos, attachResolutionPhotos } from '@/lib/ticket-photos';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    verifyOrigin(request.headers.get('origin'));
    const { user } = await operationalSession();
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data;'))
      throw new AppError('Envie o formulário com as fotos.', 415);
    const length = request.headers.get('content-length');
    if (length === null) throw new AppError('Informe o tamanho do envio.', 411);
    if (!/^\d+$/.test(length) || Number(length) > 3 * MAX_PHOTO_BYTES + 64 * 1024)
      throw new AppError('O envio passa do tamanho permitido.', 413);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError('Formulário inválido.');
    }
    const intent = z.enum(['comentario', 'resolucao']).parse(form.get('intent'));
    const content = z
      .string()
      .max(3000)
      .parse(form.get('content') ?? '');
    const files = form.getAll('photo');
    if (files.length < 1 || files.length > 3 || !files.every((photo) => photo instanceof File))
      throw new AppError('Envie de 1 a 3 fotos.');
    const photos = [];
    for (const file of files)
      photos.push(await processAuthorizationPhoto(new Uint8Array(await file.arrayBuffer())));
    const { id } = await params;
    if (intent === 'comentario') await addCommentWithPhotos(user.id, id, content, photos);
    else await attachResolutionPhotos(user.id, id, photos);
    schedulePushDispatch();
    return Response.json({ ok: true }, { status: 201, headers: privateHeaders });
  } catch (error) {
    return apiError(error);
  }
}
