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
segunda base descartável. A aplicação compatível foi publicada no commit
`7949d47` e a migração `20261013090000` foi aplicada no projeto de produção
`qzjtnpynxlpgdlwznueo`, por decisão explícita de prosseguir sem backup real
verificado. **Não foi criada uma segunda instituição.** A interface disponibiliza
operações separadas de provisionamento, associação do primeiro `OWNER` e mudança do estado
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
`STANDARD` e funcionalidades desativadas. A restauração automática por tenant
e o acesso delegado a dados académicos exigem contratos e validação próprios;
não são simulados como capacidades prontas.

## Configuração institucional em rascunho

Operadores `GLOBAL_OWNER` e `PLATFORM_ADMIN` podem guardar propostas de
funcionalidades, limites, identidade visual e domínios no painel `/platform`.
Cada alteração exige a versão atual do registo, confirmação do slug e motivo;
fica auditada sem guardar o conteúdo da proposta no evento. O rascunho é
guardado em `organizations.settings_json.draftConfiguration` e **não é aplicado**
aos acessos, às quotas reais, ao DNS, ao catálogo ou à faturação. Não há preços
nem funcionalidades contratadas presumidos. Instituições arquivadas não podem
ser alteradas por este fluxo.

## Exportação operacional por instituição

O comando `scripts/export_institution.py` prepara um ZIP numa pasta segura fora
do repositório, após confirmar uma sessão ativa de `GLOBAL_OWNER` ou
`PLATFORM_ADMIN`. O pacote inclui registos institucionais alcançáveis pelos
vínculos de chave estrangeira explicitamente aprovados, perfis mínimos das
identidades partilhadas e ficheiros Storage associados. Exclui hashes de
palavras-passe, sessões, tokens de recuperação e configurações globais.
Um manifesto regista contagens, localização e SHA-256 de cada ficheiro; o
comando `--verify` valida a integridade sem ligação à base. A exportação é
auditada e nunca apaga dados nem altera o estado da instituição.

Para criar o pacote, configurar localmente `COURSEPLATFORM_EXPORT_DATABASE_URL`
com uma ligação operacional autorizada à base e as credenciais de leitura do
Storage (`SUPABASE_URL` e `SUPABASE_SECRET_KEY` ou
`SUPABASE_SERVICE_ROLE_KEY`). Não guardar essas credenciais no repositório nem
colocá-las na linha de comandos. Executar:

```powershell
.\.venv\Scripts\python.exe scripts/export_institution.py --organization-id ORG-EXEMPLO --output C:\CaminhoSeguro\instituicao.zip
.\.venv\Scripts\python.exe scripts/export_institution.py --verify C:\CaminhoSeguro\instituicao.zip
```

O token da sessão global é pedido de forma interativa. O ZIP contém dados
pessoais em claro: proteger o destino e definir retenção antes de o utilizar.
É um pacote de portabilidade, **não um backup da plataforma nem um restauro
automático**. O procedimento rejeita ficheiros ou volumes acima dos limites
operacionais e rejeita a falta de uma das tabelas incluídas; novas tabelas
exigem revisão manual da lista de exportação. A primeira instituição
contém ficheiros Storage legados sem prefixo institucional; enquanto for a
única instituição, o pacote inclui todos os objetos do Storage. Com várias
instituições, inclui apenas ficheiros referenciados pelos registos exportados
ou por caminhos da instituição e dos seus cursos. Objetos legados sem vínculo
não podem ser atribuídos com segurança e exigem reconciliação manual.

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

Para futuras instalações, o procedimento recomendado é:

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

O provisionamento e a ativação de instituições continuam a exigir decisões
operacionais separadas. A aplicação desta migração não autorizou essas ações.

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
cópia e restauro próprios. Para migrações futuras, confirmar um backup
recuperável, ensaiar o seu restauro num ambiente isolado com acesso autorizado e
verificar separadamente os objetos de Storage. Na aplicação de M4 em produção,
esta salvaguarda foi dispensada por decisão explícita do proprietário.

## Pré-verificação e aplicação em produção

Antes da migração, no projeto `qzjtnpynxlpgdlwznueo`, consultas apenas de
leitura confirmaram a versão de aplicação `20261012120000`, uma organização, um
pedido de onboarding em `SUBMITTED` e nenhuma ligação já provisionada. O gatilho
legado de staff e as duas constraints antigas do pedido estavam presentes; a
coluna nova de isenção de membership ainda não existia. Estes eram os
pré-requisitos esperados para a migração `20261013090000` testada localmente.

Havia um operador global com papel de escrita ativo, três perfis administrativos e
um `OWNER` institucional ativo. O projeto está no plano gratuito e tinha 80
objetos no Storage na pré-verificação. Não foi encontrado um backup real acessível
através da ligação disponível; o ensaio de restauro real foi adiado por decisão
do proprietário. A ausência de cópia recuperável permanece um risco operacional.

A publicação compatível foi confirmada com readiness 200 no esquema antigo.
Depois da migração, as consultas confirmaram versão `20261013090000`, novas
constraints validadas, índice único presente, isenção do gatilho de staff ativa,
uma organização e nenhum pedido provisionado. Readiness, `/`, `/admin` e
`/platform` responderam 200; não surgiram erros de execução recentes na Vercel.

## Recuperação operacional

Após a migração `20261013090000`, não publicar a versão antiga da aplicação:
ela não reconhece a nova versão do esquema. Em caso de incidente, privilegiar
uma correção compatível com o esquema atual. Qualquer reversão do esquema exige
um procedimento separado, testado e acompanhado de cópia recuperável. Não
elimine candidaturas ou auditoria durante uma intervenção emergencial. A remoção
física, se algum dia for necessária, deve ser uma migração separada após exportar
e validar os dados.
