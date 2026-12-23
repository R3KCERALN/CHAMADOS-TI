import 'server-only';
import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { canOpenWorkOrder, workOrderSectionAllowed } from '@/lib/work-orders-ui';

export const workOrderPageViewer = cache(async () => {
  const session = await requireUser();
  const user = await db.user.findFirst({
    where: {
      id: session.id,
      organizationId: session.organizationId,
      active: true,
      mustChangePassword: false,
      organization: { active: true },
    },
    select: {
      id: true,
      organizationId: true,
      role: true,
      podeAbrirOS: true,
      team: { select: { key: true, active: true } },
    },
  });
  if (!user) redirect('/login');
  return {
    id: user.id,
    organizationId: user.organizationId,
    role: user.role,
    podeAbrirOS: user.podeAbrirOS,
    teamKey: user.team?.key ?? null,
    teamActive: user.team?.active ?? false,
  };
});

export async function requireWorkOrdersPage({ opening = false } = {}) {
  const viewer = await workOrderPageViewer();
  if (opening) {
    if (!canOpenWorkOrder(viewer)) notFound();
  } else if (!workOrderSectionAllowed(viewer)) {
    // Revoking the opening flag does not remove access to an OS the person already opened.
    const historical =
      viewer.role !== 'GESTOR' &&
      (await db.workOrder.findFirst({
        where: {
          organizationId: viewer.organizationId,
          OR: [
            { openedById: viewer.id },
            ...(viewer.role === 'TI' ? [{ assigneeId: viewer.id }] : []),
          ],
        },
        select: { id: true },
      }));
    if (!workOrderSectionAllowed(viewer, !!historical)) notFound();
  }
  return viewer;
}

export async function workOrderTechnicians(organizationId: string, includeHistorical = false) {
  return db.user.findMany({
    where: {
      organizationId,
      OR: [
        { active: true, role: 'TI', team: { key: 'MANUTENCAO', active: true, organizationId } },
        ...(includeHistorical ? [{ assignedWorkOrders: { some: { organizationId } } }] : []),
      ],
    },
    select: { id: true, name: true, active: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
}
