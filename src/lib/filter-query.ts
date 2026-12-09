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

export function isValidDateRange(from: string, to: string): boolean {
  const isValidDate = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };

  return isValidDate(from) && isValidDate(to) && from <= to;
}
