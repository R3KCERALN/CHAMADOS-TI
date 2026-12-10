import { after } from 'next/server';
import { isVercel } from './hosting';
import { dispatchPushBatch } from './push-worker';
export function schedulePushDispatch(): void {
  if (isVercel())
    after(async () => {
      await dispatchPushBatch().catch(() => console.error('push_dispatch_failed'));
    });
}
