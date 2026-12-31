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
2. Desenhar e validar o diretório de instituições e os campos de curso/oferta que o backend realmente publica. Não criar CTA de inscrição enquanto M7 não definir a política.
3. Rever fluxos privados página a página: contexto institucional, aula, atividade, certificado, editor e operação global. A mudança de contexto deve ser explicitamente validada pelo servidor.
4. Completar estados de carregamento, vazio, erro e retirada; testar teclado, foco, 320 px, zoom de 200% e movimento reduzido.
5. Só decidir a entrada pública em `/` após os gates do roteiro; não inferir esta decisão do plano visual.

## Verificação desta iteração

`verify_m6_explore_browser.cjs`, `verify_m5_editorial_browser.cjs`, `verify_student_dashboard_resilience.cjs` e `verify_platform_onboarding_browser.cjs` cobrem as páginas afetadas com dados simulados. A publicação e o teste com dados reais são etapas separadas.
