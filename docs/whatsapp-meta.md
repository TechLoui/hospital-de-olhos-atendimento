# Conexão do WhatsApp do hospital

Registro de configuração atualizado em 24/11/2026 com os dados informados pelo hospital e as verificações realizadas no painel da Meta e no servidor. O servidor público está configurado somente com os ativos de teste. A conexão existente do número real foi preservada.

| Dado | Valor |
| --- | --- |
| Número informado pelo hospital | +55 64 99974-8080 |
| Número informado no formato internacional | `5564999748080` |
| Número exibido no WhatsApp Manager, com oito dígitos locais | +55 64 9974-8080 |
| Portfólio empresarial / Business ID | `511676134020206` |
| WABA ID do hospital, confirmado no WhatsApp Manager pelo `asset_id` | `4410011432650335` |
| App ID | `1650797566794445` |
| Phone Number ID do hospital, confirmado no WhatsApp Manager | `1041569885698137` |
| Parceiro atual do ativo real | Wellon Digital Ltda, com controle total |

O aplicativo **Hospital de Olhos Rio Verde** foi criado após a verificação da sessão na Meta. O cadastro pode ser consultado no [painel do aplicativo](https://developers.facebook.com/apps/1650797566794445/dashboard/?business_id=511676134020206).

Os [Termos da Plataforma do WhatsApp Business](https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform) e os [Termos da Cloud API](https://www.facebook.com/legal/Meta-Hosting-Terms-Cloud-API) foram aceitos no cadastro em 24/11/2026. O aviso de aceite desapareceu e a Meta exibiu os recursos de teste abaixo.

O número de telefone não substitui o Phone Number ID. A confirmação dos IDs reais no Manager não comprova acesso pelo token de teste nem ativa o número real neste servidor. Senhas, tokens, App Secret e códigos de confirmação devem permanecer fora do repositório e do chat.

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
| Token de acesso | `SYSTEM_USER` válido, armazenado na configuração local ignorada pelo Git e no ambiente privado do Railway |
| Destinatário de teste | Celular autorizado e verificado, omitido deste registro |
| Envio de mensagens já registrado | Uma mensagem `hello_world` enviada pelo número de teste; nenhum novo envio nesta etapa |
| Status observados na Meta | Enviada → Entregue → Entregue |
| Confirmação de leitura | Não observada |
| Publicação do aplicativo | Pendente |
| Webhook HTTPS público | Configurado e verificado no painel da Meta, usando os ativos de teste |

A versão `v25.0` registra o exemplo apresentado no painel e a versão Graph configurada para os envios do servidor. A assinatura dos campos do webhook foi configurada na versão `v27.0`. O WABA de teste `1161776269727069` e o Phone Number ID de teste `1422977390903610` identificam os únicos ativos WhatsApp configurados no servidor. O vínculo do novo aplicativo aos ativos reais e as credenciais de produção continuam pendentes.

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

O arquivo local `.env.meta-test.credentials`, ignorado pelo Git, contém o token `SYSTEM_USER`, os metadados de teste e o destinatário autorizado. As chaves antigas de tokens `USER` foram removidas. O arquivo temporário `.env.meta-token-audit` foi removido. Sob autorização explícita, o App Secret foi obtido e o token de verificação foi configurado, ambos salvos somente na configuração local ignorada pelo Git e no ambiente privado do Railway. Nenhum desses valores aparece neste registro.

Ao conferir telas com credenciais, use texto visível sem URLs e comprovantes recortados que omitam segredos. URLs do Postman com o parâmetro `env[]` podem conter o token codificado em base64. Um dump completo do DOM pode revelar esse valor mesmo que o campo de token tenha sido ocultado.

As páginas públicas de [privacidade](https://hospital-atendimento-production.up.railway.app/privacidade) e de [solicitação de exclusão](https://hospital-atendimento-production.up.railway.app/exclusao) foram aprovadas pelo responsável e salvas nas configurações básicas do aplicativo na Meta. A exclusão é solicitada pelo canal do hospital e analisada manualmente; não há callback de exclusão automática implementado.

O aplicativo continua **não publicado**. O envio do ícone ainda está pendente devido às permissões de acesso do navegador. Para publicar, completar esse item e os demais requisitos apresentados no painel, revisar e concluir em **Publicar**. Eventuais exigências de App Review dependem do acesso solicitado e devem ser verificadas no próprio aplicativo. [Requisitos de publicação da Meta](https://developers.facebook.com/documentation/development/create-an-app/whatsapp-use-case#publish).

## Manter o aplicativo no celular

O caminho previsto é a coexistência: WhatsApp Business no celular e Cloud API no mesmo número. A [documentação oficial da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/) exige que a integração de Embedded Signup seja oferecida por um **Tech Provider ou Solution Partner**. A criação de um app comum, isoladamente, não comprova acesso a esse fluxo nem a elegibilidade do número.

A consulta ao WhatsApp Manager mostrou **Hospital de Olhos Rio Verde**, o número exibido **+55 64 9974-8080**, status **Conectado**, Phone Number ID **`1041569885698137`**, WABA **`4410011432650335`** e o parceiro **Wellon Digital Ltda**, com controle total. A associação ao WABA foi confirmada pelo `asset_id` do Manager. O número exibido com oito dígitos locais e o número canônico de nove dígitos informado pelo hospital permanecem registrados separadamente. A conexão existente não foi alterada; a consulta não comprova vínculo do número real com o aplicativo `1650797566794445`.

Antes de alterar a integração do número em uso:

1. Conciliar a apresentação do número canônico e conferir os aplicativos já vinculados aos ativos reais. O WABA, o Phone Number ID e o parceiro atual foram identificados no Manager. Na sessão consultada, o portfólio “Hospital de Olhos Rio Verde” aparece como não verificado.
2. Confirmar as permissões e a situação da integração atual com o parceiro. Se for necessário um novo Embedded Signup, definir o Tech Provider/Solution Partner responsável e usar uma versão atualmente suportada do cadastro.
3. Usar o servidor HTTPS público já disponibilizado para validar a integração escolhida com as credenciais correspondentes. A prévia estática do Sites não executa o webhook; o endereço local também não recebe chamadas da Meta.
4. Se a conferência indicar necessidade de cadastro, usar a opção oficial de conectar a conta existente do WhatsApp Business. A pessoa com o celular confirma a conexão pelo método apresentado pela Meta.
5. Confirmar os IDs e as credenciais correspondentes à integração escolhida. No fluxo de coexistência, a Meta orienta pular o registro convencional do número, pois ele já está registrado.

## Servidor

O servidor de teste está disponível em <https://hospital-atendimento-production.up.railway.app>. A consulta a `/healthz` retornou HTTP **200**; `/api/state` sem autenticação retornou HTTP **401**.

As seis variáveis `META_*` em [.env.example](../.env.example) estão preenchidas no ambiente privado do Railway, somente com a configuração da conta de teste. Elas devem ser preenchidas juntas: o servidor rejeita uma configuração incompleta. `Business ID`, `App ID` e o telefone são referências de cadastro; não substituem `META_WABA_ID`, `META_PHONE_NUMBER_ID` ou `META_APP_SECRET`. A presença dessas variáveis não comprova prontidão do número real.

O callback <https://hospital-atendimento-production.up.railway.app/webhooks/whatsapp> foi verificado no painel da Meta. Os campos `messages` e `smb_message_echoes` estão assinados na versão `v27.0`. O servidor valida a assinatura do corpo bruto, o WABA e o Phone Number ID antes de processar mensagens.

Na conta de teste, o primeiro `GET /1161776269727069/subscribed_apps` mostrou somente o aplicativo Meta DevX. Após autorização, o `POST` no mesmo recurso retornou HTTP **200**, com sucesso, e um novo `GET` confirmou a assinatura do aplicativo **`1650797566794445`**.

As verificações HTTP do endpoint retornaram:

| Verificação | Resultado observado |
| --- | --- |
| Challenge de verificação com o token esperado | HTTP 200 |
| POST com assinatura HMAC inválida | HTTP 403 |
| POST com assinatura HMAC válida, sem mensagens | HTTP 200 |

Esses resultados confirmam a verificação do callback e a validação de assinatura do servidor. Não confirmam a entrega de um POST de teste disparado pelo painel da Meta nem substituem o teste de mensagens de ponta a ponta. Nenhuma nova mensagem real foi enviada nesta etapa.

A operação implementada utiliza `messages` e `smb_message_echoes`, já assinados na configuração de teste. A integração distingue mensagens recebidas de pacientes das mensagens de texto enviadas pelo aplicativo do celular. Ecos de texto entram no histórico do atendimento correspondente ao horário do envio, sem enviar o menu, mudar a atribuição, criar leads ou renovar a janela de 24 horas. Se não houver atendimento correspondente, o texto permanece pendente e não cria nem entra automaticamente no próximo atendimento do contato.

Importação do histórico anterior, sincronização de contatos, mídia enviada pelo celular e edição/exclusão de mensagens ainda não estão implementadas. Não iniciar a sincronização de histórico como se ela já fosse suportada. A Meta exige suporte adicional aos eventos `history`, `smb_app_state_sync` e `account_update` para o fluxo completo descrito em sua documentação.

## Recuperação do banco de dados

O responsável escolheu o plano Blaze com backup diário do Firestore. A mudança de plano ainda depende da etapa final manual de faturamento: o upgrade e o backup diário **não estão ativos**. Essa decisão não deve ser registrada como proteção já configurada. A retenção e a validação da recuperação deverão ser confirmadas na configuração efetiva.

## Validar antes de atender pacientes

Use primeiro contatos de teste autorizados. Confira o recebimento, a seleção de departamento, a distribuição única entre dois atendentes, a resposta pelo painel, o texto enviado pelo celular e o encerramento que libera a próxima conversa. Repita um webhook com o mesmo ID para confirmar que não duplica mensagens nem atendimentos. Confirme os recibos da Meta e a restrição de resposta fora da janela de 24 horas.

A validação local usa payloads e destinatários fictícios; ela não comprova que o número real foi conectado. O servidor público usa somente os ativos de teste. O token de produção e a validação de prontidão do número real ainda não foram concluídos. A integração do hospital só pode ser declarada ativa neste servidor depois da confirmação no cadastro da Meta e de um teste autorizado de ponta a ponta.
