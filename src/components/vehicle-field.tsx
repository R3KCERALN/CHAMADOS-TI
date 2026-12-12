'use client';
import { useId, useState } from 'react';
import { FieldError } from './form';
export type VehicleChoice = { id: string; code: string; label: string };
// Remove separadores e põe em caixa alta: "abc-1d23" encontra ABC1D23.
const compact = (text: string) => text.replace(/[\s.\-]/g, '').toUpperCase();
// Combobox simples (input + datalist): a busca por código ou descrição é do navegador. O servidor
// só recebe o id do veículo, no campo escondido `vehicleId`; o texto digitado vai em `vehicleLabel`
// (ignorado pelo servidor) para o formulário restaurar o que foi digitado depois de um erro.
export function VehicleField({
  vehicles,
  defaultId = '',
}: {
  vehicles: VehicleChoice[];
  defaultId?: string;
}) {
  const uid = useId();
  const [id, setId] = useState(vehicles.some((v) => v.id === defaultId) ? defaultId : '');
  const initial = vehicles.find((v) => v.id === id)?.label ?? '';
  const match = (text: string) => {
    const typed = text.trim().toLowerCase();
    const code = compact(text);
    return vehicles.find((v) => v.label.toLowerCase() === typed || v.code === code);
  };
  if (vehicles.length === 0)
    return (
      <div className="field">
        <label htmlFor={`${uid}-input`}>Veículo</label>
        {/* Controle obrigatório, vazio e só para leitores de tela: o navegador bloqueia o envio e a
            mensagem de validade explica o motivo. O servidor também recusa sem veículo. */}
        <input
          id={`${uid}-input`}
          name="vehicleLabel"
          type="text"
          className="sr-only"
          required
          aria-describedby={`${uid}-empty ${uid}-error`}
          ref={(input) =>
            input?.setCustomValidity('Nenhum veículo cadastrado. Avise o administrador.')
          }
        />
        <input type="hidden" name="vehicleId" value="" />
        <p id={`${uid}-empty`} className="field-hint">
          Nenhum veículo cadastrado. Avise o administrador para cadastrar o veículo antes de abrir
          chamados para a Frota.
        </p>
        <FieldError name="vehicleId" id={`${uid}-error`} />
      </div>
    );
  return (
    <div className="field">
      <label htmlFor={`${uid}-input`}>Veículo</label>
      <input
        id={`${uid}-input`}
        name="vehicleLabel"
        type="text"
        list={`${uid}-list`}
        defaultValue={initial}
        placeholder="Digite a placa, o código ou o nome"
        autoComplete="off"
        autoCapitalize="characters"
        required
        aria-describedby={`${uid}-hint ${uid}-error`}
        onChange={(event) => {
          const chosen = match(event.target.value);
          setId(chosen?.id ?? '');
          event.target.setCustomValidity(
            chosen || !event.target.value ? '' : 'Escolha um veículo da lista.',
          );
        }}
      />
      <datalist id={`${uid}-list`}>
        {vehicles.map((v) => (
          <option key={v.id} value={v.label} />
        ))}
      </datalist>
      <input type="hidden" name="vehicleId" value={id} />
      <p id={`${uid}-hint`} className="field-hint">
        Busque pela placa, pelo código ou pela descrição e escolha na lista.
      </p>
      <FieldError name="vehicleId" id={`${uid}-error`} />
    </div>
  );
}
