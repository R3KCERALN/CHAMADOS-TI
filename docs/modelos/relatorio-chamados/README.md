# Modelo: relatório de chamados resolvidos

Modelo aprovado como base para uma versão **dentro do sistema**, ainda não implementada.
`exemplo.pdf` mostra o visual com **dados fictícios**.

## Conteúdo

1. **Resumo** (1ª página): resolvidos (fila x atendimento rápido), tempo médio de resolução,
   chamados com espera, complexidade e um cartão por técnico.
2. **Esperas**: totais por motivo e cada espera, com explicação, data e duração.
3. **Chamados**, por área e técnico: problema, como foi resolvido, complexidade, datas,
   tempo de resolução e espera.

Cores: TI azul, Elétrica laranja; atendimento rápido roxo; crítica vermelha, alta laranja,
média amarela, baixa verde, não classificada cinza; espera em laranja.

## Regras usadas

- Área = equipe atual do chamado. Técnico = responsável final.
- Tempo de resolução = abertura até resolução, tempo corrido.
- Tempo para assumir = abertura até o primeiro ASSUMIDO, creditado a quem assumiu. Média e
  mediana; inclui não resolvidos e exclui atendimento rápido.
- Médias de resolução separadas: fila, rápidos e todos.
- Esperas só dos resolvidos: de AGUARDANDO até a próxima mudança de status (`docs/metrics.md`).
- Resumo do chamado = descrição (até 220 caracteres) e nota de resolução. Sem IA.
- Sem recorte de período e sem ranking.

## Gerar de novo

Na raiz do repositório, no macOS com Google Chrome:

```sh
# com os dados fictícios, sem banco
npx tsx docs/modelos/relatorio-chamados/gerar-relatorio.ts /tmp/teste.pdf \
  docs/modelos/relatorio-chamados/dados-ficticios.json
```

Sem o arquivo de dados, o script lê o banco das variáveis `POSTGRES_*`,
`SUPABASE_DB_PASSWORD` e `APP_ORGANIZATION_ID`, com o certificado de
`~/.config/central-suporte-prod/`, em transação somente leitura. O PDF real tem nomes e
textos de chamados: **não versionar**.

## Para levar ao sistema (decidir antes)

- **Permissão:** hoje o GESTOR não vê detalhe operacional; este relatório mostra descrições
  e notas. Definir quem pode baixar.
- **PDF:** o sistema usa pdfkit (`src/lib/pdf-report.ts`). Este modelo usa HTML + Chrome
  headless, que não existe no servidor; o visual precisa ser refeito em pdfkit.
- **Filtros:** período e equipe, como nas outras telas de gestão.
- **Base:** equipes Frota/Obras e confirmação de encerramento estão em `feat/equipes-frota`.
  O script trata como cor própria só TI e Elétrica e não considera reabertura.
- **Ajustes manuais:** ocultar trecho de um texto e marcar encerrado como "Conferir" foram
  feitos à mão numa emissão e **não** fazem parte deste modelo.
