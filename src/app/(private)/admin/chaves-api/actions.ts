'use server';

import { headers } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { FormState } from '@/app/actions';
import { requireActionUser } from '@/lib/auth';
import { verifyOrigin } from '@/lib/api-auth';
import { createApiKey, revokeApiKey } from '@/lib/api-key';
import { AppError } from '@/lib/errors';

export type CreateApiKeyState = FormState & { key?: string; name?: string };

function failure(error: unknown): FormState {
  unstable_rethrow(error);
  if (error instanceof AppError) return { error: error.message };
  console.error('Falha na operação:', error instanceof Error ? error.name : 'UnknownError');
  return { error: 'Não foi possível concluir. Tente novamente em instantes.' };
}

// The clear key leaves the server only in this return value.
export async function createApiKeyAction(form: FormData): Promise<CreateApiKeyState> {
  const name = String(form.get('name') ?? '');
  try {
    verifyOrigin((await headers()).get('origin'));
    const user = await requireActionUser(['ADMIN']);
    const { key } = await createApiKey(user.id, name);
    revalidatePath('/admin/chaves-api');
    return { key };
  } catch (error) {
    return { ...failure(error), name };
  }
}

export async function revokeApiKeyAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    verifyOrigin((await headers()).get('origin'));
    const user = await requireActionUser(['ADMIN']);
    await revokeApiKey(user.id, String(form.get('id') ?? ''));
    revalidatePath('/admin/chaves-api');
    return { success: 'Chave revogada.' };
  } catch (error) {
    return failure(error);
  }
}
