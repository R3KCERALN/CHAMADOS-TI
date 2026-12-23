'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import type { FormState } from '@/app/actions';
import { requireActionUser } from '@/lib/auth';
import { verifyOrigin } from '@/lib/api-auth';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import * as service from '@/lib/work-orders';
import { shiftWorkOrderPriority } from '@/lib/work-orders-ui';

function idFrom(form: FormData) {
  const id = form.get('id');
  if (typeof id !== 'string' || !id || id.length > 100)
    throw new AppError('OS não encontrada.', 404);
  return id;
}
function failure(error: unknown): FormState {
  unstable_rethrow(error);
  return {
    error:
      error instanceof AppError
        ? error.message
        : 'Não foi possível concluir a operação. Tente novamente.',
  };
}
function refresh(id: string) {
  revalidatePath('/os');
  revalidatePath(`/os/${encodeURIComponent(id)}`);
}

export async function workOrderAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    verifyOrigin((await headers()).get('origin'));
    const user = await requireActionUser();
    const id = idFrom(form);
    switch (form.get('intent')) {
      case 'startAssessment':
        await service.startAssessment(user.id, id);
        break;
      case 'registerAssessment':
        await service.registerAssessment(user.id, id, { assessment: form.get('assessment') });
        break;
      case 'moveToMaintenance':
        await service.moveToMaintenance(user.id, id);
        break;
      case 'moveToVisit':
        await service.moveToVisit(user.id, id);
        break;
      case 'backToMaintenance':
        await service.backToMaintenance(user.id, id);
        break;
      case 'conclude':
        await service.conclude(user.id, id, { conclusion: form.get('conclusion') });
        break;
      case 'reassign': {
        const assignee = form.get('assigneeId');
        if (typeof assignee !== 'string' || !assignee || assignee.length > 100)
          throw new AppError('Selecione um técnico da Manutenção.');
        await service.reassignWorkOrder(user.id, id, assignee);
        break;
      }
      default:
        throw new AppError('Ação inválida.');
    }
    refresh(id);
    return { success: 'OS atualizada.' };
  } catch (error) {
    return failure(error);
  }
}

export async function workOrderPriorityAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    verifyOrigin((await headers()).get('origin'));
    const user = await requireActionUser();
    if (user.role !== 'TI') throw new AppError('Somente o responsável organiza sua fila.', 403);
    const id = idFrom(form);
    const direction = form.get('direction');
    if (direction !== 'up' && direction !== 'down') throw new AppError('Direção inválida.');
    // The service requires the complete queue. Never build this from a filtered/paginated page.
    const rows = await db.workOrder.findMany({
      where: {
        organizationId: user.organizationId,
        assigneeId: user.id,
        status: { not: 'CONCLUIDA' },
      },
      select: { id: true, priorityPosition: true },
    });
    const ids = shiftWorkOrderPriority(rows, id, direction);
    if (!ids)
      throw new AppError('Não é possível mover esta OS nessa direção. Atualize a fila.', 409);
    await service.reorderPriorities(user.id, ids);
    refresh(id);
    return { success: 'Prioridade atualizada.' };
  } catch (error) {
    return failure(error);
  }
}
