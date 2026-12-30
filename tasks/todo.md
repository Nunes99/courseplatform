# M6 — tarefas e checkpoints

## 1. Pesquisa pública paginada — concluída localmente

**Descrição:** Estender a leitura das entradas publicadas com pesquisa textual, filtros suportados e ordenação estável, sem ampliar o DTO.

**Critérios:** entrada não publicada nunca aparece; cursor é rejeitado após mudança de filtros; limites de consulta são validados.
**Verificação:** testes unitários/de integração do catálogo e regressão M5.
**Dependências:** M5. **Ficheiros prováveis:** `backend/courseplatform/domains/editorial.py`, `backend/courseplatform/api/catalog.py`, `tests/test_m5_editorial.py`, novo teste M6.

**Resultado:** pesquisa por texto, idioma, modalidade e duração; ordenação por catálogo, nome, novidade e relevância; cursor associado aos filtros. 510 testes Python aprovados (10 ignorados sem base de teste) e teste PostgreSQL M5/M6 aprovado num contentor local descartável. Sem migração ou alteração em produção.

## 2. Explorar cursos — concluída localmente

**Descrição:** Criar `/explorar` com estado na URL, pesquisa, filtros disponíveis, ordenação e paginação.

**Critérios:** URL reproduz o mesmo resultado; estados vazio/erro/loading são claros; funciona por teclado e a 320 px.
**Verificação:** QA de navegador, `node scripts/sync_frontend.cjs --check`.
**Dependências:** 1. **Ficheiros prováveis:** shell/JS/CSS em `public/`, `backend/courseplatform/app.py`, teste de navegador.

**Resultado:** `/explorar` serve a página pública sem alterar `/`; filtros e cursor vivem na URL; existem estados de carregamento, vazio e erro. QA com API simulada aprovado a 320/768/1440 px, sem scroll horizontal; frontend sincronizado. A página permanece `noindex` até completar o SEO da M6.

## Checkpoint A

- [x] Pesquisa e filtros correspondem à API.
- [x] Regressões M5 passam; publicação continua explícita.

## 3. Perfil institucional público — concluída localmente

**Descrição:** Exibir perfil aprovado e lista de cursos publicados por instituição.

**Critérios:** não expõe staff/estudantes/configuração; URL direta e estado vazio funcionam; retirada desaparece da lista.
**Verificação:** testes da API e QA de navegador.
**Dependências:** 2. **Ficheiros prováveis:** shell/JS/CSS em `public/`, teste de navegador.

**Resultado:** URL direta `/instituicoes/{slug}`, perfil e cursos aprovados, ligação a partir de `/explorar`; sem dados privados. QA 320/768/1440 px, 510 testes Python e sincronização estática aprovados. Mantém `noindex` até à tarefa SEO.

## 4. Detalhe público do curso — concluída localmente

**Descrição:** Exibir o snapshot publicado e CTA sem criar inscrição M7.

**Critérios:** não mostra aulas/gabaritos; redirecionamento de slug antigo funciona; intenção de navegação é preservada sem open redirect.
**Verificação:** testes de rotas e QA de navegador.
**Dependências:** 3. **Ficheiros prováveis:** JS/CSS em `public/`, `backend/courseplatform/app.py`, teste de navegador.

**Resultado:** detalhe por URL direta, leitura exclusiva do snapshot publicado, links de catálogo/instituição e CTA de entrada com `returnTo` limitado a um caminho interno de curso. QA 320/768/1440 px, 510 testes Python e QA do painel do estudante aprovados. Sem inscrição M7; a página permanece `noindex` até à tarefa SEO.

## Checkpoint B

- [x] `/explorar`, instituição e curso funcionam em desktop/mobile e teclado; QA inclui zoom de 200%.
- [x] Nenhum dado privado aparece nos DTOs ou no HTML dos testes de publicação.

## 5. SEO e retirada — concluída localmente, ativação pendente

**Descrição:** Criar metadados canónicos, Open Graph, sitemap e robots a partir de publicações visíveis.

**Critérios:** retirada remove URLs do sitemap e resultados; páginas inexistentes não são indexáveis; cache é coerente.
**Verificação:** testes HTTP de publicação/retirada e inspeção de HTML/sitemap.
**Dependências:** 4. **Ficheiros prováveis:** `backend/courseplatform/app.py`, módulo de renderização pública, testes HTTP.

**Resultado:** renderização inicial de conteúdo público, canonical, Open Graph, dados estruturados, sitemap revalidado e robots; retirada responde 404 e sai do sitemap. 516 testes Python aprovados. A indexação só é ativada após definir `PUBLIC_CATALOG_ORIGIN` como origem HTTPS canónica; sem ela as páginas ficam `noindex` e o sitemap retorna 503.

## 6. Consentimento de analytics — adiado por decisão do proprietário

**Descrição:** Preparar consentimento explícito e medição anónima apenas após escolha de fornecedor/política.

**Critérios:** sem consentimento não há rastreio; eventos não contêm PII académica; revogação funciona.
**Verificação:** QA de rede e testes de consentimento.
**Dependências:** 2 e decisão do proprietário. **Ficheiros prováveis:** JS/CSS em `public/`, teste de navegador.

**Decisão:** lançar a M6 sem analytics. Não adicionar scripts, eventos ou interface de consentimento fictícia nesta versão. Retomar a medição apenas após escolher fornecedor, política e texto de consentimento; verificar antes da publicação que não há rastreio M6.

## 7. Gate de lançamento — concluído sem analytics

**Descrição:** Validar e publicar M6 sem trocar `/`.

**Critérios:** 320 px, zoom 200%, desktop, teclado e contraste aprovados; consola sem erros; sitemap/cache/retirada verificados; plano de migração revisto.
**Verificação:** suite Python, sincronização frontend, QA de navegador e smoke em produção após deploy.
**Dependências:** 1–5; a tarefa 6 foi adiada. **Ficheiros prováveis:** testes e documentação M6.

**Gate local:** 516 testes Python aprovados (10 ignorados sem base de teste); QA de catálogo, instituição e curso a 320/768/1440 px, zoom 200% e teclado aprovado; painel do estudante aprovado; `public/` e `backend/courseplatform/static/` sincronizados. Não foi encontrado rastreio M6 no frontend.

**Gate Vercel:** projeto `courseplatform` da conta pessoal ligado a `Nunes99/courseplatform`; pré-visualização do commit `65ea2e1` aprovada. `PUBLIC_CATALOG_ORIGIN=https://lmtwebnairs.vercel.app` definido só para produção; Web Analytics desativado. Deployment de produção `dpl_Cu3oQSK53WjcPssbHbdjMsm6hm44` pronto: `/`, `/explorar`, `/instituicoes/lmtwebnairs`, `/admin`, `/platform`, API pública, assets, robots e sitemap responderam 200; instituição inexistente respondeu 404. Em Chrome real, `/explorar` e perfil institucional passaram a 320/768/1440 px sem erros JavaScript ou scroll horizontal. O catálogo de produção ainda não tem cursos publicados, portanto o detalhe real de curso ficou coberto pelos testes automatizados, não por smoke de produção.

## Checkpoint final

- [x] O proprietário aprovou seguir por ordem e lançar sem analytics.
- [x] Nenhuma inscrição/pagamento M7 ou mudança da raiz M9 foi antecipada.
