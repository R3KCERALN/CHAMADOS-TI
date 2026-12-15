import { fleetEnabled } from '@/lib/teams';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { organizationLabels as labels } from '@/lib/organization-labels';
import { ActionForm, FieldError, Submit } from '@/components/form';
import { vehicleAction } from '@/app/actions';
import { Pagination } from '@/components/pagination';
import { adminVehicles, vehicleLabel } from '@/lib/vehicle-service';
import type { SearchParams } from '@/lib/period';
type Vehicle = {
  id: string;
  code: string;
  description: string;
  companyId: string | null;
  active: boolean;
};
function Fields({
  vehicle,
  companies,
}: {
  vehicle?: Vehicle;
  companies: { id: string; displayName: string }[];
}) {
  const id = vehicle?.id || 'new';
  return (
    <>
      {vehicle && <input name="id" type="hidden" value={id} />}
      {vehicle ? (
        <p>
          Placa ou código: <strong>{vehicle.code}</strong>
        </p>
      ) : (
        <div className="field">
          <label htmlFor={`code-${id}`}>Placa ou código</label>
          <input
            id={`code-${id}`}
            name="code"
            required
            maxLength={12}
            autoCapitalize="characters"
            aria-describedby={`code-${id}-error`}
          />
          <FieldError name="code" id={`code-${id}-error`} />
        </div>
      )}
      <div className="field">
        <label htmlFor={`description-${id}`}>Descrição</label>
        <input
          id={`description-${id}`}
          name="description"
          required
          minLength={2}
          maxLength={40}
          defaultValue={vehicle?.description}
          aria-describedby={`description-${id}-error`}
        />
        <FieldError name="description" id={`description-${id}-error`} />
      </div>
      <div className="field">
        <label htmlFor={`company-${id}`}>{labels.company}</label>
        <select id={`company-${id}`} name="companyId" defaultValue={vehicle?.companyId || ''}>
          <option value="">Sem {labels.company.toLowerCase()}</option>
          {companies.map((company) => (
            <option key={company.id} value={company.id}>
              {company.displayName}
            </option>
          ))}
        </select>
      </div>
      {vehicle && (
        <div className="field">
          <label>
            <input type="checkbox" name="active" defaultChecked={vehicle.active} /> Ativo
          </label>
        </div>
      )}
    </>
  );
}
export default async function VehiclesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  if (!fleetEnabled()) notFound();
  if (user.role !== 'ADMIN') notFound();
  const params = await searchParams;
  const [{ rows, page, total }, activeCompanies] = await Promise.all([
    adminVehicles(user.id, params),
    db.company.findMany({
      where: { organizationId: user.organizationId, active: true },
      select: { id: true, displayName: true },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    }),
  ]);
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">ADMINISTRAÇÃO</span>
          <h1>Veículos</h1>
          <p>
            Organização atual: <strong>{user.organization.name}</strong>
          </p>
        </div>
      </div>
      <section className="panel padded">
        <h2>Criar veículo</h2>
        <ActionForm action={vehicleAction}>
          <Fields companies={activeCompanies} />
          <Submit>Criar veículo</Submit>
        </ActionForm>
      </section>
      <form className="search-form" role="search">
        <input
          name="q"
          aria-label="Buscar veículo"
          placeholder="Buscar por placa, código ou descrição"
          defaultValue={String(params.q || '')}
          maxLength={100}
        />
        <button className="button secondary">Buscar</button>
      </form>
      <div className="category-grid">
        {rows.map((vehicle) => {
          // An inactive branch stays selectable only for the vehicles that already use it.
          const companies =
            vehicle.companyId && !activeCompanies.some((c) => c.id === vehicle.companyId)
              ? [
                  ...activeCompanies,
                  { id: vehicle.companyId, displayName: vehicle.company?.displayName || '' },
                ]
              : activeCompanies;
          return (
            <section className="panel padded" key={vehicle.id}>
              <h2>{vehicleLabel(vehicle)}</h2>
              <ActionForm action={vehicleAction}>
                <Fields vehicle={vehicle} companies={companies} />
                <Submit className="button secondary">Salvar veículo</Submit>
              </ActionForm>
            </section>
          );
        })}
      </div>
      <Pagination path="/admin/veiculos" params={params} page={page} total={total} size={50} />
    </>
  );
}
