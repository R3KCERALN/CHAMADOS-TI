import sharp from 'sharp';
import { AppError } from './errors';
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
export const PHOTO_TARGET_BYTES = 400 * 1024;
export type ProcessedPhoto = { data: Buffer; mime: 'image/webp'; size: number };
export function detectImageType(
  bytes: Uint8Array,
): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const b = Buffer.from(bytes);
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (
    b.length >= 12 &&
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  return null;
}
export async function processAuthorizationPhoto(bytes: Uint8Array): Promise<ProcessedPhoto> {
  if (bytes.length > MAX_PHOTO_BYTES)
    throw new AppError('A foto passa de 4 MB. Tire um print menor ou reduza a imagem.');
  if (!detectImageType(bytes)) throw new AppError('Envie uma imagem JPEG, PNG ou WebP.');
  try {
    const decoded = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' })
      .rotate()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const pipeline = sharp(decoded.data, { raw: decoded.info });
    let smallest: Buffer | undefined;
    for (const [side, quality] of [
      [1600, 80],
      [1600, 65],
      [1600, 50],
      [1200, 65],
      [1200, 50],
      [800, 50],
    ]) {
      const data = await pipeline
        .clone()
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
        .webp({ quality })
        .toBuffer();
      if (!smallest || data.length < smallest.length) smallest = data;
      if (data.length <= PHOTO_TARGET_BYTES) return { data, mime: 'image/webp', size: data.length };
    }
    if (smallest && smallest.length <= 2 * 1024 * 1024)
      return { data: smallest, mime: 'image/webp', size: smallest.length };
  } catch {
    throw new AppError('Não foi possível ler esta imagem.');
  }
  throw new AppError('A foto ficou muito grande. Tire um print menor ou reduza a imagem.');
}
