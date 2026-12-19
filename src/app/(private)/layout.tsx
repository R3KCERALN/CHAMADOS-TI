import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { lowStockCount } from '@/lib/stock-service';
import { releaseNotesFor } from '@/lib/release-notes';
import { Shell } from '@/components/shell';
export const dynamic = 'force-dynamic';
export default async function PrivateLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // Check before this segment's loading boundary starts streaming a 200 response.
  if (user.role === 'FUNCIONARIO' || user.role === 'GESTOR') {
    const path = (await headers()).get('x-central-pathname') || '';
    if (
      (user.role === 'FUNCIONARIO' && (path === '/estoque' || path.startsWith('/estoque/'))) ||
      path === '/pedidos' ||
      path.startsWith('/pedidos/')
    )
      notFound();
  }
  const lowStock = user.role === 'FUNCIONARIO' ? 0 : await lowStockCount(user.id);
  const releaseNotes = releaseNotesFor(user, process.env);
  const release = releaseNotes && {
    id: releaseNotes.id,
    title: releaseNotes.title,
    cards: releaseNotes.cards.map(({ icon, title, text }) => ({ icon, title, text })),
  };
  return (
    <Shell user={user} lowStock={lowStock} releaseNotes={release}>
      {children}
    </Shell>
  );
}
