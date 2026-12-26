'use server';

import { headers } from 'next/headers';
import { redirect, unstable_rethrow } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { FormState } from '@/app/actions';
import { requireActionUser } from '@/lib/auth';
import { actor } from '@/lib/access';
import { verifyOrigin } from '@/lib/api-auth';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { parseWorkOrderOpeningPermission } from '@/lib/work-orders-ui';

export async function workOrderPermissionAction(_: FormState, form: FormData): Promise<FormState> {
  let changedSelf = false;
  try {
    verifyOrigin((await headers()).get('origin'));
    const user = await requireActionUser();
    if (user.role !== 'ADMIN') throw new AppError('Página não encontrada.', 404);
    const id = form.get('id');
    const value = parseWorkOrderOpeningPermission(form.get('podeAbrirOS'));
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > 100 ||
      value === undefined ||
      form.getAll('podeAbrirOS').length > 1
    )
      throw new AppError('Confira a pessoa e a permissão informadas.');
    const changed = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${id} AND "organizationId"=${user.organizationId} FOR UPDATE`;
      const admin = await actor(tx, user.id, ['ADMIN']);
      const subject = await tx.user.findFirst({
        where: { id, organizationId: admin.organizationId },
        select: { podeAbrirOS: true },
      });
      if (!subject) throw new AppError('Usuário não encontrado.', 404);
      if (subject.podeAbrirOS === value) return false;
      await tx.user.update({ where: { id }, data: { podeAbrirOS: value } });
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.pushSubscription.updateMany({
        where: { userId: id, organizationId: admin.organizationId },
        data: { active: false },
      });
      await tx.userAudit.create({
        data: {
          actorId: admin.id,
          subjectId: id,
          action: 'PERMISSAO_OS_ALTERADA',
          metadata: {
            before: { podeAbrirOS: subject.podeAbrirOS },
            after: { podeAbrirOS: value },
          },
        },
      });
      return true;
    });
    changedSelf = changed && id === user.id;
    revalidatePath('/admin/usuarios');
    revalidatePath(`/admin/usuarios/${encodeURIComponent(id)}`);
    revalidatePath('/', 'layout');
  } catch (error) {
    unstable_rethrow(error);
    return {
      error:
        error instanceof AppError
          ? error.message
          : 'Não foi possível salvar a permissão. Tente novamente.',
    };
  }
  if (changedSelf) redirect('/login');
  return { success: 'Permissão salva. A pessoa deve entrar novamente para atualizar o acesso.' };
}
