import { AppError } from './errors';

export function verifyJsonContentLength(headers: Headers): void {
  const length = headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 256 * 1024))
    throw new AppError('Dados excedem o limite.', 413);
}
