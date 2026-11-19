import 'dotenv/config';

// Script pontual e idempotente para um banco demo já existente: cria os dados de exemplo da Frota
// (3 veículos, demo.frota, demo.obras e 4 chamados) sem alterar nem apagar nada. Só roda em
// central_suporte_demo. As guardas abaixo rodam antes de qualquer import que prepare o banco.
function guard() {
  let name = '';
  try {
    name = new URL(process.env.DATABASE_URL!).pathname.slice(1);
  } catch {
    // DATABASE_URL ausente ou inválida cai na recusa abaixo.
  }
  if (process.env.SEED_DEMO !== 'true' || name !== 'central_suporte_demo')
    throw new Error(
      'Seed fictício permitido somente com SEED_DEMO=true no banco central_suporte_demo.',
    );
  if (!process.env.DEMO_PASSWORD) throw new Error('Configure DEMO_PASSWORD.');
  return process.env.DEMO_PASSWORD;
}

async function main() {
  const password = guard();
  const { addFleet } = await import('./demo-fleet-data');
  const { db } = await import('../src/lib/db');
  try {
    const { tickets } = await addFleet(password);
    console.log(
      tickets
        ? `Frota de demonstração criada: 3 veículos, demo.frota, demo.obras e ${tickets} chamados.`
        : 'Frota de demonstração atualizada: veículos e técnicos garantidos; chamados da Frota já existiam e foram preservados.',
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'Falha no script da frota demo');
  process.exitCode = 1;
});
