import { formatDate } from '@/lib/labels';

export function ApiKeyCard({
  apiKey,
  children,
}: {
  apiKey: {
    name: string;
    prefix: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    revokedAt: Date | null;
  };
  // Revoke control; only an active key shows it.
  children?: React.ReactNode;
}) {
  return (
    <section className="panel padded">
      <h2>{apiKey.name}</h2>
      <p>
        <code>{apiKey.prefix}…</code>
      </p>
      <p className="muted small">Criada em {formatDate(apiKey.createdAt)}</p>
      <p className="muted small">
        {apiKey.lastUsedAt ? `Último uso: ${formatDate(apiKey.lastUsedAt)}` : 'Nunca usada'}
      </p>
      <p>
        <strong>
          {apiKey.revokedAt ? `Revogada em ${formatDate(apiKey.revokedAt)}` : 'Ativa'}
        </strong>
      </p>
      {!apiKey.revokedAt && children}
    </section>
  );
}
