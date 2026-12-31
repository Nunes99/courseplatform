# M5 — Publicação editorial do agregador

## Objetivo

Separar a publicação pública do estado académico dos cursos. Nenhum curso,
versão ou instituição aparece no agregador por estar apenas ativo internamente.
Esta etapa entrega a camada de dados e API; as páginas públicas ficam para M6.

## Capacidades e ordem

| Módulo | Responsabilidade | Depende de |
| --- | --- | --- |
| `editorial-projections` | Entradas, snapshots, slugs, redirects e log | M4 |
| `editorial-workflow` | Rascunho, revisão, pré-visualização e decisão institucional | `editorial-projections` |
| `public-catalog-api` | Leitura mínima, paginada e cacheável | `editorial-workflow` |

## Autorização e limites

- `OWNER` e `ADMIN` com membership ativa podem editar, aprovar, publicar e
  retirar apenas entradas da instituição da sessão ativa.
- Os operadores globais consultam a auditoria, sem publicar implicitamente.
- `REVIEWER` e `STUDENT` não têm operações editoriais.
- A publicação exige ação explícita, curso da mesma instituição, versão
  académica publicada e snapshot público restrito a campos aprovados.
- Dados de estudantes, aulas, questões, emails internos e IDs de sessão nunca
  entram no snapshot ou DTO público.
- Uma entrada retirada deixa de aparecer publicamente, sem tocar matrículas ou
  históricos. O snapshot anteriormente publicado não muda com edições futuras.
- Registos novos começam em `DRAFT`; nenhuma migração preenche entradas a
  partir de cursos existentes.

## Compatibilidade e lançamento

A projeção inicial foi aplicada em produção sem backfill, com o componente
`editorial` em `20261014090000`. A versão geral `application` permanece em M4
porque a M5 usa um componente de esquema independente e não altera as
dependências académicas da aplicação.
Como a execução ocorreu pelo SQL Editor, a versão `20261014090000` foi
registada posteriormente em `supabase_migrations.schema_migrations`, após
verificação das tabelas, índices, restrições, RLS e políticas em produção.
O SQL da M5 não foi reaplicado. O ambiente não dispunha da CLI; foi usada
apenas a inserção equivalente a `migration repair --status applied`.
A M4 foi registada originalmente sob `20261229222039`. Após confirmar que o
SQL remoto era exatamente o ficheiro local `20261013090000` acrescido apenas
de uma quebra de linha final, o identificador do registo existente foi
corrigido para `20261013090000`, preservando o SQL e os metadados. As versões
M2 `20261004213604` e M3 `20261005020000`, cujas estruturas já estavam
aplicadas, também foram registadas como aplicadas sem executar o respetivo
SQL. O histórico terminou alinhado: 35 ficheiros locais e 35 versões remotas,
sem diferenças de identificadores. Antes de automatizar `db push`, validar
novamente com a CLI e rever o plano de execução, além das salvaguardas de
produção.

O backend editorial expõe rotas autenticadas em
`/api/v1/admin/catalog-entries` para listar, criar, editar e pré-visualizar
rascunhos e fazer as transições `SUBMIT`, `PUBLISH` e `WITHDRAW`. Publicação
exige uma versão académica já publicada e congela apenas campos permitidos.
Uma entrada retirada pode voltar a rascunho com `REOPEN`; a transição fica
registada como atualização no log existente, sem alterar a migração aplicada.
A API pública lê apenas snapshots publicados, oferece paginação por cursor,
ETag e redirects de slugs anteriores. As leituras públicas legadas deixam de
expor cursos académicos sem publicação editorial. O painel institucional
permite gerir o fluxo; o painel global mostra estados e eventos apenas para
consulta. O ficheiro SQL no repositório omite o invólucro
`BEGIN`/`COMMIT` usado na execução manual, para funcionar no executor de
migrações que já abre uma transação.

O frontend académico usa as rotas autenticadas de estudante. As rotas públicas
legadas de cursos e instituições passam a consultar somente projeções
explicitamente publicadas. Migrar os leitores antes de fechar os caminhos
legados. A migração aditiva da base precede o código que a exige. Publicar
apenas após testes de isolamento A/B, permissões negativas e leitura pública.

## Verificação de saída

1. Um curso ativo sem entrada editorial não aparece em nenhuma rota pública.
2. `OWNER`/`ADMIN` de A não criam nem alteram entradas de B; `REVIEWER`,
   `STUDENT` e operador global não publicam.
3. Edição posterior do curso não altera o snapshot público publicado.
4. Retirada remove a entrada das leituras públicas sem apagar matrículas.
5. DTOs públicos não contêm PII, IDs internos sensíveis ou conteúdo de aulas.
6. API tem paginação por cursor e headers de cache coerentes com a retirada.

## Comandos e estrutura

- Testes: `python -m unittest discover -s tests -v` com base PostgreSQL
  descartável configurada para os testes de integração.
- Verificações frontend: `node scripts/sync_frontend.cjs --check` e testes
  de browser existentes, incluindo `node scripts/verify_m5_editorial_browser.cjs`.
- Fonte: `backend/courseplatform/api`, `backend/courseplatform/domains`,
  `supabase/migrations`; testes em `tests`.

Manter o padrão de pedidos tipados da API, funções de domínio com transações
explícitas e consultas sempre limitadas à instituição da sessão. Não alterar
dados de produção, apagar históricos, criar instituições ou ativar cobrança.
