export function buildFilterQuery(
  entries: Iterable<[string, string]>,
  options?: { drop?: string[] },
): string {
  const params = new URLSearchParams();
  const drop = options?.drop ?? ['pagina'];

  for (const [key, value] of new Map(entries)) {
    const trimmed = value.trim();
    if (trimmed && !drop.includes(key)) params.set(key, trimmed);
  }

  params.sort();
  return params.toString();
}

export function countActiveFilters(
  values: Record<string, string | undefined>,
  ignore: string[],
): number {
  return Object.entries(values).filter(([key, value]) => !ignore.includes(key) && value?.trim())
    .length;
}

// Limits are opt-in: existing callers retain calendar/order validation only.
// maxSpanDays includes the final day, matching resolvePeriod's exclusive end.
export function isValidDateRange(
  from: string,
  to: string,
  options?: { maxSpanDays?: number; minYear?: number },
): boolean {
  const isValidDate = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };

  if (!isValidDate(from) || !isValidDate(to) || from > to) return false;
  if (options?.minYear !== undefined && Number(from.slice(0, 4)) < options.minYear) return false;
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`) + 86400000;
  return options?.maxSpanDays === undefined || end - start <= options.maxSpanDays * 86400000;
}
