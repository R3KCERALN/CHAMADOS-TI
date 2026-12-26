import type { SearchParams } from '../../lib/period';
import { buildFilterQuery } from '../../lib/filter-query';

export function buildHistoryQuery(
  params: SearchParams,
  changes: Record<string, string> = {},
): string {
  const next = Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
  Object.assign(next, changes);
  if (next.aba === 'abertos') delete next.aba;
  if ('periodo' in changes && changes.periodo !== 'personalizado') {
    delete next.inicio;
    delete next.fim;
  }
  return buildFilterQuery(Object.entries(next), { drop: ['pagina', 'page', 'movida', 'aviso'] });
}
