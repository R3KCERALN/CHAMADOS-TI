export function photoSelectionError(count: number, max = 3): string {
  return count > max ? `Selecione no máximo ${max} foto${max === 1 ? '' : 's'}.` : '';
}

export function photoUploadError(body: string): string {
  const fallback = 'Não foi possível enviar as fotos. Tente novamente.';
  if (!body.trim()) return fallback;
  try {
    const result: unknown = JSON.parse(body);
    if (result && typeof result === 'object') {
      for (const key of ['error', 'message']) {
        const message = (result as Record<string, unknown>)[key];
        if (typeof message === 'string' && message.trim()) return message;
      }
    }
    return fallback;
  } catch {
    return body;
  }
}
