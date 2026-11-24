# Recuperação da central

## Estado registrado em 24/11/2026

- Projeto: `hdo-rio-verde---atendimento`.
- Firestore Standard: banco `(default)`, região `southamerica-east1` (São Paulo).
- Plano mantido: **Spark**. O responsável decidiu não alterar o faturamento neste momento; Blaze e backups gerenciados foram adiados.
- Backup agendado: ainda não ativado. A proposta de retenção inicial de **7 dias** não foi aplicada.
- Cópia local criptografada: também adiada por decisão explícita do responsável de deixar o backup diário pendente. Nenhuma exportação, automação ou tarefa agendada foi criada.
- Não há cópia separada do Firebase Authentication configurada neste procedimento.
- Anexos recebidos: o Firestore guarda os identificadores e metadados; os bytes são consultados na Meta sob demanda, com limite de 20 MB. Um futuro backup do Firestore não arquiva esses arquivos. A disponibilidade dos arquivos recebidos na Meta é temporária, de até sete dias. [Mídia na Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media).

## Referência futura: backups gerenciados

As etapas desta seção e o teste de restauração gerenciado abaixo dependem de uma futura decisão de usar o Blaze. Não fazem parte da configuração Spark atualmente escolhida.

Se o hospital optar por esse caminho, após confirmar o Blaze, abrir **Firestore → Recuperação de desastres** ou, no Google Cloud, **Firestore → Bancos de dados → Backups programados → Editar**. Selecionar o banco `(default)`, habilitar **Diário**, configurar a retenção aprovada e salvar.

Conferir novamente banco, região, recorrência e retenção. A hora exata do backup é determinada pelo serviço. O agendamento salvo ainda não comprova que uma cópia foi produzida: verificar a lista de backups, seu estado e horário antes de registrar uma recuperação como validada.

Para delegação operacional, usar `roles/datastore.backupSchedulesAdmin` e `roles/datastore.backupsViewer`. O operador de restauração também precisa de `roles/datastore.restoreAdmin`. Essas permissões pertencem à operação de recuperação; não devem ser acrescentadas à conta que executa o servidor.

O backup gerenciado inclui dados e índices, permanece na região de origem e não inclui políticas TTL. Backups e restaurações geram cobranças. [Documentação de backups](https://firebase.google.com/docs/firestore/backups).

## Primeiro teste de restauração

1. Quando houver uma cópia disponível, registrar seu identificador, horário e banco de origem.
2. Restaurar para **outro ID de banco**, por exemplo `recovery-check-20261124`, na mesma região. A restauração cria um banco novo e não sobrescreve um ID existente. Aguardar a operação terminar. [API de restauração](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases/restore).
3. Conferir IAM e regras de acesso direto do banco restaurado. O padrão da central é negar acesso direto aos clientes, conforme `firestore.rules`.
4. Verificar a cópia com um leitor administrativo isolado. O Admin SDK permite selecionar explicitamente esse banco por `getFirestore(app, databaseId)`. Não alterar as variáveis do Railway nem reiniciar o servidor durante o teste.
5. Conferir `hospitalOperations/main`, departamentos, categorias e perfis; comparar contagens e a associação dos perfis aos UIDs. Quando houver atendimentos, conferir seus responsáveis e departamentos sem publicar nomes, textos ou telefones em relatórios de validação.
6. Registrar o resultado e o tempo de recuperação. Combinar com o responsável a remoção posterior do banco de validação para evitar armazenamento indefinido.

O leitor não deve iniciar o servidor da aplicação nem o worker de envios. Se for necessário usar ferramentas da aplicação na cópia, manter as credenciais `META_*` ausentes nesse processo e definir explicitamente `META_CHANNEL_MODE=observe`. Esse modo também permite conferir recebimentos sem criar menus nem autorizar respostas; não substitui o isolamento da cópia.

## Antes de uma recuperação real

O código atual seleciona `getFirestore(app)` em `server/accounts.mjs`, portanto usa `(default)`. Uma futura troca para um banco com outro ID exige uma alteração explícita dessa configuração e sua validação. O teste isolado acima não exige alteração no produto.

Antes de reconectar o canal real à base recuperada:

- Reconciliar `whatsappOutbox` e recibos com os envios realizados desde o horário da cópia. Um job que aparece como pendente no backup pode já ter sido enviado depois; iniciar o worker imediatamente pode reenviá-lo.
- Manter `META_CHANNEL_MODE=observe` até terminar a conferência. A mudança de modo cria uma nova geração e impede o envio posterior de jobs pendentes de gerações anteriores; uma requisição de envio já em andamento não pode ser recolhida. Drenar os envios antes de uma transição planejada.
- Invalidar as sessões recuperadas para exigir novo login. A restauração pode recuperar registros de sessões que foram encerradas depois do backup e cujos cookies ainda estejam dentro das oito horas de validade.
- Conferir quais mensagens, cadastros e mudanças ocorreram entre a cópia e o incidente. Definir o corte operacional antes de reativar novos recebimentos e envios.

Esses cuidados decorrem do estado persistido pelo código em `server/store.mjs` e `server/outbox.mjs`. A restauração não deve encaminhar mensagens automaticamente durante a conferência.

## Recuperação dos acessos

O Firestore guarda os perfis e permissões da central; **Firebase Authentication é um serviço separado**. Uma restauração apenas do Firestore não restaura as senhas ou contas do Authentication.

Se o Authentication continuar íntegro, preservar as contas existentes. Se ele também precisar ser recuperado, preservar os mesmos **UIDs** dos perfis ao importar ou recriar contas, conferir conflitos de e-mail e usar o fluxo seguro de redefinição de senha de cada pessoa. Recriar somente pelo e-mail com um novo UID não recupera a associação com o perfil antigo. [Gerenciamento de usuários](https://firebase.google.com/docs/auth/admin/manage-users).

Se o hospital decidir manter uma cópia do Authentication que preserve senhas, definir uma exportação protegida separada e guardar sua configuração de hash com o mesmo cuidado de uma credencial. A exportação de hashes pelo Admin SDK depende de `firebaseauth.configs.getHashConfig`; não acrescentar esse privilégio ao servidor para realizar uma conferência de backup. [Exportação e importação](https://firebase.google.com/docs/cli/auth), [permissão de hashes](https://firebase.google.com/docs/auth/admin/manage-users#password_hashes_of_listed_users).
