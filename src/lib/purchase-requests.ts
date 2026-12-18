import type { PurchaseAttachmentKind } from '../generated/prisma/client';

export const MAX_PURCHASE_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_PURCHASE_IMAGE_BYTES = 4 * 1024 * 1024;

export type PurchaseAttachmentInput = {
  kind: PurchaseAttachmentKind;
  mime: 'application/pdf' | 'image/webp';
  data: Buffer;
  size: number;
  originalName?: string;
};
