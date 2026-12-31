'use client';
import { useActionState, useState } from 'react';
import { Submit } from '@/components/form';
import {
  createApiKeyAction,
  type CreateApiKeyState,
} from '@/app/(private)/admin/chaves-api/actions';

function NewKey({ value }: { value: string }) {
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');
  return (
    <div className="notice success form-stack" role="status">
      <strong>Copie agora. Esta chave não será mostrada de novo.</strong>
      <code className="new-api-key">{value}</code>
      <button
        type="button"
        className="button secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopy('done');
          } catch {
            setCopy('failed');
          }
        }}
      >
        {copy === 'done' ? 'Copiada' : 'Copiar'}
      </button>
      {copy === 'failed' && <span>Não foi possível copiar. Selecione a chave e copie.</span>}
    </div>
  );
}

export function CreateKeyForm() {
  // The previous state holds the clear key: React would post it back to the server (and Next logs
  // action arguments in development), so only the form data is forwarded.
  const [state, formAction] = useActionState(
    (_: CreateApiKeyState, form: FormData) => createApiKeyAction(form),
    {},
  );
  return (
    <form action={formAction} className="form-stack">
      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
      {state.key && <NewKey key={state.key} value={state.key} />}
      <div className="field">
        <label htmlFor="api-key-name">Nome do sistema</label>
        {/* React resets the form after the action: the default value keeps a refused name. */}
        <input
          id="api-key-name"
          name="name"
          required
          minLength={2}
          maxLength={60}
          autoComplete="off"
          defaultValue={state.name}
        />
      </div>
      <Submit>Criar chave</Submit>
    </form>
  );
}
