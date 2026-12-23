import { createHash, timingSafeEqual } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { validCronSecret } from './hosting';
import { db } from './db';
import { cleanupPushBookkeeping, dispatchPushBatch } from './push-worker';
import { runConfirmationSweep } from './confirmation-sweep';
import { purgeExpiredPhotos } from './stock-review';
import { purgeChatPhotos } from './ticket-photos';
import { purgeExpiredWorkOrderPersonalData } from './work-orders';

export function scheduledAuthorized(authorization: string | null, secret?: string): boolean {
  if (!validCronSecret(secret) || !authorization) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`));
}
export async function runScheduledMaintenance(
  options: {
    dispatch?: () => Promise<number>;
    now?: Date;
    budgetMs?: number;
  } = {},
): Promise<{
  pushJobs: number;
  photosPurged: number;
  chatPhotosPurged: number;
  workOrderPersonalDataPurged: number;
  databaseBytes: number;
  confirmationsClosed: number;
  confirmationReminders: number;
}> {
  const dispatch = options.dispatch ?? (() => dispatchPushBatch());
  const started = performance.now();
  // Before the dispatch loop so the reminders leave in the same run.
  let confirmations = { closed: 0, reminded: 0 };
  try {
    confirmations = await runConfirmationSweep(options.now);
  } catch {
    // A sweep-level failure must not block push dispatch, cleanup or the photo purge.
    console.error('confirmation_sweep_failed');
  }
  let chatPhotosPurged = 0;
  try {
    chatPhotosPurged = await purgeChatPhotos(options.now);
  } catch {
    console.error('chat_photo_purge_failed');
  }
  let workOrderPersonalDataPurged = 0;
  try {
    workOrderPersonalDataPurged = await purgeExpiredWorkOrderPersonalData(options.now);
  } catch {
    console.error('work_order_personal_data_purge_failed');
  }
  let pushJobs = 0,
    batch: number;
  do {
    batch = await dispatch();
    pushJobs += batch;
  } while (batch > 0 && performance.now() - started < (options.budgetMs ?? 120000));
  await cleanupPushBookkeeping();
  const photosPurged = await purgeExpiredPhotos(options.now);
  const [size] = await db.$queryRaw<
    { bytes: bigint }[]
  >`SELECT pg_database_size(current_database()) AS bytes`;
  return {
    pushJobs,
    photosPurged,
    chatPhotosPurged,
    workOrderPersonalDataPurged,
    databaseBytes: Number(size.bytes),
    confirmationsClosed: confirmations.closed,
    confirmationReminders: confirmations.reminded,
  };
}
