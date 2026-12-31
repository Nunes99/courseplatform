# Perfil público e marca da instituição

- Um OWNER ou ADMIN edita o perfil em `/admin#/brand`. A instituição vem sempre
  da sessão; o pedido não aceita um identificador de instituição.
- Frase, descrição e sítio HTTPS ficam em `organizations.public_profile_json`.
  A descrição é obrigatória para publicar. Num perfil publicado, uma alteração
  guardada fica logo visível. O nome e o slug não são editáveis aqui.
- `/instituicoes` lista apenas instituições `ACTIVE` e `PUBLISHED`. Retirar uma
  instituição esconde também o perfil, os cursos no catálogo e o logótipo.
- Logótipo e vídeos ficam em `settings`, na chave `MEDIA_CONFIG:ORG:<id>`. Só a
  instituição inicial lê a antiga chave global `MEDIA_CONFIG`, enquanto não
  guardar a sua própria configuração.
- O logótipo é servido em `/api/v1/catalog/institutions/<slug>/logo`, com
  revalidação obrigatória, para desaparecer quando a instituição é retirada.

## Lançamento

Aplicar `20261231050000_allow_institution_profile_management.sql` antes do código.
A migração permite à role `courseplatform_runtime` atualizar apenas as colunas do
perfil público. Sem ela, guardar ou publicar responde `DATABASE_MIGRATION_REQUIRED`;
as leituras continuam a funcionar.

Verificação de navegador: `pnpm run qa:institution-profile`.
