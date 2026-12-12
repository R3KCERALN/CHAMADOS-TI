# Popup de novidades (release note visual) — desenho

## Intenção
Quando uma versão nova chega à produção, usuários não técnicos precisam entender o que mudou sem ler texto técnico. Um popup visual na abertura do app mostra as novidades da versão e continua aparecendo até a pessoa dizer que já leu.

## Objetivos / não objetivos
- Objetivo: popup com cards de ícone grande e frase curta, por perfil; fechar no X sem marcar; caixa "Já li as novidades" que encerra o aviso para sempre (nesta versão).
- Não objetivo: editor de notas no sistema, histórico de versões navegável, envio por push/e-mail, estatística de leitura.
- Anti-objetivo: o popup não pode atrapalhar a troca obrigatória de senha nem reaparecer a cada troca de tela.

## Decisões do dono
- O "já li" fica na **conta do usuário** (vale em qualquer aparelho).
- Aparece **a cada abertura do app** até marcar "já li".
- Fechar no X é permitido sem marcar a caixa; o popup volta na próxima abertura.
- Entrega junto com o merge em produção.

## Decisões do desenho (minhas, para o dono corrigir)
- Banco: `User.releaseNotesAckedVersion String?` (migration só de acréscimo). Valor = id da versão de notas já lida.
- Conteúdo em código: `src/lib/release-notes.ts` exporta a versão atual `{ id, title, cards: [{ icon, title, text, roles }] }` e `cardsFor(role)`. Próxima versão = trocar esse arquivo.
- Mostrar quando: usuário ativo, sem `mustChangePassword`, `releaseNotesAckedVersion !== versão atual` e há cards para o papel. Nunca na tela de troca de senha nem no login.
- "Uma vez por abertura": o X grava um marcador em `sessionStorage`; navegar entre telas não reabre, uma nova aba/abertura do app reabre.
- Marcar "Já li as novidades": Server Action grava a versão atual na conta do usuário da sessão (nunca de outro) e fecha o popup na hora. Origin validado como nas demais actions.
- Nova versão de notas reabre o popup mesmo para quem marcou a anterior.
- UI: `<dialog>` nativo (`showModal`, foco preso, Esc = X), cards em grade (1 coluna no celular, rolagem interna), ícones lucide-react em círculos coloridos pelos tokens existentes, alvo de toque ≥ 48 px, contraste AA.
- Perfis: cada card traz a lista de papéis. Cards desta versão: todos (visual novo, tela do chamado em abas); Funcionário e Gestor (confirmar se foi resolvido); Admin e Gestor (abrir chamado, filtros em gaveta); Técnico e Admin (equipes e frota com veículo, relatório obrigatório ao resolver, apoio entre equipes). Texto final em PT-BR simples, aprovado pelo dono nas capturas antes do merge.

## Abordagens consideradas
1. Estado no aparelho (localStorage): simples, mas se perde ao trocar de aparelho e mistura usuários em computador compartilhado. Descartada pelo dono.
2. Conta do usuário + notas em código (escolhida): uma coluna, sem tela de administração, auditável.
3. Notas editáveis em tabela do banco com tela de Admin: flexível, porém grande demais para a necessidade.

## Restrições
- AGENTS.md: ação com Origin/sessão, organização e usuário vêm do servidor, migrations incrementais sem reescrever as aplicadas, PT-BR, mobile-first, sem fontes externas.
- Migration vai ao treino primeiro e, em produção, junto das 3 pendentes (backup explícito → migrate → deploy), só com OK do dono.

## Testes esperados
Unitários: `cardsFor` por papel, regra de exibição (versão, senha obrigatória, sem cards), ação de gravar (só a própria conta; idempotente). E2E: aparece na abertura; X fecha e não volta ao navegar; nova abertura reabre; marcar grava e não reaparece (inclusive após novo login); troca obrigatória de senha sem popup; perfis veem só seus cards; axe e sem overflow a 390 px e 1440 px.

## Fica para o construtor
Ícones e cores exatos dos cards, texto final, nome da classe CSS, ponto exato do layout onde montar o componente cliente.
