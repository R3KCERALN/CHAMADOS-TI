import { APP_TIMEZONE } from './config';
export const roleLabels = {
  ADMIN: 'Administrador',
  FUNCIONARIO: 'Funcionário',
  TI: 'Técnico',
  GESTOR: 'Gestor',
};
export const statusLabels = {
  NOVO: 'Novo',
  EM_ATENDIMENTO: 'Em atendimento',
  AGUARDANDO: 'Aguardando',
  RESOLVIDO: 'Resolvido',
};
export const impactLabels = {
  BLOQUEADO: 'Não consigo trabalhar',
  PARCIAL: 'Consigo trabalhar com dificuldade',
  BAIXO: 'Dúvida ou solicitação',
};
export const waitingLabels = {
  USUARIO: 'Retorno do usuário',
  FORNECEDOR: 'Fornecedor',
  PECA: 'Peça ou material',
  APROVACAO: 'Aprovação',
  OUTRO: 'Outro motivo',
};
export const eventLabels = {
  CRIADO: 'Chamado aberto',
  ASSUMIDO: 'Atendimento iniciado',
  APOIO_ADICIONADO: 'Técnico de apoio adicionado',
  APOIO_REMOVIDO: 'Técnico de apoio removido',
  STATUS_ALTERADO: 'Status alterado',
  AGUARDANDO: 'Colocado em espera',
  RETOMADO: 'Atendimento retomado',
  RESPONSAVEL_ALTERADO: 'Responsável transferido',
  COMENTARIO: 'Comentário adicionado',
  RESOLVIDO: 'Chamado resolvido',
  REABERTO: 'Solicitante informou que continua com problema',
  CATEGORIA_ALTERADA: 'Categoria técnica alterada',
  LOCALIZACAO_ALTERADA: 'Localização corrigida',
  COMPLEXIDADE_ALTERADA: 'Complexidade alterada',
  EQUIPE_ALTERADA: 'Equipe alterada',
  VEICULO_ALTERADO: 'Veículo alterado',
  CONFIRMADO: 'Confirmado pelo solicitante',
  CONFIRMADO_AUTOMATICO: 'Fechado automaticamente por falta de resposta',
  CONFIRMACAO_LEMBRETE: 'Lembrete de confirmação enviado',
};
export const formatDate = (date: Date) =>
  new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: APP_TIMEZONE,
  }).format(date);
export const ticketNumber = (n: number) => `CS-${String(n).padStart(4, '0')}`;

export const complexityLabels = {
  BAIXA: 'Baixa',
  MEDIA: 'Média',
  ALTA: 'Alta',
  CRITICA: 'Crítica',
};
// Linha do tempo de VEICULO_ALTERADO: os ids vêm do metadata do evento e os códigos de uma consulta.
export function vehicleChangeLabel(metadata: unknown, codes: Map<string, string>) {
  const { previousVehicleId, nextVehicleId } = (
    metadata && typeof metadata === 'object' ? metadata : {}
  ) as Record<string, unknown>;
  const code = (vehicleId: unknown) =>
    typeof vehicleId === 'string' ? codes.get(vehicleId) || 'outro veículo' : 'sem veículo';
  if (typeof previousVehicleId !== 'string' && typeof nextVehicleId === 'string')
    return `Veículo informado: ${code(nextVehicleId)}`;
  if (typeof previousVehicleId !== 'string' && typeof nextVehicleId !== 'string')
    return 'Veículo alterado';
  return `Veículo alterado de ${code(previousVehicleId)} para ${code(nextVehicleId)}`;
}
