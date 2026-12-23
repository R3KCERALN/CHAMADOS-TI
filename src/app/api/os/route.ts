import { apiError, operationalSession, privateHeaders, verifyOrigin } from '@/lib/api-auth';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import {
  createWorkOrder,
  MAX_WORK_ORDER_PDF_BYTES,
  MAX_WORK_ORDER_IMAGE_BYTES,
} from '@/lib/work-orders';
import { detectImageType } from '@/lib/stock-photo';

export async function POST(request: Request) {
  try {
    verifyOrigin(request.headers.get('origin'));
    const { user } = await operationalSession({ allowManager: true });
    // The shared session DTO omits podeAbrirOS. Read the flag from the server before
    // accepting a body; createWorkOrder checks authorization again when saving.
    const opener =
      user.role === 'GESTOR'
        ? null
        : await db.user.findFirst({
            where: {
              id: user.id,
              organizationId: user.organizationId,
              active: true,
              mustChangePassword: false,
              podeAbrirOS: true,
              role: { not: 'GESTOR' },
              organization: { active: true },
            },
            select: { id: true },
          });
    if (!opener) throw new AppError('OS não encontrada.', 404);
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data;'))
      throw new AppError('Envie o formulário com o pedido em PDF ou imagem.', 415);
    const length = request.headers.get('content-length');
    if (length === null) throw new AppError('Informe o tamanho do envio.', 411);
    if (!/^\d+$/.test(length) || Number(length) > MAX_WORK_ORDER_PDF_BYTES + 64 * 1024)
      throw new AppError('O envio passa do tamanho permitido.', 413);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError('Formulário inválido.');
    }
    const files = form.getAll('attachment');
    if (files.length !== 1) throw new AppError('Anexe um único pedido em PDF ou imagem.');
    const file = files[0];
    if (!(file instanceof File) || file.size === 0)
      throw new AppError('Anexe um único pedido em PDF ou imagem.');
    if (file.size > MAX_WORK_ORDER_PDF_BYTES) throw new AppError('O pedido passa de 5 MB.', 413);
    const data = Buffer.from(await file.arrayBuffer());
    const isPdf = data.subarray(0, 5).equals(Buffer.from('%PDF-'));
    if (!isPdf && !detectImageType(data))
      throw new AppError('Envie um PDF ou uma imagem JPEG, PNG ou WebP.');
    if (!isPdf && data.length > MAX_WORK_ORDER_IMAGE_BYTES)
      throw new AppError('A imagem passa de 4 MB.', 413);
    const text = (key: string) => {
      const value = form.get(key);
      if (value instanceof File) throw new AppError('Os campos da OS devem conter texto.');
      return value ?? '';
    };
    const created = await createWorkOrder(
      user.id,
      {
        productType: text('productType'),
        productBrand: text('productBrand'),
        productModel: text('productModel'),
        serialNumber: text('serialNumber'),
        customerName: text('customerName'),
        customerPhone: text('customerPhone'),
        reportedDefect: text('reportedDefect'),
        assigneeId: text('assigneeId'),
      },
      {
        kind: isPdf ? 'PDF' : 'IMAGEM',
        mime: file.type,
        data,
        size: data.length,
        originalName: file.name,
      },
    );
    return Response.json({ id: created.id }, { status: 201, headers: privateHeaders });
  } catch (error) {
    return apiError(error);
  }
}
