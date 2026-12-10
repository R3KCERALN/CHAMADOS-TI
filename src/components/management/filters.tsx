'use client';
import { LocationFilter } from '@/components/location-fields';
import { useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  AutoApplyForm,
  UrlSyncedFields,
  FilterValidationMessage,
} from '@/components/filters/auto-apply-form';
import { FilterDrawer } from '@/components/filters/filter-drawer';
import { ActiveFilterChips } from '@/components/filters/active-filter-chips';
import { buildFilterQuery, countActiveFilters, isValidDateRange } from '@/lib/filter-query';
import { organizationLabels as labels } from '@/lib/organization-labels';
import type { analyticsOptions } from '@/lib/analytics-service';
import { complexityLabels, statusLabels } from '@/lib/labels';
const presets = {
  hoje: 'Hoje',
  '7dias': 'Últimos 7 dias',
  '30dias': 'Últimos 30 dias',
  mes: 'Este mês',
  anterior: 'Mês anterior',
  personalizado: 'Personalizado',
};
type ManagementFilterProps = {
  options: Awaited<ReturnType<typeof analyticsOptions>>;
  values: Record<string, string>;
  lockedTechnician?: string;
  lockedCompany?: string;
  showChips?: boolean;
};
const filterKeys = [
  'company',
  'unit',
  'periodo',
  'inicio',
  'fim',
  'team',
  'department',
  'technician',
  'category',
  'complexity',
  'status',
];

export function ManagementFilters({
  options,
  values,
  lockedTechnician,
  lockedCompany,
  showChips = true,
}: ManagementFilterProps) {
  const path = usePathname();
  const search = useSearchParams();
  // values is the page's server snapshot, never a live client snapshot of stale fields.
  // Company detail injects its route id even when company is absent from the URL.
  const serverQuery = new URLSearchParams(
    Object.entries(values).filter(
      ([key]) => key !== 'company' || !lockedCompany || search.has('company'),
    ),
  ).toString();
  const active = Object.fromEntries(filterKeys.map((key) => [key, search.get(key) || '']));
  if (active.periodo === '30dias') active.periodo = '';
  if (lockedTechnician) active.technician = '';
  if (lockedCompany) active.company = '';
  const count = countActiveFilters(active, ['inicio', 'fim']);
  const hrefWithout = (keys: string[]) => {
    const query = buildFilterQuery(search, { drop: [...keys, 'pagina', 'aviso'] });
    return `${path}${query ? `?${query}` : ''}`;
  };
  const named = <T extends { id: string }>(
    items: T[],
    value: string,
    label: (item: T) => string,
  ) => {
    const item = items.find((item) => item.id === value);
    return item ? label(item) : 'Não disponível';
  };
  const chipLabels: Record<string, [string, string]> = {
    company: [
      labels.company,
      active.company === 'none'
        ? labels.noCompany
        : named(
            options.companies,
            active.company,
            (c) => `${c.displayName}${c.active === false ? ' (inativa)' : ''}`,
          ),
    ],
    unit: [
      labels.unit,
      active.unit === 'none'
        ? labels.noUnit
        : named(
            options.companies.flatMap((c) => c.units),
            active.unit,
            (u) => `${u.name}${u.active === false ? ' (inativa)' : ''}`,
          ),
    ],
    periodo: ['Período', presets[active.periodo as keyof typeof presets] || 'Não disponível'],
    team: ['Equipe', named(options.teams, active.team, (t) => t.name)],
    department: ['Setor', named(options.departments, active.department, (d) => d.name)],
    technician: [
      'Técnico',
      named(
        options.technicians,
        active.technician,
        (t) => `${t.name}${!t.active ? ' (inativo)' : ''}`,
      ),
    ],
    category: [
      'Categoria',
      active.category === 'none'
        ? 'Sem categoria'
        : named(
            options.categories,
            active.category,
            (c) => `${c.name}${!c.active ? ' (inativa)' : ''}`,
          ),
    ],
    complexity: [
      'Complexidade',
      active.complexity === 'none'
        ? 'Não classificada'
        : complexityLabels[active.complexity as keyof typeof complexityLabels] || 'Não disponível',
    ],
    status: [
      'Status',
      statusLabels[active.status as keyof typeof statusLabels] || 'Não disponível',
    ],
  };
  const chips = Object.entries(chipLabels)
    .filter(([key]) => active[key])
    .map(([key, [label, value]]) => ({
      id: key,
      label: `${label}: ${value}`,
      href: hrefWithout(key === 'periodo' ? ['periodo', 'inicio', 'fim'] : [key]),
    }));
  return (
    <>
      <AutoApplyForm
        path={path}
        className="auto-apply-form management-filter-bar"
        validationInChildren
        validate={(data) => {
          if (data.get('periodo') !== 'personalizado') return null;
          const from = String(data.get('inicio') || '');
          const to = String(data.get('fim') || '');
          if (!isValidDateRange(from, to))
            return 'Informe as duas datas válidas, com a data inicial anterior ou igual à final.';
          if (Number(from.slice(0, 4)) < 1900) return 'Informe datas a partir de 1900.';
          return isValidDateRange(from, to, { maxSpanDays: 366 * 5, minYear: 1900 })
            ? null
            : 'Informe um intervalo de até cinco anos.';
        }}
      >
        {Array.from(search)
          .filter(
            ([key]) => !filterKeys.includes(key) && !['carteira', 'pagina', 'aviso'].includes(key),
          )
          .map(([key, value], index) => (
            <input key={`${key}-${index}`} type="hidden" name={key} value={value} />
          ))}
        <input type="hidden" name="carteira" value={search.get('carteira') || ''} />
        <FilterDrawer
          activeCount={count}
          clearHref={hrefWithout(filterKeys)}
          footerNote={<span>Período para movimentos; backlog é a posição atual.</span>}
        >
          <UrlSyncedFields serverQuery={serverQuery}>
            <ManagementFilterFields
              options={options}
              values={values}
              lockedTechnician={lockedTechnician}
              lockedCompany={lockedCompany}
            />
          </UrlSyncedFields>
        </FilterDrawer>
      </AutoApplyForm>
      {showChips && <ActiveFilterChips chips={chips} />}
    </>
  );
}

function ManagementFilterFields({
  options,
  values,
  lockedTechnician,
  lockedCompany,
}: ManagementFilterProps) {
  const [period, setPeriod] = useState(values.periodo || '30dias');
  const [dates, setDates] = useState({ inicio: values.inicio || '', fim: values.fim || '' });
  return (
    <div className="drawer-filter-fields">
      <LocationFilter
        companies={options.companies}
        company={lockedCompany || values.company}
        unit={values.unit}
        locked={!!lockedCompany}
      />
      <div className="field">
        <label htmlFor="periodo">Período</label>
        <select
          id="periodo"
          name="periodo"
          value={period}
          onChange={(e) => {
            setPeriod(e.target.value);
            setDates({ inicio: '', fim: '' });
          }}
        >
          {Object.entries(presets).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {period === 'personalizado' && (
        <>
          <div className="field">
            <label htmlFor="inicio">Data inicial</label>
            <input
              id="inicio"
              name="inicio"
              type="date"
              required
              value={dates.inicio}
              onChange={(e) => setDates({ ...dates, inicio: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="fim">Data final</label>
            <input
              id="fim"
              name="fim"
              type="date"
              required
              value={dates.fim}
              onChange={(e) => setDates({ ...dates, fim: e.target.value })}
            />
          </div>
        </>
      )}
      {period === 'personalizado' && Boolean(dates.inicio || dates.fim) && (
        <FilterValidationMessage />
      )}
      <div className="field">
        <label htmlFor="team">Equipe</label>
        <select id="team" name="team" defaultValue={values.team || ''}>
          <option value="">Todas as equipes</option>
          {options.teams.map((t) => (
            <option value={t.id} key={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="department">Setor solicitante</label>
        <select id="department" name="department" defaultValue={values.department || ''}>
          <option value="">Todos os setores</option>
          {options.departments.map((d) => (
            <option value={d.id} key={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>
      {lockedTechnician ? (
        <input type="hidden" name="technician" value={lockedTechnician} />
      ) : (
        <div className="field">
          <label htmlFor="technician">Técnico</label>
          <select id="technician" name="technician" defaultValue={values.technician || ''}>
            <option value="">Toda a equipe</option>
            {options.technicians.map((t) => (
              <option value={t.id} key={t.id}>
                {t.name}
                {!t.active ? ' (inativo)' : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="field">
        <label htmlFor="category">Categoria</label>
        <select id="category" name="category" defaultValue={values.category || ''}>
          <option value="">Todas as categorias</option>
          <option value="none">Sem categoria</option>
          {options.categories.map((c) => (
            <option value={c.id} key={c.id}>
              {c.name}
              {!c.active ? ' (inativa)' : ''}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="complexity">Complexidade</label>
        <select id="complexity" name="complexity" defaultValue={values.complexity || ''}>
          <option value="">Todas</option>
          <option value="none">Não classificada</option>
          {Object.entries(complexityLabels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="status">Status atual</label>
        <select id="status" name="status" defaultValue={values.status || ''}>
          <option value="">Todos</option>
          {Object.entries(statusLabels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
