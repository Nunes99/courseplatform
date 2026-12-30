# Atualização visual da plataforma

## Direção

Aplicar o fluxo UI UX Designer em cada etapa de front-end: auditar a página existente, preservar o seu comportamento, definir a hierarquia, usar os tokens institucionais, verificar os estados e testar em desktop, tablet e mobile. O visual combina tipografia editorial, superfícies modulares, bordas subtis e movimento discreto. A paleta permanece azul-marinho `#00365B`, dourado `#C9A55B`, dourado claro `#EAC78B`, creme `#FFF8E4` e branco.

Não alterar contratos de dados, permissões, rotas ou lógica de negócio por motivos visuais. Não apresentar números, cursos ou testemunhos fictícios. Manter a opção de movimento reduzido, foco visível, contraste e áreas clicáveis adequadas.

## Estrutura de descoberta

As referências [edX](https://www.edx.org/) e [Udemy](https://www.udemy.com/) mostram uma sequência clara: proposta de valor, pesquisa visível, exploração do catálogo, informação do fornecedor e detalhe da formação. Na nossa plataforma, a sequência correspondente é **pesquisar → refinar → comparar cursos publicados → conhecer a instituição → consultar o detalhe → entrar**. Não criar categorias, classificações, preços, matrículas ou cursos em destaque sem dados editoriais e regras aprovadas.

Para as áreas autenticadas, adaptar o mesmo princípio de prioridade, não o layout de marketplace: a próxima ação do estudante deve anteceder conteúdo secundário; no admin, alertas e avaliações pendentes devem anteceder relatórios e configurações.

## Ordem de execução

1. **Catálogo público M6:** `/explorar`, perfil institucional e detalhe de curso. Atualizar hero, filtros, cartões, estados vazios, navegação e modo escuro; validar 320/768/1440 px, zoom 200%, teclado e regressões. Primeira versão publicada. A revisão estrutural seguinte coloca a pesquisa no hero, seguida por filtros e resultados; inspira-se na hierarquia de descoberta de edX e Udemy sem copiar marca ou conteúdo, e utiliza apenas campos existentes no catálogo.
2. **Entrada pública:** página inicial e autenticação. Reorganizar a apresentação e os formulários sem alterar o fluxo de sessão nem antecipar a mudança da raiz prevista na M9.
3. **Área do estudante:** visão geral, cursos, aulas, exercícios, submissões, mensagens, notificações, certificados e perfil. Priorizar a próxima ação e a leitura em ecrãs pequenos.
4. **Administração institucional:** indicadores, estudantes, conteúdo, avaliações, comunicação, certificados e configurações. Aumentar a densidade sem perder legibilidade ou ações evidentes.
5. **Administração da plataforma:** instituições, operadores e operações globais, com padrões partilhados de tabela, formulário, badge e diálogo.
6. **Revisão transversal:** estados vazios/erro/loading, responsividade, contraste claro/escuro, navegação por teclado, desempenho e consistência entre páginas.

Cada etapa deve ser validada antes de avançar para a seguinte. Os componentes e tokens aprovados na área pública servem como ponto de partida, não como substituição automática dos layouts autenticados.
