import { ticketAction } from '@/app/actions';
import { ActionForm, FieldError, Submit } from '@/components/form';
import { Hidden } from './hidden';
import { Fragment } from 'react';
import { LocationFields, type LocationCompany } from '@/components/location-fields';
import { VehicleField, type VehicleChoice } from '@/components/vehicle-field';
import { complexityLabels } from '@/lib/labels';
import type { Complexity } from '@/generated/prisma/client';

export function DataFormsPanel({
  id,
  companyId,
  unitId,
  companies,
  locationLabel,
  showVehicleSection,
  showVehicleNotice,
  canSetVehicle,
  vehicleId,
  vehicleChoices,
  categoryId,
  complexity,
  categories,
}: {
  id: string;
  companyId: string | null;
  unitId: string | null;
  companies: LocationCompany[];
  locationLabel: string;
  showVehicleSection: boolean;
  showVehicleNotice: boolean;
  canSetVehicle: boolean;
  vehicleId: string | null;
  vehicleChoices: VehicleChoice[];
  categoryId: string | null;
  complexity: Complexity | null;
  categories: { id: string; name: string; active: boolean }[];
}) {
  return (
    <section className="panel padded">
      <details className="ticket-data-details">
        <summary>
          <h2>Localização</h2>
          <span>{locationLabel}</span>
        </summary>
        <ActionForm action={ticketAction}>
          <input type="hidden" name="ticketId" value={id} />
          <input type="hidden" name="intent" value="location" />
          {/* Key the fields, not the form: refreshed values replace stale ones and the
                    form keeps its success message. */}
          <LocationFields
            key={`location-${companyId}-${unitId}`}
            companies={companies}
            initialCompanyId={companyId}
            initialUnitId={unitId}
          />
          <Submit className="button secondary">Corrigir localização</Submit>
        </ActionForm>
      </details>
      {showVehicleSection && (
        <>
          <h2>Veículo</h2>
          {showVehicleNotice && (
            <p className="notice" role="status">
              Informe o veículo
            </p>
          )}
          {canSetVehicle && (
            <ActionForm action={ticketAction}>
              <Hidden id={id} intent="vehicle" />
              <Fragment key={`vehicle-${vehicleId}`}>
                <VehicleField vehicles={vehicleChoices} defaultId={vehicleId || ''} />
              </Fragment>
              <Submit className="button secondary">Salvar veículo</Submit>
            </ActionForm>
          )}
        </>
      )}
      <details className="ticket-data-details">
        <summary>
          <h2>Classificação técnica</h2>
          <span>
            {categories.find((c) => c.id === categoryId)?.name || 'Sem categoria'} ·{' '}
            {complexity ? complexityLabels[complexity] : 'Não classificada'}
          </span>
        </summary>
        <p className="muted small">Opcional. Não altera o impacto informado pelo solicitante.</p>
        <ActionForm action={ticketAction}>
          <Hidden id={id} intent="classify" />
          <Fragment key={`classify-${categoryId}-${complexity}`}>
            <div className="field">
              <label htmlFor="technical-category">Categoria técnica</label>
              <select
                id="technical-category"
                name="categoryId"
                defaultValue={categoryId || ''}
                aria-describedby="categoryId-error"
              >
                <option value="">Sem categoria</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {!c.active ? ' (inativa)' : ''}
                  </option>
                ))}
              </select>
              <FieldError name="categoryId" id="categoryId-error" />
            </div>
            <div className="field">
              <label htmlFor="technical-complexity">Complexidade operacional</label>
              <select
                id="technical-complexity"
                name="complexity"
                defaultValue={complexity || ''}
                aria-describedby="complexity-error"
              >
                <option value="">Não classificada</option>
                {Object.entries(complexityLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <FieldError name="complexity" id="complexity-error" />
            </div>
          </Fragment>
          <Submit className="button secondary">Salvar classificação</Submit>
        </ActionForm>
      </details>
    </section>
  );
}
