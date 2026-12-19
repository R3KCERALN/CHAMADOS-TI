'use server';

import { headers } from 'next/headers';
import { redirect, unstable_rethrow } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { FormState } from '@/app/actions';
import { requireActionUser } from '@/lib/auth';
import { verifyOrigin } from '@/lib/api-auth';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { canSee } from '@/lib/services';
import { decidePurchaseRequest } from '@/lib/purchase-requests';
import { parsePurchaseTicketNumber } from '@/lib/purchase-ui';

export async function resolvePurchaseTicketNumber(
  value: string,
): Promise<{ id: string | null; error?: string }> {
  try {
    verifyOrigin((await headers()).get('origin'));
    const user = await requireActionUser();
    if (!['TI', 'ADMIN'].includes(user.role)) throw new AppError('Chamado não encontrado.', 404);
    const number = typeof value === 'string' ? parsePurchaseTicketNumber(value) : null;
    if (number === null) throw new AppError('Informe um número de chamado válido, como CS-0123.');
    const ticket = await db.ticket.findFirst({
      where: { number, organizationId: user.organizationId },
      include: { participants: { select: { userId: true } } },
    });
    if (!ticket || !canSee(user, ticket)) throw new AppError('Chamado não encontrado.', 404);
    return { id: ticket.id };
  } catch (error) {
    unstable_rethrow(error);
    return {
      id: null,
      error:
        error instanceof AppError
          ? error.message
          : 'Não foi possível buscar o chamado. Tente novamente.',
    };
  }
}

export async function purchaseDecisionAction(_: FormState, form: FormData): Promise<FormState> {
  let id: string;
  try {
    verifyOrigin((await headers()).get('origin'));
    const user = await requireActionUser();
    if (user.role !== 'ADMIN') throw new AppError('Pedido não encontrado.', 404);
    const rawId = form.get('id');
    if (typeof rawId !== 'string' || !rawId || rawId.length > 100)
      throw new AppError('Pedido não encontrado.', 404);
    id = rawId;
    await decidePurchaseRequest(user.id, id, {
      decision: form.get('decision'),
      note: form.get('note'),
    });
    revalidatePath('/pedidos');
    revalidatePath(`/pedidos/${encodeURIComponent(id)}`);
  } catch (error) {
    unstable_rethrow(error);
    return {
      error:
        error instanceof AppError
          ? error.message
          : 'Não foi possível registrar a decisão. Tente novamente.',
    };
  }
  redirect(`/pedidos/${encodeURIComponent(id)}?decidido=1`);
}
