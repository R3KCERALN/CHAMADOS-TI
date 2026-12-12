import type { Role } from '../generated/prisma/client';

export type ReleaseIcon =
  'sparkles' | 'tabs' | 'check' | 'plus' | 'filter' | 'truck' | 'users' | 'clipboard';

export type ReleaseCard = {
  icon: ReleaseIcon;
  title: string;
  text: string;
  roles: Role[];
};

export const currentRelease: { id: string; title: string; cards: ReleaseCard[] } = {
  id: '2026-12',
  title: 'Novidades de dezembro',
  cards: [
    {
      icon: 'sparkles',
      title: 'Visual novo',
      text: 'Telas renovadas para facilitar seu dia a dia, no celular e no computador.',
      roles: ['FUNCIONARIO', 'GESTOR', 'ADMIN', 'TI'],
    },
    {
      icon: 'tabs',
      title: 'Chamado em abas',
      text: 'Encontre as informações do chamado nas abas Atendimento, Histórico e Detalhes.',
      roles: ['FUNCIONARIO', 'GESTOR', 'ADMIN', 'TI'],
    },
    {
      icon: 'check',
      title: 'Confirme a solução',
      text: 'Quando seu chamado for resolvido, diga se o problema foi solucionado.',
      roles: ['FUNCIONARIO', 'GESTOR'],
    },
    {
      icon: 'plus',
      title: 'Abrir chamado',
      text: 'Abra um chamado para pedir ajuda sempre que precisar.',
      roles: ['ADMIN', 'GESTOR'],
    },
    {
      icon: 'filter',
      title: 'Filtros em gaveta',
      text: 'Abra os filtros para encontrar os chamados que você procura.',
      roles: ['ADMIN', 'GESTOR'],
    },
    {
      icon: 'users',
      title: 'Equipes e apoio',
      text: 'Encaminhe chamados à equipe certa e peça apoio a colegas de outras equipes.',
      roles: ['TI', 'ADMIN'],
    },
    {
      icon: 'truck',
      title: 'Frota com veículo',
      text: 'Os chamados da Frota ficam ligados ao veículo para facilitar o acompanhamento.',
      roles: ['TI', 'ADMIN'],
    },
    {
      icon: 'clipboard',
      title: 'Relatório ao resolver',
      text: 'Ao resolver um chamado, informe a complexidade e descreva o que foi feito.',
      roles: ['TI', 'ADMIN'],
    },
  ],
};

export function cardsFor(role: Role): ReleaseCard[] {
  return currentRelease.cards.filter((card) => card.roles.includes(role));
}

export function releaseNotesFor(
  user: { role: Role; releaseNotesAckedVersion: string | null },
  env: NodeJS.ProcessEnv = process.env,
): { id: string; title: string; cards: ReleaseCard[] } | null {
  if (
    user.releaseNotesAckedVersion === currentRelease.id ||
    (env.RELEASE_NOTES_DISABLED === 'true' && env.APP_ENV !== 'production')
  )
    return null;
  const cards = cardsFor(user.role);
  return cards.length ? { id: currentRelease.id, title: currentRelease.title, cards } : null;
}
