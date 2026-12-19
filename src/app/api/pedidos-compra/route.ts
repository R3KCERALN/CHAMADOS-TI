import { apiError, operationalSession, privateHeaders, verifyOrigin } from '@/lib/api-auth';
import { AppError } from '@/lib/errors';
import {
  createPurchaseRequest,
  MAX_PURCHASE_PDF_BYTES,
  MAX_PURCHASE_IMAGE_BYTES,
} from '@/lib/purchase-requests';
import { detectImageType } from '@/lib/stock-photo';

export async function POST(request: Request) {
  try {
    verifyOrigin(request.headers.get('origin'));
    const { user } = await operationalSession({ allowManager: true });
    if (!['TI', 'ADMIN'].includes(user.role)) throw new AppError('Página não encontrada.', 404);
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data;'))
      throw new AppError('Envie o formulário com o orçamento opcional.', 415);
    const length = request.headers.get('content-length');
    if (length === null) throw new AppError('Informe o tamanho do envio.', 411);
    if (!/^\d+$/.test(length) || Number(length) > MAX_PURCHASE_PDF_BYTES + 64 * 1024)
      throw new AppError('O envio passa do tamanho permitido.', 413);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError('Formulário inválido.');
    }
    // Input sem seleção chega como parte vazia sem nome, que o parser entrega como texto vazio.
    const files = form.getAll('attachment').filter((item) => item !== '');
    if (files.length > 1) throw new AppError('Envie no máximo um orçamento.');
    const file = files[0];
    if (file !== undefined && !(file instanceof File))
      throw new AppError('Envie o orçamento como arquivo PDF ou imagem.');
    let attachment: Parameters<typeof createPurchaseRequest>[2] = null;
    // O input file sem seleção envia um arquivo vazio e sem nome.
    if (file instanceof File && (file.name !== '' || file.size !== 0)) {
      if (file.size > MAX_PURCHASE_PDF_BYTES) throw new AppError('O anexo passa de 5 MB.', 413);
      const data = Buffer.from(await file.arrayBuffer());
      const isPdf = data.subarray(0, 5).equals(Buffer.from('%PDF-'));
      if (!isPdf && !detectImageType(data))
        throw new AppError('Envie um PDF ou uma imagem JPEG, PNG ou WebP.');
      if (!isPdf && data.length > MAX_PURCHASE_IMAGE_BYTES)
        throw new AppError('A imagem passa de 4 MB.', 413);
      attachment = {
        kind: isPdf ? 'PDF' : 'IMAGEM',
        mime: file.type,
        data,
        size: data.length,
        originalName: file.name,
      };
    }
    const text = (key: string) => {
      const value = form.get(key);
      if (value instanceof File) throw new AppError('Os campos do pedido devem conter texto.');
      return value ?? '';
    };
    const created = await createPurchaseRequest(
      user.id,
      {
        companyId: text('companyId'),
        unitId: text('unitId'),
        usageLocation: text('usageLocation'),
        item: text('item'),
        quantity: text('quantity'),
        measure: text('measure'),
        reason: text('reason'),
        ticketId: text('ticketId'),
      },
      attachment,
    );
    return Response.json({ id: created.id }, { status: 201, headers: privateHeaders });
  } catch (error) {
    return apiError(error);
  }
}
