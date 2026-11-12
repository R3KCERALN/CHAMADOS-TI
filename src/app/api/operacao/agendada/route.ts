import { scheduledAuthorized, runScheduledMaintenance } from '@/lib/scheduled-run';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
export async function GET(request: Request) {
  if (!scheduledAuthorized(request.headers.get('authorization'), process.env.CRON_SECRET))
    return new Response(null, { status: 401, headers });
  try {
    const result = await runScheduledMaintenance();
    console.info(
      `scheduled_run pushJobs=${result.pushJobs} photosPurged=${result.photosPurged} databaseBytes=${result.databaseBytes}`,
    );
    return Response.json(result, { headers });
  } catch {
    console.error('scheduled_run_failed');
    return new Response(null, { status: 503, headers });
  }
}
