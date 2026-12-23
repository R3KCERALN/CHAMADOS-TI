import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { lowStockCount } from '@/lib/stock-service';
import { releaseNotesFor } from '@/lib/release-notes';
import { Shell } from '@/components/shell';
import { requireWorkOrdersPage, workOrderPageViewer } from './os/access';
import { workOrderMenuVisible } from '@/lib/work-orders-ui';
export const dynamic = 'force-dynamic';
export default async function PrivateLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const workOrderViewer = await workOrderPageViewer();
  const path = (await headers()).get('x-central-pathname') || '';
  // Check before this segment's loading boundary starts streaming a 200 response.
  if (user.role === 'FUNCIONARIO' || user.role === 'GESTOR') {
    if (
      (user.role === 'FUNCIONARIO' && (path === '/estoque' || path.startsWith('/estoque/'))) ||
      path === '/pedidos' ||
      path.startsWith('/pedidos/')
    )
      notFound();
  }
  if (path === '/os' || path.startsWith('/os/'))
    await requireWorkOrdersPage({ opening: path === '/os/novo' });
  const lowStock = user.role === 'FUNCIONARIO' ? 0 : await lowStockCount(user.id);
  const releaseNotes = releaseNotesFor(user, process.env);
  const release = releaseNotes && {
    id: releaseNotes.id,
    title: releaseNotes.title,
    cards: releaseNotes.cards.map(({ icon, title, text }) => ({ icon, title, text })),
  };
  return (
    <Shell
      user={user}
      lowStock={lowStock}
      releaseNotes={release}
      showWorkOrders={workOrderMenuVisible(workOrderViewer)}
    >
      {children}
    </Shell>
  );
}
