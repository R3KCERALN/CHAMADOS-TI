import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { listApiKeys } from '@/lib/api-key';
import { ActionForm, Submit } from '@/components/form';
import { ApiKeyCard } from '@/components/api-keys/api-key-card';
import { CreateKeyForm } from '@/components/api-keys/create-key-form';
import { revokeApiKeyAction } from './actions';

export default async function ApiKeysPage() {
  const user = await requireUser();
  if (user.role !== 'ADMIN') notFound();
  const keys = await listApiKeys(user.id);
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">ADMINISTRAÇÃO</span>
          <h1>Chaves de API</h1>
          <p>
            Chaves de acesso para outros sistemas lerem dados de chamados. Cada sistema deve ter a
            sua. Revogar corta o acesso na hora.
          </p>
        </div>
      </div>
      <section className="panel padded">
        <h2>Criar chave</h2>
        <CreateKeyForm />
      </section>
      {!keys.length && <p className="muted">Nenhuma chave cadastrada.</p>}
      <div className="category-grid">
        {keys.map((apiKey) => (
          <ApiKeyCard key={apiKey.id} apiKey={apiKey}>
            <details className="action-details">
              <summary className="button secondary">Revogar</summary>
              <ActionForm action={revokeApiKeyAction}>
                <input type="hidden" name="id" value={apiKey.id} />
                <p className="muted small">
                  O sistema que usa esta chave perde o acesso na hora. Não é possível reativar.
                </p>
                <Submit className="button danger">Confirmar revogação</Submit>
              </ActionForm>
            </details>
          </ApiKeyCard>
        ))}
      </div>
    </>
  );
}
