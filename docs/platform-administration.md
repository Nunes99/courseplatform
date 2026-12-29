# Administração global e onboarding institucional

## Estado da M4

A primeira fundação da M4 separa a administração global da administração de
cada instituição. Ela não cria nem ativa uma segunda instituição.

- `/platform` é um ponto de entrada independente de `/admin`.
- `platform_operators` concede explicitamente um papel global a uma identidade
  já verificada em `students`.
- `platform_sessions` não reutiliza tokens de estudante ou de staff.
- `organization_onboarding_requests` recebe candidaturas idempotentes.
- `READY_FOR_PROVISIONING` significa apenas que a análise terminou. A constraint
  desta fase impede associar o pedido a uma nova `organization`.
- `platform_audit_log` regista login e decisões de onboarding sem dados
  académicos dos tenants.

A fundação `20261012120000` foi aplicada, o primeiro `GLOBAL_OWNER` foi
associado a uma identidade normal ativa e o login em `/platform` foi validado.
O ambiente continua com uma única instituição.

A continuação da M4 está implementada no código e validada numa base PostgreSQL
17 descartável (migrações completas, provisionamento concorrente sem duplicação,
associação do `OWNER`, ativação, suspensão com revogação de sessão, reativação e
arquivo sem apagar a identidade). O backup sintético também foi restaurado numa
segunda base descartável. A migração `20261013090000` **não foi aplicada em
produção**. Também não foi
criada uma segunda instituição. A interface disponibiliza operações separadas
de provisionamento, associação do primeiro `OWNER` e mudança do estado
operacional, cada uma com confirmação do slug, motivo, controlo de concorrência
e auditoria. `GLOBAL_OWNER` e `PLATFORM_ADMIN` podem executar estas operações;
`SUPPORT`, `AUDITOR` e `OWNER` institucional não podem.

## Provisionamento e ativação controlados

1. A candidatura é revista e passa a `READY_FOR_PROVISIONING` somente depois
   da checklist completa e confirmação do identificador.
2. O provisionamento bloqueia o pedido, confirma a versão da revisão e cria
   exatamente uma organização `SUSPENDED` com catálogo `HIDDEN`. A repetição da
   mesma operação devolve a organização existente, sem duplicá-la.
3. Uma operação distinta associa o primeiro `OWNER` a uma identidade já
   existente, ativa e com email verificado. Não cria estudantes, não altera a
   palavra-passe e recusa um perfil de staff incompatível. Se for necessário
   criar o perfil de staff, o gatilho da instituição inicial é dispensado para
   esse perfil: a associação `OWNER` fica apenas na nova instituição.
4. A ativação é uma terceira operação e exige um `OWNER` ativo e verificado.
   Reativar uma instituição não a publica automaticamente no catálogo.
5. Suspender revoga as sessões institucionais. Arquivar exige suspensão prévia,
   revoga sessões e preserva todos os históricos. A instituição inicial não
   pode ser arquivada por este fluxo.

Planos comerciais, quotas, funcionalidades contratadas, domínios personalizados
e branding de novas organizações não são ativados pelo provisionamento. O
pedido mantém esses dados para revisão, mas o registo criado usa apenas o plano
`STANDARD` e funcionalidades desativadas. A exportação integral por tenant e
o acesso delegado a dados académicos exigem contratos e validação próprios;
não são simulados como capacidades prontas.

## Fluxo de onboarding

O pedido institucional segue uma máquina de estados explícita:

1. `SUBMITTED`: candidatura recebida de forma idempotente.
2. `UNDER_REVIEW`: identidade, contacto, slug, privacidade e condições são
   verificados por um operador global autorizado.
3. `NEEDS_INFORMATION`: devolução fundamentada ao contacto institucional.
4. `READY_FOR_PROVISIONING`: revisão concluída, sem criar recursos.
5. `REJECTED` ou `CANCELLED`: decisão terminal com justificação obrigatória.

As decisões usam bloqueio de linha e `expectedUpdatedAt` para impedir que uma
revisão antiga substitua trabalho concorrente. Preparar o provisionamento exige
checklist completa e confirmação manual do slug. A checklist fica preservada no
evento de auditoria da decisão. Pedir informação, rejeitar ou cancelar exige
uma nota com pelo menos dez caracteres.

`READY_FOR_PROVISIONING` não cria uma organização, não adiciona domínios, não
configura branding e não convida o primeiro `OWNER`. Estas operações continuam
fora deste fluxo e exigem autorização separada.

## Primeiro operador

A migração não promove automaticamente nenhum `OWNER` institucional. O primeiro
operador foi concedido depois de confirmar uma única correspondência entre o
`OWNER` institucional e uma identidade normal ativa. O procedimento foi
transacional, executado fora dos pedidos HTTP e registado na auditoria global.

Exemplo parametrizado para o procedimento controlado:

```sql
begin;

insert into courseplatform.platform_operators
  (operator_id, student_id, operator_role, status)
select :operator_id, student_id, 'GLOBAL_OWNER', 'ACTIVE'
from courseplatform.students
where lower(email) = lower(:verified_operator_email)
  and status = 'ACTIVE'
on conflict (student_id) do nothing;

commit;
```

Não substitua os parâmetros por credenciais em ficheiros versionados. Confirme
que exatamente uma linha foi selecionada antes do `commit`.

## Aplicação controlada

1. Criar backup e confirmar a versão atual do esquema.
2. Aplicar `20261012120000_add_platform_onboarding_foundation.sql` pelo processo
   normal de migrações.
3. Confirmar `schema_versions.application = 20261012120000`.
4. Publicar o backend compatível.
5. Conceder o primeiro operador pelo procedimento acima.
6. Validar login em `/platform`, leitura do dashboard, submissão idempotente e
   transições de onboarding.
7. Confirmar que um `OWNER` institucional sem linha em `platform_operators`
   recebe credenciais globais inválidas.

Para a continuação da M4, use o processo versionado após backup e dry-run:

1. Repetir na base descartável os testes de migração, concorrência e fluxo
   operacional; confirmar a cópia recuperável e o procedimento de restauro.
2. Publicar primeiro o backend/frontend da M4 que aceita tanto
   `20261012120000` como `20261013090000`. Confirmar readiness ainda no esquema
   antigo. A interface mantém as operações novas desativadas até à migração.
3. Aplicar `20261013090000_complete_m4_platform_management.sql` com a role de
   migração, nunca com a role da API e nunca durante um pedido HTTP.
4. Confirmar `schema_versions.application = 20261013090000`, readiness e
   acesso normal de estudante e administração. Nenhuma organização é criada
   pela migração; provisionamento e ativação são decisões posteriores.

**Não inverter os passos 2 e 3**: o código anterior espera o esquema
`20261012120000` e não reconhece `20261013090000` como compatível. Uma
migração aplicada antes de publicar o backend da M4 pode tornar o site
indisponível mesmo que o SQL termine com sucesso.

Este documento não autoriza aplicar a migração ou criar instituições em
produção. Essas ações continuam separadas da conclusão do código.

## Ensaio local de backup e restauro da M4

Foi criado um PostgreSQL 17 descartável, sem volume persistente e ligado apenas
ao computador local. A cadeia de migrações e o teste de integração M4 geraram
dados exclusivamente sintéticos. Um backup em formato customizado de toda a
base (`pg_dump -Fc --no-owner --no-acl`) foi restaurado com `pg_restore
--no-owner --no-acl --exit-on-error` numa segunda base vazia do mesmo contentor.

Origem e restauro coincidiram nos indicadores verificados: 62 tabelas, versão
`20261013090000`, duas organizações, pedido `PROVISIONED`, um `OWNER` na nova
instituição, oito eventos de auditoria e sessão institucional revogada. O
readiness da aplicação sobre a base restaurada devolveu `READY`. O contentor e
o backup sintético foram removidos após a verificação.

Este ensaio valida o procedimento local e a recuperabilidade dos dados
sintéticos da M4; **não valida um backup real de produção**. Um dump PostgreSQL
também não inclui os objetos dos buckets Supabase Storage, que exigem inventário,
cópia e restauro próprios. Antes de qualquer migração de produção, confirmar um
backup recuperável, ensaiar o seu restauro num ambiente isolado com acesso
autorizado e verificar separadamente os objetos de Storage.

## Pré-verificação de produção sem alteração de dados

No projeto `qzjtnpynxlpgdlwznueo`, consultas apenas de leitura confirmaram a
versão de aplicação `20261012120000`, uma organização, um pedido de onboarding
em `SUBMITTED` e nenhuma ligação já provisionada. O gatilho legado de staff e
as duas constraints antigas do pedido estão presentes; a coluna nova de isenção
de membership ainda não existe. Estes são os pré-requisitos esperados para a
migração `20261013090000` testada localmente.

Há um operador global com papel de escrita ativo, três perfis administrativos e
um `OWNER` institucional ativo. O projeto está no plano gratuito e tem 80
objetos no Storage. Não foi encontrado um backup real acessível através da
ligação disponível; o ensaio de restauro real foi adiado. **Esta pré-verificação
não é autorização para executar a migração sem cópia recuperável** e não cria
uma segunda instituição.

## Rollback operacional

O rollback da aplicação deve voltar para a versão anterior antes de remover as
novas tabelas. As tabelas são aditivas e podem permanecer sem utilização. Não
elimine candidaturas ou auditoria durante um rollback emergencial. A remoção
física, se algum dia for necessária, deve ser uma migração separada após exportar
e validar os dados.
