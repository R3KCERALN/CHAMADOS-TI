'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { LocationCompany } from '@/components/location-fields';
import { purchaseUnits } from '@/lib/purchase-ui';
import { resolvePurchaseTicketNumber } from '@/app/(private)/pedidos/actions';

export function PurchaseRequestForm({ companies }: { companies: LocationCompany[] }) {
  const router = useRouter();
  const busy = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [company, setCompany] = useState('');
  const [unit, setUnit] = useState('');
  const units = purchaseUnits(companies, company);
  const showError = (message: string) => {
    setError(message);
    requestAnimationFrame(() => errorRef.current?.focus());
  };
  return (
    <form
      className="form-stack"
      aria-busy={pending}
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy.current) return;
        const data = new FormData(event.currentTarget);
        busy.current = true;
        setPending(true);
        setError('');
        try {
          const number = String(data.get('ticketNumber') || '').trim();
          data.delete('ticketNumber');
          if (number) {
            const ticket = await resolvePurchaseTicketNumber(number);
            if (ticket.error || !ticket.id) {
              showError(ticket.error || 'Chamado não encontrado.');
              return;
            }
            data.set('ticketId', ticket.id);
          }
          const response = await fetch('/api/pedidos-compra', { method: 'POST', body: data });
          const result = await response.json();
          if (!response.ok) {
            showError(
              typeof result.error === 'string'
                ? result.error
                : 'Não foi possível registrar o pedido.',
            );
            return;
          }
          if (typeof result.id !== 'string' || !result.id) {
            showError('Não foi possível confirmar o registro do pedido.');
            return;
          }
          router.push(`/pedidos/${encodeURIComponent(result.id)}?criado=1`);
          router.refresh();
        } catch {
          showError('Não foi possível enviar o pedido. Verifique sua conexão e tente novamente.');
        } finally {
          busy.current = false;
          setPending(false);
        }
      }}
    >
      {!companies.length && (
        <p className="notice">
          Nenhuma filial ativa disponível. Peça ao administrador para cadastrar uma filial.
        </p>
      )}
      {error && (
        <p className="notice error" role="alert" tabIndex={-1} ref={errorRef}>
          {error}
        </p>
      )}
      <fieldset className="form-stack purchase-fields" disabled={pending || !companies.length}>
        <legend className="sr-only">Dados do pedido</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="companyId">Filial</label>
            <select
              id="companyId"
              name="companyId"
              required
              value={company}
              onChange={(event) => {
                setCompany(event.target.value);
                setUnit('');
              }}
            >
              <option value="">Selecione a filial</option>
              {companies.map((company) => (
                <option value={company.id} key={company.id}>
                  {company.displayName}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="unitId">Unidade (opcional)</label>
            <select
              id="unitId"
              name="unitId"
              value={unit}
              disabled={!company}
              aria-describedby="unit-hint"
              onChange={(event) => setUnit(event.target.value)}
            >
              <option value="">Não está na lista</option>
              {units.map((unit) => (
                <option value={unit.id} key={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
            <p id="unit-hint" className="field-hint">
              Se a unidade não estiver cadastrada, descreva o ponto exato no local de uso.
            </p>
          </div>
        </div>
        <div className="field">
          <label htmlFor="usageLocation">Local de uso dentro da filial</label>
          <input
            id="usageLocation"
            name="usageLocation"
            required
            minLength={3}
            maxLength={120}
            aria-describedby="usage-hint"
            placeholder="Ex.: Caixa 1"
          />
          <p id="usage-hint" className="field-hint">
            Exemplos: Caixa 1, Balcão de entregas, Ilha de celulares, Hortifrut, Padaria.
          </p>
        </div>
        <div className="field">
          <label htmlFor="item">Item</label>
          <input
            id="item"
            name="item"
            required
            minLength={2}
            maxLength={120}
            placeholder="Ex.: Cabo elétrico"
          />
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="quantity">Quantidade</label>
            <input
              id="quantity"
              name="quantity"
              required
              inputMode="decimal"
              pattern="[0-9]{1,9}([.,][0-9]{1,3})?"
              maxLength={13}
              aria-describedby="quantity-hint"
              placeholder="Ex.: 2,5"
            />
            <p id="quantity-hint" className="field-hint">
              Maior que zero, com até 3 casas decimais.
            </p>
          </div>
          <div className="field">
            <label htmlFor="measure">Unidade de medida (opcional)</label>
            <input id="measure" name="measure" maxLength={20} placeholder="Ex.: un, cx, m" />
          </div>
        </div>
        <div className="field">
          <label htmlFor="reason">Motivo</label>
          <textarea
            id="reason"
            name="reason"
            required
            minLength={10}
            maxLength={500}
            rows={4}
            aria-describedby="reason-hint"
          />
          <p id="reason-hint" className="field-hint">
            Explique por que precisa deste item, de 10 a 500 caracteres.
          </p>
        </div>
        <div className="field">
          <label htmlFor="ticketNumber">Número do chamado relacionado (opcional)</label>
          <input
            id="ticketNumber"
            name="ticketNumber"
            maxLength={20}
            placeholder="Ex.: CS-0123 ou 123"
            aria-describedby="ticket-hint"
          />
          <p id="ticket-hint" className="field-hint">
            Informe um chamado que você pode acessar.
          </p>
        </div>
        <div className="field">
          <label htmlFor="attachment">Orçamento (opcional)</label>
          <input
            id="attachment"
            name="attachment"
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            aria-describedby="attachment-hint"
          />
          <p id="attachment-hint" className="field-hint">
            Um arquivo: PDF de até 5 MB ou imagem JPEG, PNG ou WebP de até 4 MB.
          </p>
        </div>
        <button
          type="submit"
          className="button primary button-large"
          disabled={pending || !companies.length}
        >
          {pending ? 'Enviando pedido…' : 'Registrar pedido'}
        </button>
      </fieldset>
    </form>
  );
}
