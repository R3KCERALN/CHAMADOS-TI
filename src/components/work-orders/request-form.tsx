'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export function WorkOrderRequestForm({
  technicians,
}: {
  technicians: { id: string; name: string }[];
}) {
  const router = useRouter();
  const busy = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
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
          const response = await fetch('/api/os', { method: 'POST', body: data });
          const result = await response.json();
          if (!response.ok) {
            showError(
              typeof result?.error === 'string' ? result.error : 'Não foi possível registrar a OS.',
            );
            return;
          }
          if (typeof result?.id !== 'string' || !result.id) {
            showError('Não foi possível confirmar o registro da OS.');
            return;
          }
          router.push(`/os/${encodeURIComponent(result.id)}?criado=1`);
          router.refresh();
        } catch {
          showError('Não foi possível enviar a OS. Verifique sua conexão e tente novamente.');
        } finally {
          busy.current = false;
          setPending(false);
        }
      }}
    >
      {!technicians.length && (
        <p className="notice">
          Nenhum técnico ativo da Manutenção disponível. Peça ao administrador para conferir o
          cadastro da equipe.
        </p>
      )}
      {error && (
        <p className="notice error" role="alert" tabIndex={-1} ref={errorRef}>
          {error}
        </p>
      )}
      <fieldset className="form-stack work-order-fields" disabled={pending || !technicians.length}>
        <legend className="sr-only">Dados da ordem de serviço</legend>
        <div className="field">
          <label htmlFor="productType">Tipo do produto</label>
          <input
            id="productType"
            name="productType"
            minLength={2}
            maxLength={60}
            required
            placeholder="Ex.: Televisor"
          />
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="productBrand">Marca</label>
            <input id="productBrand" name="productBrand" minLength={2} maxLength={60} required />
          </div>
          <div className="field">
            <label htmlFor="productModel">Modelo</label>
            <input id="productModel" name="productModel" minLength={2} maxLength={60} required />
          </div>
        </div>
        <div className="field">
          <label htmlFor="serialNumber">Número de série (opcional)</label>
          <input id="serialNumber" name="serialNumber" maxLength={60} />
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="customerName">Nome do cliente</label>
            <input
              id="customerName"
              name="customerName"
              minLength={2}
              maxLength={100}
              required
              autoComplete="off"
            />
          </div>
          <div className="field">
            <label htmlFor="customerPhone">Telefone do cliente</label>
            <input
              id="customerPhone"
              name="customerPhone"
              type="tel"
              minLength={8}
              maxLength={20}
              required
              placeholder="Ex.: (91) 90000-0000"
              aria-describedby="phone-hint"
            />
            <p id="phone-hint" className="field-hint">
              Use dígitos, espaços, parênteses, hífen ou +.
            </p>
          </div>
        </div>
        <div className="field">
          <label htmlFor="reportedDefect">Defeito relatado</label>
          <textarea
            id="reportedDefect"
            name="reportedDefect"
            rows={4}
            required
            minLength={10}
            maxLength={500}
            aria-describedby="defect-hint"
          />
          <p id="defect-hint" className="field-hint">
            Descreva o problema, de 10 a 500 caracteres.
          </p>
        </div>
        <div className="field">
          <label htmlFor="assigneeId">Técnico responsável</label>
          <select id="assigneeId" name="assigneeId" required defaultValue="">
            <option value="" disabled>
              Selecione um técnico da Manutenção
            </option>
            {technicians.map((tech) => (
              <option key={tech.id} value={tech.id}>
                {tech.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="attachment">Pedido (PDF ou imagem)</label>
          <input
            id="attachment"
            name="attachment"
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            required
            aria-describedby="attachment-hint"
          />
          <p id="attachment-hint" className="field-hint">
            Um arquivo obrigatório: PDF de até 5 MB ou imagem JPEG, PNG ou WebP de até 4 MB.
          </p>
        </div>
        <button
          className="button primary button-large"
          type="submit"
          disabled={pending || !technicians.length}
        >
          {pending ? 'Enviando OS…' : 'Abrir OS'}
        </button>
      </fieldset>
    </form>
  );
}
