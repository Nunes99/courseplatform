# Atualização visual da plataforma

## Direção

Aplicar o fluxo UI UX Designer em cada etapa de front-end: auditar a página existente, preservar o seu comportamento, definir a hierarquia, usar os tokens institucionais, verificar os estados e testar em desktop, tablet e mobile. O visual combina tipografia editorial, superfícies modulares, bordas subtis e movimento discreto. A paleta permanece azul-marinho `#00365B`, dourado `#C9A55B`, dourado claro `#EAC78B`, creme `#FFF8E4` e branco.

Não alterar contratos de dados, permissões, rotas ou lógica de negócio por motivos visuais. Não apresentar números, cursos ou testemunhos fictícios. Manter a opção de movimento reduzido, foco visível, contraste e áreas clicáveis adequadas.

## Estrutura de descoberta

As referências [edX](https://www.edx.org/) e [Udemy](https://www.udemy.com/) mostram uma sequência clara: proposta de valor, pesquisa visível, exploração do catálogo, informação do fornecedor e detalhe da formação. Na nossa plataforma, a sequência correspondente é **pesquisar → refinar → comparar cursos publicados → conhecer a instituição → consultar o detalhe → entrar**. Não criar categorias, classificações, preços, matrículas ou cursos em destaque sem dados editoriais e regras aprovadas.

Para as áreas autenticadas, adaptar o mesmo princípio de prioridade, não o layout de marketplace: a próxima ação do estudante deve anteceder conteúdo secundário; no admin, alertas e avaliações pendentes devem anteceder relatórios e configurações.

## Aplicação do sistema de descoberta à plataforma

O catálogo serve de referência para a **clareza da tarefa**, não para repetir o seu hero ou os seus cartões em cada painel. O público e a pergunta principal mudam por área:

| Área | Jornada e pergunta principal | Hierarquia visual |
| --- | --- | --- |
| Catálogo público | Entrar → pesquisar → refinar → comparar → detalhe → entrar. «Que formação corresponde ao meu objetivo?» | Pesquisa, filtros, contagem, cursos publicados, informação institucional e ação. |
| Estudante | Entrar → identificar próximo passo → consultar curso/aula → executar → acompanhar resultado. «O que devo fazer agora?» | Continuação, prazos, progresso, materiais, submissões e feedback. |
| Administração institucional | Entrar → identificar pendências → filtrar → abrir registo → decidir → confirmar. «O que exige atenção?» | Indicadores, filas, tabelas/listas, detalhe e ações auditáveis. |
| Administração global | Entrar → ver instituições e pedidos → selecionar → rever → confirmar. «Qual instituição precisa de intervenção?» | Resumo operacional, instituições, adesões, auditoria, diálogos e estados. |

Os dados existentes determinam os componentes: não apresentar avaliações, preços, categorias ou contagens inventadas. Em todas as áreas, manter nome e ação visíveis nos estados vazio, carregando, erro e indisponível; preservar filtros e contexto quando a navegação o permitir. A cor não substitui o texto dos estados. A mesma escala de espaçamento, tipografia Manrope/Inter, bordas subtis, botões compactos e foco visível aplica-se a todas as superfícies, respeitando a densidade própria de cada painel.

A administração global foi alinhada com a paleta institucional e passou a manter a navegação visível em tablet e telemóvel. A revisão funcional/visual de cada fluxo autenticado continua a ser validada pelas suas próprias páginas e testes; esta harmonização não altera permissões, contratos ou regras de negócio.

## Reestruturação dos painéis iniciais

Observado no código: a visão inicial do estudante montava um ecrã completo que era imediatamente substituído por outro, e a próxima aula aparecia apenas como um dos quatro cartões de resumo. No painel institucional, os indicadores antecediam as tarefas pendentes. Isto deixava as ações prioritárias visualmente equivalentes a informação secundária.

Aplicado: o estudante encontra primeiro o curso, a próxima aula e a ação para continuar, com o progresso numa coluna própria; prazo, pendências e feedback vêm a seguir. O administrador encontra primeiro avaliações por tratar e alertas operacionais; indicadores, desempenho e tabela de cursos passam a apoiar a decisão. A renderização transitória duplicada foi eliminada. Os mesmos dados, estados, destinos e permissões continuam em uso.

Critérios de aceitação: próxima ação identificável sem percorrer cartões de métricas; ações principais operáveis por teclado e toque; estado e progresso expressos em texto; sem deslocamento horizontal a 320/390 px; leitura coerente no desktop. Os testes de navegador usam dados sintéticos e verificam a estrutura, navegação e ausência de erros. As páginas de cursos, aulas, perfil, certificados e restantes fluxos administrativos ainda requerem revisão estrutural própria antes de declarar a plataforma inteira redesenhada.

## Ordem de execução

1. **Catálogo público M6:** `/explorar`, perfil institucional e detalhe de curso. Atualizar hero, filtros, cartões, estados vazios, navegação e modo escuro; validar 320/768/1440 px, zoom 200%, teclado e regressões. Primeira versão publicada. A revisão estrutural seguinte coloca a pesquisa no hero, seguida por filtros e resultados; inspira-se na hierarquia de descoberta de edX e Udemy sem copiar marca ou conteúdo, e utiliza apenas campos existentes no catálogo.
2. **Entrada pública:** página inicial e autenticação. Reorganizar a apresentação e os formulários sem alterar o fluxo de sessão nem antecipar a mudança da raiz prevista na M9.
3. **Área do estudante:** visão geral, cursos, aulas, exercícios, submissões, mensagens, notificações, certificados e perfil. Priorizar a próxima ação e a leitura em ecrãs pequenos.
4. **Administração institucional:** indicadores, estudantes, conteúdo, avaliações, comunicação, certificados e configurações. Aumentar a densidade sem perder legibilidade ou ações evidentes.
5. **Administração da plataforma:** instituições, operadores e operações globais, com padrões partilhados de tabela, formulário, badge e diálogo.
6. **Revisão transversal:** estados vazios/erro/loading, responsividade, contraste claro/escuro, navegação por teclado, desempenho e consistência entre páginas.

Cada etapa deve ser validada antes de avançar para a seguinte. Os componentes e tokens aprovados na área pública servem como ponto de partida, não como substituição automática dos layouts autenticados.
