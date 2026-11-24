# Conexão do WhatsApp do hospital

Registro de configuração atualizado em 24/11/2026 com os dados informados pelo hospital e o App ID confirmado no painel da Meta. O vínculo do número e os demais dados de cadastro ainda aguardam confirmação.

| Dado | Valor |
| --- | --- |
| Número informado pelo hospital | +55 64 99974-8080 |
| Número informado no formato internacional | `5564999748080` |
| Número exibido no WhatsApp Manager, com oito dígitos locais | +55 64 9974-8080 |
| Portfólio empresarial / Business ID | `511676134020206` |
| WABA ID informado para o hospital, com vínculo ao novo aplicativo ainda não confirmado | `4410011432650335` |
| App ID | `1650797566794445` |
| Phone Number ID do hospital | Pendente de identificação e confirmação nos ativos existentes |

O aplicativo **Hospital de Olhos Rio Verde** foi criado após a verificação da sessão na Meta. O cadastro pode ser consultado no [painel do aplicativo](https://developers.facebook.com/apps/1650797566794445/dashboard/?business_id=511676134020206).

Os [Termos da Plataforma do WhatsApp Business](https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform) e os [Termos da Cloud API](https://www.facebook.com/legal/Meta-Hosting-Terms-Cloud-API) foram aceitos no cadastro em 24/11/2026. O aviso de aceite desapareceu e a Meta exibiu os recursos de teste abaixo.

O número de telefone não substitui o Phone Number ID. O ID retornado pelo fluxo de cadastro deve ser conferido antes de preencher a configuração do servidor. Senhas, tokens, App Secret e códigos de confirmação devem permanecer fora do repositório e do chat.

## Ambiente de teste da Meta

Os recursos exibidos na configuração da API pertencem ao ambiente de teste.

| Dado | Valor observado |
| --- | --- |
| Número de teste | +1 (555) 141-6180 |
| WhatsApp Account / WAAC ID de teste | `1473734088065047` |
| Phone Number ID de teste | `1422977390903610` |
| Messaging Account / WABA ID de teste | `1161776269727069` |
| Versão Graph no exemplo cURL do painel | `v25.0` |
| Modelo de mensagem selecionado | `hello_world` |
| Idioma do modelo | `en_US` |
| Token de acesso | `SYSTEM_USER` válido, armazenado na configuração local ignorada pelo Git |
| Destinatário de teste | Celular autorizado e verificado, omitido deste registro |
| Envio de mensagens | Uma mensagem `hello_world` enviada pelo número de teste |
| Status observados na Meta | Enviada → Entregue → Entregue |
| Confirmação de leitura | Não observada |
| Publicação do aplicativo | Pendente |
| Webhook HTTPS público | Ainda não configurado |

A versão `v25.0` registra o exemplo apresentado no painel. A versão usada pelo servidor deve ser conferida na configuração do aplicativo. O WABA de teste `1161776269727069` e o Phone Number ID de teste `1422977390903610` identificam o número de teste da Meta. A ligação dos ativos reais do hospital ao novo aplicativo continua pendente de confirmação.

A mensagem de teste teve entrega confirmada pela Meta. Os tokens `USER` originais e substitutos foram revogados por `DELETE /me/permissions`, com invalidação de cada um confirmada pelo erro OAuth `190`. Um token substituto com acesso mais amplo foi usado somente para consultar seus metadados e revogá-lo.

A Meta documenta que tokens `USER` herdam o acesso do usuário aos ativos empresariais. Para o ambiente de teste, a pessoa responsável autorizou a criação de um usuário de sistema **Employee**, acesso somente ao aplicativo e aos ativos de teste e um token com validade máxima de 60 dias. [Tipos de token e acesso aos ativos](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business#comparison).

O usuário **CentralAtendimentoTestes** foi criado e as atribuições abaixo persistiram após recarregar o painel.

| Dado | Valor confirmado |
| --- | --- |
| Tipo do usuário de sistema | Employee |
| ID do usuário no Business Manager | `61596737737859` |
| ID retornado por `/me`, com escopo do aplicativo | `122101747395557924` |
| Nome retornado pela API | `CentralAtendimentoTestes` |
| Aplicativo atribuído | `1650797566794445`, controle total de gerenciamento do aplicativo |
| WhatsApp Account de teste atribuída | `1473734088065047`, acesso parcial para visualização do número e Mensagens |
| Messaging Account de teste atribuída | `1161776269727069`, controle total |
| Tipo e aplicativo do token em `debug_token` | `SYSTEM_USER`, aplicativo `1650797566794445`, válido |
| Permissões do token | `whatsapp_business_management`, `whatsapp_business_messaging` e `public_profile` incluída automaticamente pela Meta |
| Validade selecionada | 60 dias |
| Expiração retornada pela API, em UTC | `2027-01-23T18:03:44Z` |

O ID do Business Manager e o ID de `/me` identificam o usuário nos respectivos escopos. Os metadados desse token `SYSTEM_USER` não retornaram `granular_scopes.target_ids`. A atribuição exclusiva dos três ativos foi conferida no painel. A consulta `phone_numbers` da conta de teste retornou HTTP 200 com somente o Phone Number ID `1422977390903610`. As consultas às contas reais `4410011432650335` e `1255458446803769` foram negadas com HTTP 400 e código Graph `100`.

O arquivo local `.env.meta-test.credentials`, ignorado pelo Git, contém o novo token `SYSTEM_USER`, os metadados de teste e o destinatário autorizado. As chaves antigas de tokens `USER` foram removidas. O arquivo temporário `.env.meta-token-audit` foi removido. O App Secret e o webhook público continuam pendentes de configuração.

Ao conferir telas com credenciais, use texto visível sem URLs e comprovantes recortados que omitam segredos. URLs do Postman com o parâmetro `env[]` podem conter o token codificado em base64. Um dump completo do DOM pode revelar esse valor mesmo que o campo de token tenha sido ocultado.

Para publicar o aplicativo, completar os itens exigidos no painel, incluindo ícone, URL pública da política de privacidade e instruções ou callback de exclusão de dados. A documentação do caso de uso WhatsApp orienta revisar os requisitos e concluir em **Publicar**. Eventuais exigências de App Review dependem do acesso solicitado e devem ser verificadas no próprio aplicativo. [Requisitos de publicação da Meta](https://developers.facebook.com/documentation/development/create-an-app/whatsapp-use-case#publish).

## Manter o aplicativo no celular

O caminho previsto é a coexistência: WhatsApp Business no celular e Cloud API no mesmo número. A [documentação oficial da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/) exige que a integração de Embedded Signup seja oferecida por um **Tech Provider ou Solution Partner**. A criação de um app comum, isoladamente, não comprova acesso a esse fluxo nem a elegibilidade do número.

A consulta ao WhatsApp Manager mostrou **Hospital de Olhos Rio Verde**, o número exibido **+55 64 9974-8080**, status **Conectado** e **um parceiro**. Esse número exibido e o número de nove dígitos informado pelo hospital são observações distintas que precisam ser conciliadas nos ativos da Meta. A consulta ainda não confirmou o Phone Number ID nem a ligação com o aplicativo `1650797566794445`.

Antes de alterar a integração do número em uso:

1. Conferir o número canônico, o WABA, o Phone Number ID, o parceiro atual e os aplicativos já vinculados. A criação do aplicativo e a configuração de teste estão concluídas. Na sessão consultada, o portfólio “Hospital de Olhos Rio Verde” aparece como não verificado.
2. Confirmar as permissões e a situação da integração atual com o parceiro. Se for necessário um novo Embedded Signup, definir o Tech Provider/Solution Partner responsável e usar uma versão atualmente suportada do cadastro.
3. Disponibilizar o servidor em uma URL HTTPS que a Meta consiga alcançar. A prévia estática do Sites não executa o webhook; o endereço local também não recebe chamadas da Meta.
4. Se a conferência indicar necessidade de cadastro, usar a opção oficial de conectar a conta existente do WhatsApp Business. A pessoa com o celular confirma a conexão pelo método apresentado pela Meta.
5. Confirmar os IDs e as credenciais correspondentes à integração escolhida. No fluxo de coexistência, a Meta orienta pular o registro convencional do número, pois ele já está registrado.

## Servidor

As seis variáveis `META_*` em [.env.example](../.env.example) devem ser preenchidas juntas, no ambiente privado do servidor. Não preencher parcialmente o `.env` em uso: o servidor rejeita uma configuração incompleta. `Business ID`, `App ID` e o telefone são referências de cadastro; não substituem `META_WABA_ID`, `META_PHONE_NUMBER_ID` ou `META_APP_SECRET`.

Configure `https://<origem-do-servidor>/webhooks/whatsapp` como callback, com o mesmo token de verificação. O servidor valida a assinatura do corpo bruto, o WABA e o Phone Number ID antes de processar mensagens.

Para a operação implementada, assine `messages` e `smb_message_echoes`. A integração distingue mensagens recebidas de pacientes das mensagens de texto enviadas pelo aplicativo do celular. Ecos de texto entram no histórico do atendimento correspondente ao horário do envio, sem enviar o menu, mudar a atribuição, criar leads ou renovar a janela de 24 horas. Se não houver atendimento correspondente, o texto permanece pendente e não cria nem entra automaticamente no próximo atendimento do contato.

Importação do histórico anterior, sincronização de contatos, mídia enviada pelo celular e edição/exclusão de mensagens ainda não estão implementadas. Não iniciar a sincronização de histórico como se ela já fosse suportada. A Meta exige suporte adicional aos eventos `history`, `smb_app_state_sync` e `account_update` para o fluxo completo descrito em sua documentação.

## Validar antes de atender pacientes

Use primeiro contatos de teste autorizados. Confira o recebimento, a seleção de departamento, a distribuição única entre dois atendentes, a resposta pelo painel, o texto enviado pelo celular e o encerramento que libera a próxima conversa. Repita um webhook com o mesmo ID para confirmar que não duplica mensagens nem atendimentos. Confirme os recibos da Meta e a restrição de resposta fora da janela de 24 horas.

A validação local usa payloads e destinatários fictícios; ela não comprova que o número real foi conectado. A integração só pode ser declarada ativa depois da confirmação no cadastro da Meta e de um teste autorizado de ponta a ponta.
