'use client';

import { useId, useState } from 'react';
import type { SearchParams } from '@/lib/period';
import { periodLabels } from '@/lib/period';
import { isValidDateRange } from '@/lib/filter-query';
import { buildHistoryQuery } from './query';
import styles from './history.module.css';

export function HistoryPeriodFilter({
  path,
  params,
  technicians,
}: {
  path: string;
  params: SearchParams;
  technicians?: { id: string; name: string; active: boolean }[];
}) {
  const id = useId();
  const value = (name: string) =>
    typeof params[name] === 'string' ? (params[name] as string) : '';
  const [period, setPeriod] = useState(value('periodo') || '30dias');
  const [error, setError] = useState('');
  const preserved = new URLSearchParams(
    buildHistoryQuery(params, {
      periodo: '',
      inicio: '',
      fim: '',
      technician: '',
    }),
  );
  return (
    <form
      method="get"
      action={path}
      className={`panel padded ${styles.filters}`}
      aria-label="Filtrar histórico"
      onChange={() => setError('')}
      onSubmit={(event) => {
        if (period !== 'personalizado') return;
        const data = new FormData(event.currentTarget);
        if (
          !isValidDateRange(String(data.get('inicio') || ''), String(data.get('fim') || ''), {
            maxSpanDays: 366 * 5,
          })
        ) {
          event.preventDefault();
          setError(
            'Informe datas válidas, com a inicial anterior ou igual à final, em um intervalo de até cinco anos.',
          );
        }
      }}
    >
      {Array.from(preserved).map(([name, item]) => (
        <input key={name} type="hidden" name={name} value={item} />
      ))}
      <div className="field">
        <label htmlFor={`${id}-periodo`}>Período</label>
        <select
          id={`${id}-periodo`}
          name="periodo"
          value={period}
          onChange={(event) => setPeriod(event.target.value)}
        >
          {Object.entries(periodLabels).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      </div>
      {period === 'personalizado' && (
        <>
          <div className="field">
            <label htmlFor={`${id}-inicio`}>Data inicial</label>
            <input
              id={`${id}-inicio`}
              name="inicio"
              type="date"
              required
              defaultValue={value('inicio')}
              aria-describedby={error ? `${id}-error` : undefined}
              aria-invalid={!!error}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-fim`}>Data final</label>
            <input
              id={`${id}-fim`}
              name="fim"
              type="date"
              required
              defaultValue={value('fim')}
              aria-describedby={error ? `${id}-error` : undefined}
              aria-invalid={!!error}
            />
          </div>
        </>
      )}
      {technicians && (
        <div className="field">
          <label htmlFor={`${id}-technician`}>Técnico</label>
          <select id={`${id}-technician`} name="technician" defaultValue={value('technician')}>
            <option value="">Todos os técnicos</option>
            {technicians.map((tech) => (
              <option key={tech.id} value={tech.id}>
                {tech.name}
                {tech.active ? '' : ' (inativo)'}
              </option>
            ))}
          </select>
        </div>
      )}
      <button type="submit" className="button secondary">
        Filtrar
      </button>
      {error && (
        <p id={`${id}-error`} role="alert" className={`notice error ${styles.error}`}>
          {error}
        </p>
      )}
    </form>
  );
}
