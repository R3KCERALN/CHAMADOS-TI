import type { WorkOrderAttachmentKind } from '../generated/prisma/client';

export const MAX_WORK_ORDER_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_WORK_ORDER_IMAGE_BYTES = 4 * 1024 * 1024;
export const WORK_ORDER_RETENTION_DAYS = 45;

export type WorkOrderAttachmentInput = {
  kind: WorkOrderAttachmentKind;
  mime: 'application/pdf' | 'image/webp';
  data: Buffer;
  size: number;
  originalName?: string;
};
