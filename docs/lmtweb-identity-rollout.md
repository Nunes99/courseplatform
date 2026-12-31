# Nova identidade LMTWEB — execução

Referência de produto: `plano-design-saas-educacional-lmtweb.md`, fornecido pelo proprietário. Este ficheiro regista a implementação; não altera as regras de isolamento, autorização ou publicação do roteiro multi-instituição.

## Inventário verificado

| Ambiente | Entrada atual | Estado observado | Próxima revisão |
| --- | --- | --- | --- |
| Catálogo público | `explorar.html`, `instituicao.html`, `curso-publico.html` | Rotas e projeção pública existentes; busca, filtros, ordenação, paginação e estados de erro testados. Não há diretório de instituições nem inscrição online. | Consolidar atributos comparáveis, filtros ativos e jornada por instituição sem inventar dados. |
| Estudante | `index.html` + `app.js` | Dashboard e aulas partilham a aplicação; a página inicial já prioriza próxima aula e progresso. | Rever curso, aula, atividade, notificações e certificados sob os novos tokens. |
| Instituição | `admin.html` + `admin.js` | Gestão editorial M5 e painel de prioridades existentes. | Rever editor, tabelas, estados de publicação e contexto institucional. |
| Operação global | `platform.html` + `platform.js` | Área própria, com onboarding e gestão globais. | Rever contexto visual, formulários e tabelas; não misturar com o painel institucional. |
| Autenticação | Raiz `/` | Acesso existente; `/entrar` ainda é evolução proposta pelo roteiro. | Desenhar retorno à intenção original e seleção explícita de instituição sem alterar rotas prematuramente. |

O roteiro ainda marca M6 como planeada. A existência de três ficheiros públicos e a aprovação do QA local não significam prontidão de lançamento do agregador ou autorização para transferir a raiz `/`.

## Aplicado nesta iteração

- Identidade de navegação pública e global com nome LMTWEB, mantendo `CoursePlatformApi` e outros identificadores técnicos inalterados.
- Tokens partilhados de fundo, superfície, texto, borda, foco e ação convertidos para neutros frios e azuis; removidas declarações duplicadas em `tokens.css`.
- Catálogo público reestruturado: deixou de usar o hero em cartão e a caixa de instruções; agora apresenta uma faixa editorial contínua com busca, filtros laterais sem caixa e resultados em linhas comparáveis sem cartões repetidos. No telemóvel, os filtros colapsam num controlo textual, com `aria-expanded` e fecho por Escape; sem JavaScript, o formulário permanece visível.
- Perfil institucional reestruturado em identificação, lista de cursos e informação institucional separada por espaço e linhas subtis. O detalhe do curso foi reordenado em cabeçalho com instituição responsável, factos em linha, programa e próximo passo; o conteúdo continua a vir apenas da projeção publicada.

## Pendências antes de declarar a identidade completa

1. Migrar as cores diretas restantes de `styles.css`, incluindo estados e componentes de estudante/admin, para tokens semânticos; rever todos os temas e contrastes.
2. Diretório de instituições aplicado na fase 1 abaixo. Validar os campos de curso/oferta que o backend realmente publica. Não criar CTA de inscrição enquanto M7 não definir a política.
3. Rever fluxos privados página a página: contexto institucional, aula, atividade, certificado, editor e operação global. A mudança de contexto deve ser explicitamente validada pelo servidor.
4. Completar estados de carregamento, vazio, erro e retirada; testar teclado, foco, 320 px, zoom de 200% e movimento reduzido.
5. Só decidir a entrada pública em `/` após os gates do roteiro; não inferir esta decisão do plano visual.

## Verificação desta iteração

`verify_m6_explore_browser.cjs`, `verify_m5_editorial_browser.cjs`, `verify_student_dashboard_resilience.cjs` e `verify_platform_onboarding_browser.cjs` cobrem as páginas afetadas com dados simulados. A publicação e o teste com dados reais são etapas separadas.

## Plano de desenvolvimento do front-end por fases

Segue o plano de design do proprietário. Cada fase tem o seu pull request e só termina com verificação a 320 px e em computador, por teclado, nos dois temas e com movimento reduzido.

| Fase | Âmbito | Depende de | Estado |
| --- | --- | --- | --- |
| 1. Descoberta pública | Catálogo, diretório, perfil e detalhe do curso | PR 27 e PR 28 | Implementada; falta rever e integrar |
| 2. Estudante | Visão geral, curso, aula, atividades, agenda e certificados; retirar o creme de `styles.css` | Fase 1 | Implementada, por integrar |
| 3. Entrada e contexto | Login, recuperação, regresso ao curso e seletor de instituição | PR 30 | Por fazer |
| 4. Administração institucional | Tarefas, listas, editor de curso e turma, publicação editorial | PR 26 e PR 30 | Por fazer |
| 5. Inscrição e inicial pública | Bloco de turmas com ação, datas e preço; inicial da plataforma | M7 e M9 do roteiro | Por fazer |
| 6. Operação global e revisão final | `/platform`, acessibilidade, desempenho e consistência | Fases 2 a 5 | Por fazer |

### Aplicado na fase 1

- `public/public-ui.js` reúne o cabeçalho, o resumo de curso, os estados e a paginação que as quatro páginas públicas repetiam.
- Catálogo: filtros ativos removíveis, ordenação junto aos resultados, validação das horas e página anterior. A URL conserva todos os critérios.
- Cursos e Instituições são páginas separadas ligadas por separadores, que levam a mesma pesquisa de uma para a outra.
- O regresso ao catálogo, a partir do curso ou da instituição, repõe a pesquisa e a página.
- Curso: a ação principal leva ao site publicado pela instituição ou, na sua falta, ao perfil. Entrar na plataforma é secundário, porque ainda não há inscrição online.
- Os títulos servidos pelo backend usam LMTWEB.

### Limites conhecidos dos dados

- A API devolve só o cursor seguinte, sem total. A interface diz «nesta página» quando há mais resultados.
- A modalidade é texto livre e a pesquisa exige correspondência exata; as sugestões vêm dos cursos visíveis. Uma lista controlada depende da taxonomia a definir.
- Área, competência, nível e certificado não existem na publicação, por isso não há esses filtros.
