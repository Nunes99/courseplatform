# Matriz inicial de controlo de acesso

Data da linha de base: 12 de setembro de 2026.

## Como ler

Esta é a **política esperada**, derivada dos handlers e do produto atual. Não prova que os grants, RLS e Storage aplicados em produção correspondem à matriz.

- **Público**: operação sem sessão, com resposta de dados mínimos.
- **Próprio**: apenas dados pertencentes ao estudante e ao seu contexto autorizado.
- **Âmbito**: acesso limitado aos cursos, edições/turmas ou grupos atribuídos ao membro de staff. O backend aplica sempre o nível efetivo mais restritivo do revisor.
- **Gestão**: criar/editar/bloquear de acordo com a operação.
- **Não**: acesso deve ser recusado pelo backend, mesmo que o botão esteja oculto.

Papéis administrativos institucionais: `REVIEWER`, `ADMIN` e `OWNER`. O `OWNER` é o único papel que gere contas de staff. A administração global usa papéis separados: `GLOBAL_OWNER`, `PLATFORM_ADMIN`, `SUPPORT` e `AUDITOR`.

A fundação multi-instituição separa identidade global de membership
institucional. Estes papéis serão avaliados dentro de uma organização; `OWNER`
da instituição não equivale automaticamente a operador global da plataforma.
Enquanto o escopo institucional não tiver sido propagado para todas as
consultas e ficheiros, a criação de uma segunda organização permanece
desativada. Consulte [multi-tenant-foundation.md](multi-tenant-foundation.md).

Uma identidade ligada pode ter simultaneamente acesso de estudante e um papel
administrativo. O papel amplia permissões; não cria outra pessoa nem outra
palavra-passe. A API continua a emitir sessões distintas para cada área, e toda
ação administrativa valida no backend a atribuição, o papel e o estado da
identidade.

## Matriz funcional

| Recurso/operação | Anónimo | Estudante | REVIEWER | ADMIN | OWNER |
| --- | --- | --- | --- | --- | --- |
| Health público mínimo | Público | Público | Público | Público | Público |
| Agregador de instituições e cursos | Apenas projeções publicadas | Igual ao anónimo | Igual ao anónimo | Publicar/retirar na própria organização quando implementado | Igual a ADMIN |
| Perfil público da instituição | Apenas campos editoriais publicados | Igual ao anónimo | Igual ao anónimo | Gerir rascunho da própria organização quando implementado | Aprovar/publicar na própria organização quando implementado |
| Configuração pública de curso/media | Público | Público | Público | Público | Público |
| Login | Público | Própria identidade | Mesma identidade + atribuição REVIEWER ativa | Mesma identidade + atribuição ADMIN ativa | Mesma identidade + atribuição OWNER ativa |
| Cadastro | Criar identidade pendente e confirmar o próprio email | Não aplicável após ativação | Não cria papel administrativo | Não cria papel administrativo | Não cria papel administrativo |
| Recuperação de estudante | Pedir link sem enumeração e concluir com token válido | Igual ao público | Igual ao público | Igual ao público | Igual ao público |
| Recuperação administrativa | Iniciar recuperação genérica por email | Recuperação normal da identidade | Recuperação normal da identidade ligada | Própria identidade; contingência legada quando não ligada | Própria identidade/emergência auditada |
| Verificação de certificado | Dados públicos mínimos pelo código | Igual ao público | Igual ao público | Igual ao público | Igual ao público |
| Perfil do estudante | Não | Próprio: ler/editar | Leitura no âmbito | Leitura/gestão | Leitura/gestão |
| Email/senha do estudante | Não | Alterar a própria com comprovação | Não | Recuperar/alterar conforme fluxo auditado | Igual a ADMIN |
| Lista de estudantes | Não | Não | Leitura no âmbito | Leitura/gestão | Leitura/gestão |
| Estado/matrícula do estudante | Não | Ler próprio | Leitura no âmbito | Gestão | Gestão |
| Cursos públicos | Apenas publicados | Apenas atribuídos/publicados | Leitura | Gestão | Gestão |
| Versões publicadas e edições | Não | Apenas as associadas às próprias matrículas | Leitura | Criar/publicar/configurar | Criar/publicar/configurar |
| Matrículas em edições | Não | Ler apenas as próprias | Leitura no âmbito | Criar/gerir | Criar/gerir |
| Estrutura e módulos | Apenas conteúdo público | Conforme matrícula/acesso | Leitura | Gestão | Gestão |
| Enunciado e opções sem gabarito | Não | Próprios, conforme matrícula/acesso | Leitura no âmbito | Gestão | Gestão |
| Gabarito antes da entrega | Não | Não | No âmbito de revisão | Sim | Sim |
| Gabarito após a entrega | Não | Conforme política de feedback | No âmbito de revisão | Sim | Sim |
| Pontuação interna por questão | Não | Não | No âmbito de revisão | Sim | Sim |
| Snapshot histórico da avaliação | Não | Apenas representação filtrada da própria tentativa | Leitura integral no âmbito | Leitura integral | Leitura integral |
| Progresso e notas | Não | Próprios | Leitura/atualização no âmbito | Gestão | Gestão |
| Pauta consolidada | Não | Não | Leitura no âmbito | Leitura/gestão académica | Leitura/gestão académica |
| Histórico de alterações de notas | Não | Próprio resultado conforme feedback, sem log interno | Leitura no âmbito | Leitura integral | Leitura integral |
| Calendário académico | Não | Pela edição da própria matrícula | Leitura no âmbito | Leitura/gestão | Leitura/gestão |
| Iniciar tentativa/responder | Não | Próprio e dentro das regras | Não | Não | Não |
| Upload/remover trabalho | Não | Própria tentativa editável | Não | Gestão pela revisão, se prevista | Gestão pela revisão, se prevista |
| Abrir/baixar trabalho privado | Não | Apenas próprio | No âmbito de revisão | Gestão | Gestão |
| Abrir comprovativo de certificado | Não | Apenas próprio | Não | Gestão | Gestão |
| Ver submissões | Não | Próprias | No âmbito de revisão | Todas no âmbito administrativo | Todas |
| Rever/reabrir submissão | Não | Não | No âmbito de revisão | Gestão | Gestão |
| Media/vídeos restritos | Apenas públicos | Conforme email/matrícula/regra | Leitura | Gestão | Gestão |
| Notificações internas | Não | Próprias | Visibilidade administrativa | Gestão | Gestão |
| Configurar canais/templates | Não | Preferências próprias | Não | Gestão | Gestão |
| Repetir entregas falhadas | Não | Não | Não | Gestão | Gestão |
| Chat de curso/grupo/comunidade | Não | Salas autorizadas | Salas administrativas não diretas | Salas administrativas não diretas | Salas administrativas não diretas |
| Chat direto entre estudantes | Não | Apenas participante | Não por padrão | Não por padrão | Não por padrão |
| Chat de suporte | Não | Próprio | Atendimento | Atendimento | Atendimento |
| Editar/apagar mensagem | Não | Própria e dentro das regras | Própria/admin conforme regra | Própria/admin conforme regra | Própria/admin conforme regra |
| Certificados do estudante | Verificação mínima | Próprios e autorizados | Leitura administrativa | Gestão | Gestão |
| Pedido/pagamento de certificado | Não | Próprio | Leitura | Rever/gerir | Rever/gerir |
| Configuração de certificado | Não | Não | Leitura | Gestão | Gestão |
| Inquéritos: configuração | Não | Não | Leitura | Gestão | Gestão |
| Inquéritos: respostas | Não | Próprias quando necessário | Leitura administrativa | Leitura/relatório | Leitura/relatório |
| Perfil público e publicação da própria instituição | Apenas se publicado | Apenas se publicado | Não | Gestão | Gestão |
| Assets de certificado/branding | Apenas os explicitamente públicos | Apenas os necessários ao documento | Leitura administrativa | Upload/gestão | Upload/gestão |
| Lista de staff | Não | Não | Leitura atual | Leitura atual | Leitura/gestão |
| Criar/editar/desativar staff | Não | Não | Não | Não | Gestão exclusiva |
| Auditoria | Não | Não | Apenas se for criada permissão específica | Consulta administrativa prevista | Consulta integral |
| Configuração/segredos da plataforma | Não | Não | Não | Estado sem valor secreto | Gestão sem retorno de segredo |

## Administração global

`/platform` e `/api/v1/platform/*` usam `platform_sessions`, separadas das
sessões de estudante e de administração institucional. Ser `OWNER` de uma
instituição não concede acesso global. O acesso exige uma identidade ativa em
`students` e uma atribuição ativa explícita em `platform_operators`.

| Operação global | Anónimo | OWNER institucional | SUPPORT/AUDITOR | PLATFORM_ADMIN/GLOBAL_OWNER |
| --- | --- | --- | --- | --- |
| Submeter candidatura institucional | Sim, com contrato mínimo e idempotência | Igual ao anónimo | Igual ao anónimo | Igual ao anónimo |
| Consultar organizações e onboarding | Não | Não | Leitura | Leitura |
| Alterar estado do onboarding | Não | Não | Não | Sim, por transições permitidas e com auditoria |
| Provisionar/ativar nova organização | Não disponível nesta fase | Não | Não | Não disponível nesta fase |
| Consultar dados académicos de um tenant | Não | Apenas pela sessão institucional | Não por acesso global | Não por acesso global |

## Mapeamento dos handlers atuais

### Sem sessão ativa

`/health/live`, `/health/ready`, o alias mínimo `health`, `publicCourseConfig`, `publicMediaConfig`, `verifyCertificate`, `login`, `recoverStudentAccess`, `completeStudentPasswordReset`, `adminLogin` e `recoverAdminAccess` são alcançáveis sem sessão prévia. O facto de uma ação ser pública não autoriza devolver dados sensíveis.

`recoverStudentAccess` devolve sempre uma resposta genérica e entrega um token de utilização única pelo email guardado. `/health/diagnostics` e `healthDiagnostics` exigem uma sessão ativa de `OWNER` ou `ADMIN`.

### Estudante autenticado

Os handlers usam `student_context` ou `student_context_with_conn`. Ações principais:

- Perfil: `updateMyProfile`, `changeMyAccessCode`, `changeMyEmail`.
- Cursos: `getDashboard`, `getStudentHome`, `getMyCourses`, `getMediaConfig`, `getLesson`; a matrícula/edição é resolvida pela sessão e, quando existe mais de uma no mesmo curso, exige `enrollmentId` explícito.
- Avaliações: `startAttempt`, `getAttemptStatus`, `saveAnswer`, `uploadFile`, `deleteUploadedFile`, `submitAttempt`.
- Certificados: `getMyCertificate`, `getMyCertifications`, pedidos, pagamento e registo de download.
- Comunicação: notificações, Push, Telegram e chat.

`getLesson` usa o contrato de estudante e omite gabarito, explicações, pesos e marcas de correção. `getAttemptStatus` aplica a política congelada na tentativa e só divulga os campos autorizados no momento configurado. A correção da Etapa 2 está documentada em [assessment-feedback-policy.md](assessment-feedback-policy.md).

### Todos os papéis de staff ativos

Leitura administrativa e revisão usam `admin_context(payload, {"OWNER", "ADMIN", "REVIEWER"})`.
Para `REVIEWER`, `courseplatform.reviewer_scopes` limita estudantes, submissões,
ficheiros, cursos, certificados, pedidos, inquéritos, pauta e calendário aos
cursos, edições/turmas ou grupos ativos atribuídos. Um âmbito de grupo não
concede acesso aos restantes grupos da mesma turma. As mutações de configuração,
incluindo o calendário académico, continuam reservadas a `ADMIN` e `OWNER`.

Cada revisor usa um único nível efetivo: global, curso, turma ou grupo. Pode
receber vários itens dentro desse nível, mas não pode combinar níveis. Registos
legados mistos são avaliados pelo nível mais restritivo (`GROUP`, `OFFERING`,
`COURSE`, `GLOBAL`), impedindo que um curso amplo neutralize uma atribuição de
grupo. Ao guardar novamente, o painel persiste apenas o nível selecionado.

A migração inicial atribui `GLOBAL` aos revisores existentes para preservar o
comportamento anterior. O proprietário deve substituir essa atribuição pelos
âmbitos específicos pretendidos no painel de Staff.

### ADMIN e OWNER

Usam `admin_context(payload, {"OWNER", "ADMIN"})` para gerir estudantes,
cursos, versões, edições, matrículas, módulos, grupos, acessos/progresso, media,
rubricas, pauta, calendário, certificados, pedidos, inquéritos e
notificações/configurações. Versões publicadas
e a versão de uma edição com matrículas também são protegidas por constraints e
triggers no Postgres.

### Apenas OWNER

`adminSaveStaff`, `adminSetStaffStatus` e `adminReviewerScopeOptions` exigem
`OWNER`.

## Regras de dados

Estas regras devem ser testadas no backend:

1. Um estudante nunca escolhe `student_id` para ler ou alterar um recurso próprio; a identidade vem da sessão.
2. Toda tentativa, resposta e ficheiro deve pertencer ao estudante da sessão e a uma matrícula/acesso válidos.
3. Acesso ao curso não implica automaticamente acesso a todos os módulos, respostas ou ficheiros.
4. `REVIEWER` não deve alterar estudantes, cursos, certificados ou configurações fora das tarefas explicitamente autorizadas.
5. Alterar papel/estado de staff deve revogar sessões incompatíveis e ficar auditado.
6. Certificado bloqueado/revogado não pode ser baixado por URL antiga; a verificação pública deve mostrar apenas estado e dados mínimos.
7. Pagamento aprovado não substitui conclusão académica; conclusão não substitui autorização de download quando a política exige aprovação.
8. Segredos de SMTP, bots, VAPID e Supabase nunca entram em DTOs, logs ou auditoria.
9. `/api/internal/jobs/run` e `/health/metrics` nao pertencem a nenhum papel de cliente. Exigem o segredo exclusivo do executor no servidor; anonimo, estudante, revisor, administrador e proprietario nao recebem esse segredo pelo frontend.
9. `service_role` é exclusivo do servidor e não constitui um papel de utilizador.
10. O ID público `STU-00000` identifica; não autentica.

## Banco, views e Storage

### Estado verificado em 13 de setembro de 2026

- As 42 tabelas `courseplatform.*` têm RLS ativa e não têm policies; sem grants,
  isto produz negação por defeito para clientes.
- Em produção, `anon` e `authenticated` não têm acesso direto às tabelas internas
  nem às 32 views `public.*` de compatibilidade.
- A migração da Etapa 3 foi aplicada em 13 de setembro de 2026; todas as views
  preservadas usam `security_invoker`.
- `service_role` tem acesso total às tabelas internas e deve permanecer exclusiva
  do servidor; nas views de compatibilidade será limitada a SELECT.
- O Realtime tem policy para `authenticated` e valida tópicos com claims assinadas pelo backend.
- A migração da Etapa 6 prepara dois buckets privados sem policies de cliente. O backend usa a service role somente depois de autorizar cada pedido; a aplicação real da migração ainda deve ser confirmada por ambiente.
- A API liga diretamente ao Postgres e aplica a maioria das regras no Python.
  A migração preparada substitui a ligação administrativa por
  `courseplatform_api`, membro de `courseplatform_runtime`, sem `BYPASSRLS`, DDL
  ou privilégios de gestão de roles. A troca de credenciais ainda exige
  validação e execução controlada por ambiente.

### Verificações obrigatórias em staging/produção

- Role efetiva usada por `DATABASE_URL` e capacidade de ignorar RLS.
- Grants explícitos e herdados de `anon`, `authenticated`, `service_role` e `public`.
- Dono e modo `security_invoker`/`security_definer` de cada view/função.
- Policies efetivas em todas as tabelas expostas e `storage.objects`.
- Buckets públicos/privados, listagem, upload, update e delete.
- Ausência de service key, JWT secret e credenciais Postgres nos bundles frontend.

Alterações futuras devem repetir o inventário de dependências e usar migrações versionadas.

## Casos de teste mínimos por papel

| Caso | Resultado esperado |
| --- | --- |
| Anónimo consulta perfil, lista ou ficheiro | `401/403` ou resposta pública mínima definida |
| Estudante A usa ID do estudante B | Recusado em perfil, tentativa, ficheiro, mensagem e certificado |
| Estudante inspeciona JSON da aula | Sem resposta correta antes da política permitir |
| REVIEWER tenta criar staff/curso | Recusado |
| REVIEWER revê submissão atribuída | Permitido e auditado |
| REVIEWER revê curso fora do âmbito | Recusado |
| ADMIN tenta promover/desativar OWNER | Recusado |
| OWNER altera staff | Permitido, auditado e sessões revistas |
| URL de ficheiro privado sem sessão | Recusada/expirada |
| Chave pública Supabase consulta view sensível | Recusado |
| Service role aparece no frontend/log | Teste/release falha |
| Estudante da instituição A usa recurso de B | Recusado em curso, tentativa, certificado, pagamento, inquérito, notificação e chat |
| ADMIN da instituição A consulta ou altera estudante/staff de B | Recusado antes de qualquer escrita |
| ADMIN de A repete entregas falhadas de B | Nenhuma entrega de B é reclamada ou alterada |
| Token Realtime de A subscreve tópico de B | Recusado pela organização assinada no JWT e membership ativa |

## Pontos ainda não verificados

- Testes pós-endurecimento com utilizadores sintéticos numa branch/staging isolada.
- Confirmação por SQL da desativação já efetuada dos defaults geridos de
  autoexposição em **Integrations > Data API**.
- Aplicação da migração da role mínima, ativação segura do login e confirmação
  de que cada ambiente Vercel usa `courseplatform_api` em vez de `postgres`.
- Políticas de Storage após a criação do bucket privado.
- WAF, rate limiting, CAPTCHA e proteção contra enumeração.
- MFA e SSO para staff.
- Validação operacional do seletor exclusivo de âmbito após o próximo deploy.
- Gestão de consentimento/retensão conforme requisitos legais aplicáveis.
- Revogação de todas as formas de acesso após mudança de papel, email ou estado.
- Separação entre configurações globais de transporte (SMTP, bot e VAPID) e
  futuras configurações institucionais; até lá, elas pertencem ao plano de
  controlo da plataforma, não ao tenant.

Esta matriz deve ser atualizada sempre que um papel, ação ou recurso for adicionado.
