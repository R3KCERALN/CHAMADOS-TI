import Link from 'next/link';
import type { SearchParams } from '@/lib/period';
import { buildHistoryQuery } from './query';
import styles from './history.module.css';

export function HistoryTabs({
  path,
  params,
  active,
  label,
}: {
  path: string;
  params: SearchParams;
  active: 'abertos' | 'historico';
  label: string;
}) {
  return (
    <nav className={`tabs ${styles.tabs}`} aria-label={label}>
      {(
        [
          ['abertos', 'Em aberto'],
          ['historico', 'Histórico'],
        ] as const
      ).map(([key, text]) => {
        const query = buildHistoryQuery(params, { aba: key });
        return (
          <Link
            key={key}
            href={`${path}${query ? `?${query}` : ''}`}
            className={active === key ? 'active' : ''}
            aria-current={active === key ? 'page' : undefined}
          >
            {text}
          </Link>
        );
      })}
    </nav>
  );
}
