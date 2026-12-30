# Plano de implementação: M6 — agregador público

## Objetivo e estado de partida

Entregar `/explorar`, páginas públicas de instituição e curso, descoberta por pesquisa e filtros, SEO e navegação para autenticação, sem alterar a raiz `/` nesta fase. A M5 já fornece publicação editorial explícita, snapshots públicos, listagem por cursor, detalhe e retirada. Não há preenchimento automático do catálogo. O histórico local/remoto contém as mesmas 35 migrações; a confirmação independente por `supabase db push --dry-run --remote` continua bloqueada no ambiente por `DbConfigLoginRoleNetworkError: TransportError` e não é pré-requisito para começar o frontend M6.

## Decisões de arquitetura

- Usar exclusivamente os snapshots editoriais publicados e os perfis públicos já aprovados. Nunca consultar cursos académicos, matrículas ou perfis privados na experiência anónima.
- Manter `/` e as rotas autenticadas atuais. Adicionar páginas M6 sem mudar os URLs existentes; a mudança da raiz pertence à M9.
- Estender a API paginada antes dos controlos de pesquisa. O cursor deve incorporar o conjunto de filtros/ordem, de modo que uma alteração de pesquisa não reutilize um cursor incompatível.
- Gerar metadados e sitemap a partir da mesma consulta de publicação ativa usada pela API, com escaping de HTML e sem dados sensíveis. Conteúdo retirado não deve permanecer em sitemap nem resultados.
- Lançar a M6 sem analytics nem cookies de rastreio, conforme decisão do proprietário. A escolha de fornecedor e política de consentimento será necessária antes de publicar recolha real de eventos numa etapa posterior.
- `public/` é a fonte de frontend; `backend/courseplatform/static/` é gerado por `scripts/sync_frontend.cjs`.

## Ordem de trabalho

1. **Contrato de descoberta** — acrescentar pesquisa, filtros e ordenação validados à API pública, mantendo paginação estável, allowlist de campos e cache. Testar entradas publicadas, retiradas e cursor incompatível.
2. **Página `/explorar`** — resultados, pesquisa, filtros e ordenação com URL partilhável, loading/erro/vazio e navegação por teclado. Começar com os filtros cujos dados estão realmente no snapshot; outros só após extensão editorial explícita.
3. **Perfil institucional** — mostrar identidade e cursos publicados, com estados vazios e sem dados internos; ligação canónica a partir do catálogo.
4. **Detalhe de curso** — apresentar apenas o snapshot publicado; preservar a intenção ao seguir para entrada/inscrição, sem criar fluxo comercial M7.
5. **SEO público** — metadados, canonical, Open Graph, sitemap e robots coerentes com visibilidade editorial; verificar retirada e redirects.
6. **Consentimento/medição (adiada)** — definir e implementar mecanismo de consentimento sem PII académica antes de instrumentar eventos numa etapa posterior. Não integrar fornecedor nem interface de consentimento fictícia na M6.
7. **Validação e publicação** — testes de API, QA em 320 px/200%/desktop, teclado, contraste, layout shift, consola, URLs e cache; publicar apenas após revisão do plano de execução e checklist operacional.

Cada tarefa deve ser uma fatia verificável, tocando aproximadamente até cinco ficheiros de origem/teste. Se uma delas crescer, subdividir antes da implementação. Rever a API após a tarefa 1, a experiência completa após a 4 e a segurança/SEO antes da publicação.

## Riscos e limites

| Risco | Mitigação |
| --- | --- |
| Snapshot M5 não inclui categoria, datas, certificado, preço ou política de inscrição | Não inferir nem inventar; adicionar campos apenas mediante contrato editorial e testes próprios. |
| Pesquisa/ordem alterarem visibilidade ou paginação | Consultas limitadas a `PUBLISHED` e instituição ativa; cursor validado e testes negativos. |
| SEO indexar conteúdo retirado | Sitemap e páginas usam a mesma regra de visibilidade da API; testar retirada e cache. |
| Autenticação perder o destino | Aceitar apenas caminhos locais permitidos; não criar redirecionamento aberto. |
| Migração/CLI em produção | Nenhum `db push` real para M6 sem dry-run e revisão explícita; manter alterações aditivas. |

## Decisões pendentes

- Quais campos editoriais adicionais serão aprovados para modalidade, datas, certificado, preço e inscrição? Os quatro campos existentes (`summary`, `audience`, `language`, `modality`) podem alimentar a primeira versão sem inventar dados.
- Qual solução de analytics e texto de consentimento serão aprovados? Até lá, manter rastreio desligado.

## Referência de aceitação

`docs/saas-multi-institution-roadmap.md`, secções “Experiência do agregador público” e “M6 — Interface do agregador público”.
