import { cookies } from 'next/headers';
import { getSessionUser } from '@/lib/auth-service';
import { SESSION_COOKIE } from '@/lib/auth';
import { AppError } from '@/lib/errors';
import { renderModularReportPdf } from '@/lib/report-pdf';
import { buildReportModel } from '@/lib/report-service';

export const dynamic = 'force-dynamic';

// Relatório modular de chamados. Só leitura: GET, ADMIN e GESTOR, mesma regra do CSV.
export async function GET(request: Request) {
  const user = await getSessionUser((await cookies()).get(SESSION_COOKIE)?.value);
  if (!user) return new Response('Autenticação necessária.', { status: 401 });
  if (user.mustChangePassword || !['GESTOR', 'ADMIN'].includes(user.role))
    return new Response('Acesso não permitido.', { status: 403 });

  // Caixas repetidas (bloco, opcao) precisam de getAll; Object.fromEntries guarda só a última.
  const url = new URL(request.url);
  const input = {
    ...Object.fromEntries(url.searchParams),
    bloco: url.searchParams.getAll('bloco'),
    opcao: url.searchParams.getAll('opcao'),
  };

  try {
    const model = await buildReportModel(user.id, input);
    const pdf = await renderModularReportPdf(model);
    return new Response(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="central-suporte-relatorio.pdf"',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof AppError && error.status < 500)
      return new Response(error.message, { status: error.status });
    // Só o tipo e o início da mensagem: sem dados do relatório, para diagnosticar falhas em produção.
    const detail = error instanceof Error ? error : new Error(String(error));
    console.error('[relatorio-pdf] falha', {
      name: detail.name,
      code: (detail as { code?: unknown }).code,
      message: detail.message.slice(0, 300),
    });
    return new Response('Não foi possível gerar o PDF. Tente novamente.', { status: 500 });
  }
}
