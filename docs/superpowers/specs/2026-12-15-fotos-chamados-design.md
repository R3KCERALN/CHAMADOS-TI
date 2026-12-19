# Fotos em chamados e comentários — design

Data: 2026-12-15. Branch de trabalho: `feat/fotos-chamados`, a partir de `origin/main`. Aguarda aprovação do dono.

## Intenção e motivo

Técnicos e solicitantes precisam mostrar o problema e o resultado do conserto. Hoje o chamado só tem texto. O dono combinou dois tipos de foto:

- **No chat (comentários):** temporárias, apagadas cerca de 30 dias depois que o chamado é resolvido.
- **Na resolução:** guardadas, junto do registro do chamado.

## Estado atual (levantado no código)

- `src/lib/stock-photo.ts`: pipeline já existente. Limite de 4 MB na entrada, conversão para WebP com `sharp`, alvo de cerca de 400 KB, rejeita o que não é JPEG, PNG ou WebP.
- `StockPhoto` (schema): foto guardada em `Bytes` no PostgreSQL, com `organizationId` e `mime`.
- `src/lib/stock-review.ts`: `purgeExpiredPhotos` apaga fotos vencidas; é chamado pela rotina agendada (`src/lib/scheduled-run.ts`, com `photosPurged` no log).
- `addComment` (`src/lib/services.ts`): valida o texto, usa `visible(user, ticket)` e grava `TicketComment`.
- Resolução: `changeStatus` exige complexidade e relatório de 10 a 1000 caracteres para técnico e ADMIN.
- Banco Supabase Free: 500 MB; uso atual cerca de 15 MB.

## Escopo

1. **Modelo:** tabela `TicketPhoto` (id, ticketId, commentId opcional, kind `CHAT` ou `RESOLUCAO`, organizationId, mime, size, data `Bytes`, createdAt, expiresAt opcional). Migration incremental, sem alterar as existentes.
2. **Envio no comentário:** até 3 fotos junto com o texto, ou só fotos, quando o usuário pode comentar.
3. **Envio na resolução:** até 3 fotos, opcionais, enviadas junto com o relatório de resolução.
4. **Leitura:** rota autenticada `GET /chamados/[id]/fotos/[photoId]`, com `Cache-Control: private, no-store`, que devolve a imagem só para quem pode ver o chamado.
5. **Limpeza:** rotina agendada apaga fotos de comentário 30 dias depois da resolução do chamado. Fotos de resolução ficam.
6. **Interface:** miniaturas no histórico do chamado e na resolução; toque abre a foto em tamanho grande. Texto alternativo neutro, como "Foto do chamado CS-0012".

## Não-objetivos / anti-objetivos

- Não guardar foto em serviço externo nesta etapa (Supabase Storage fica para depois, se o banco encher).
- Sem edição, recorte ou marcação na foto.
- Sem apagamento manual pelo usuário nesta etapa.
- Sem foto de vídeo, sem galeria em lote, sem foto no CSV ou PDF.
- O GESTOR não vê fotos de chamados (mesma regra de detalhe operacional).
- Anti-objetivo: foto de um chamado aparecer para quem não vê o chamado (outra equipe, funcionário de outro solicitante, ou sem vínculo com a organização).

## Abordagem

- **A (escolhida): guardar no banco, como o estoque.** Reaproveita `sharp`, `purgeExpiredPhotos` e o padrão de leitura. Custo: ocupa o banco de 500 MB. Com cerca de 400 KB por foto, o banco comporta por volta de 1.000 fotos; as de comentário saem após 30 dias, então o crescimento é limitado às fotos de resolução.
- **B (descartada por ora): Supabase Storage.** Tiraria o peso do banco, mas cria outro serviço, outra chave e outra forma de permissão, e não há necessidade agora.

## Permissões

- Ver foto: quem pode ver o chamado (solicitante, técnico da equipe, técnico com apoio, ADMIN). Mesma regra de `visible`.
- Enviar foto no comentário: quem pode comentar naquele chamado.
- Enviar foto na resolução: só quem pode resolver (técnico responsável e ADMIN).
- Servidor valida: organização do ator, pertencimento do chamado, tipo e tamanho da imagem. Nunca confia no nome do arquivo ou no tipo enviado pelo navegador.
- Origem da requisição de envio: mesma verificação de Origin contra `APP_URL` usada nas Server Actions.

## Regras

- Entrada: máximo 4 MB; saída: WebP redimensionado, alvo de 400 KB, como no estoque.
- Tipos aceitos: JPEG, PNG e WebP, verificados pelos bytes.
- Limite de 3 fotos por envio e por resolução.
- Fotos de comentário: `expiresAt = resolvedAt + 30 dias`. Ver decisão 4 sobre reabertura. Caso o chamado não seja resolvido, a foto de comentário fica.
- Falha na limpeza de um chamado não interrompe a limpeza dos demais.
- Eventos: envio de foto gera evento `COMENTARIO` com foto, sem a imagem no evento.
- Notificação: foto em comentário segue a mesma regra de comentário (sem enviar a imagem no push, sem descrição e sem nomes).

## Decisões minhas (marcar se discordar)

1. Limite de 3 fotos por comentário e por resolução.
2. Resolução com foto é opcional; o relatório de texto continua obrigatório.
3. Foto de comentário sem resolução fica para sempre até o chamado ser resolvido.
4. Chamado reaberto (evento REABERTO já existe no histórico): as fotos de comentário ainda não apagadas ficam até a nova resolução, e o prazo de 30 dias recomeça.
5. Miniaturas carregadas sob demanda, para não pesar a fila.

## Testes que devem existir

- Permissão: solicitante, técnico da equipe e de apoio veem a foto; outra equipe, outro solicitante e GESTOR recebem 404.
- Envio: JPEG, PNG e WebP aceitos; GIF, PDF e arquivo renomeado recusados; 4 MB+ recusado; 4º arquivo recusado.
- Limpeza: foto de comentário de chamado resolvido há 31 dias sai; de 29 dias fica; foto de resolução nunca sai; chamado não resolvido não perde foto.
- Cabeçalhos: `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`.
- Origem: envio com Origin de outro domínio recusado.
