# Conexão do WhatsApp do hospital

Registro de configuração atualizado em 24/11/2026 com os dados informados pelo hospital e as verificações realizadas no painel da Meta e no servidor. O app foi publicado, o acesso restrito de produção foi confirmado e as credenciais reais foram implantadas no Railway. O WABA real está assinado e um recebimento real já entrou na fila. O servidor continua em **observação, com todos os envios desabilitados**. O painel da Meta não disponibilizou a seleção da central como respondente; a transição depende da coordenação com a Wellon antes de ativar respostas. A conexão existente do número real foi preservada.

| Dado | Valor |
| --- | --- |
| Telefone público confirmado pelo hospital e exibido no WhatsApp Manager | +55 64 9974-8080 |
| Telefone público no formato internacional | `556499748080` |
| Portfólio empresarial / Business ID | `511676134020206` |
| WABA ID do hospital, confirmado no WhatsApp Manager pelo `asset_id` | `4410011432650335` |
| WAAC real atribuído ao usuário de sistema | `2126842537904631` |
| App ID | `1650797566794445` |
| Phone Number ID do hospital, confirmado no WhatsApp Manager | `1041569885698137` |
| Parceiro atual do ativo real | Wellon Digital Ltda, com controle total |

O aplicativo **Hospital de Olhos Rio Verde** foi criado após a verificação da sessão na Meta e **publicado em 24/11/2026**, com a confirmação “Seu app foi publicado com sucesso”. O cadastro pode ser consultado no [painel do aplicativo](https://developers.facebook.com/apps/1650797566794445/dashboard/?business_id=511676134020206). A publicação não comprova que o número real já esteja conectado ao servidor.

Os [Termos da Plataforma do WhatsApp Business](https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform) e os [Termos da Cloud API](https://www.facebook.com/legal/Meta-Hosting-Terms-Cloud-API) foram aceitos no cadastro em 24/11/2026. O aviso de aceite desapareceu e a Meta exibiu os recursos de teste abaixo.

O número de telefone não substitui o Phone Number ID. A confirmação dos IDs reais no Manager não comprova acesso pelo token de teste nem ativa o número real neste servidor. Senhas, tokens, App Secret e códigos de confirmação devem permanecer fora do repositório e do chat.

## Histórico do ambiente de teste da Meta

Os recursos abaixo registram a configuração original de teste; os dois ativos WhatsApp de teste foram posteriormente retirados do usuário de sistema e seu token foi revogado.

| Dado | Valor observado |
| --- | --- |
| Número de teste | +1 (555) 141-6180 |
| WhatsApp Account / WAAC ID de teste | `1473734088065047` |
| Phone Number ID de teste | `1422977390903610` |
| Messaging Account / WABA ID de teste | `1161776269727069` |
| Versão Graph no exemplo cURL do painel | `v25.0` |
| Modelo de mensagem selecionado | `hello_world` |
| Idioma do modelo | `en_US` |
| Token de acesso | `SYSTEM_USER` de teste revogado em 24/11/2026; invalidação confirmada por HTTP 401, OAuth `190` |
| Destinatário de teste | Celular autorizado e verificado, omitido deste registro |
| Envio de mensagens já registrado | Uma mensagem `hello_world` enviada pelo número de teste; nenhum novo envio nesta etapa |
| Status observados na Meta | Enviada → Entregue → Entregue |
| Confirmação de leitura | Não observada |
| Publicação do aplicativo | Concluída em 24/11/2026 |
| Webhook HTTPS público | Configurado e verificado no painel da Meta, usando os ativos de teste |

A versão `v25.0` registra o exemplo apresentado no painel e a versão Graph configurada para os envios do servidor. A assinatura dos campos do webhook foi configurada na versão `v27.0`. O WABA de teste `1161776269727069` e o Phone Number ID de teste `1422977390903610` identificam a configuração original do servidor, posteriormente substituída pelos ativos reais. O estado atual de produção está registrado nas seções seguintes.

A mensagem de teste teve entrega confirmada pela Meta. Os tokens `USER` originais e substitutos foram revogados por `DELETE /me/permissions`, com invalidação de cada um confirmada pelo erro OAuth `190`. Um token substituto com acesso mais amplo foi usado somente para consultar seus metadados e revogá-lo.

A Meta documenta que tokens `USER` herdam o acesso do usuário aos ativos empresariais. Para o ambiente de teste, a pessoa responsável autorizou a criação de um usuário de sistema **Employee**, acesso somente ao aplicativo e aos ativos de teste e um token com validade máxima de 60 dias. [Tipos de token e acesso aos ativos](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business#comparison).

O usuário **CentralAtendimentoTestes** foi criado e as atribuições abaixo persistiram após recarregar o painel. A tabela registra a verificação histórica do acesso de teste, antes da conversão para produção. Após autorização, todos os tokens desse usuário foram anulados e a invalidação foi confirmada antes de ampliar seu acesso a qualquer ativo real. As atribuições e a validação atuais de produção estão na seção seguinte.

| Dado | Valor confirmado |
| --- | --- |
| Tipo do usuário de sistema | Employee |
| ID do usuário no Business Manager | `61596737737859` |
| ID retornado por `/me`, com escopo do aplicativo | `122101747395557924` |
| Nome retornado pela API | `CentralAtendimentoTestes` |
| Aplicativo atribuído | `1650797566794445`, controle total de gerenciamento do aplicativo |
| WhatsApp Account de teste atribuída | `1473734088065047`, acesso parcial para visualização do número e Mensagens |
| Messaging Account de teste atribuída | `1161776269727069`, controle total |
| Tipo e aplicativo do token na verificação original de `debug_token` | `SYSTEM_USER`, aplicativo `1650797566794445`; token agora revogado |
| Permissões do token | `whatsapp_business_management`, `whatsapp_business_messaging` e `public_profile` incluída automaticamente pela Meta |
| Validade selecionada | 60 dias |
| Expiração original retornada pela API, em UTC | `2027-01-23T18:03:44Z`; revogado antes dessa data |

O ID do Business Manager e o ID de `/me` identificam o usuário nos respectivos escopos. Os metadados desse token `SYSTEM_USER` não retornaram `granular_scopes.target_ids`. A atribuição exclusiva dos três ativos foi conferida no painel. A consulta `phone_numbers` da conta de teste retornou HTTP 200 com somente o Phone Number ID `1422977390903610`. As consultas às contas reais `4410011432650335` e `1255458446803769` foram negadas com HTTP 400 e código Graph `100`.

O arquivo local `.env.meta-test.credentials`, ignorado pelo Git, foi usado para guardar a configuração de teste e o destinatário autorizado; seu token `SYSTEM_USER` foi revogado e removido do arquivo. As chaves antigas de tokens `USER` foram removidas. O arquivo temporário `.env.meta-token-audit` foi removido. Sob autorização explícita, o App Secret foi obtido e o token de verificação foi configurado, ambos salvos somente na configuração local ignorada pelo Git e no ambiente privado do Railway. Nenhum desses valores aparece neste registro.

Ao conferir telas com credenciais, use texto visível sem URLs e comprovantes recortados que omitam segredos. URLs do Postman com o parâmetro `env[]` podem conter o token codificado em base64. Um dump completo do DOM pode revelar esse valor mesmo que o campo de token tenha sido ocultado.

As páginas públicas de [privacidade](https://hospital-atendimento-production.up.railway.app/privacidade) e de [solicitação de exclusão](https://hospital-atendimento-production.up.railway.app/exclusao) foram aprovadas pelo responsável e salvas nas configurações básicas do aplicativo na Meta. A exclusão é solicitada pelo canal do hospital e analisada manualmente; não há callback de exclusão automática implementado.

O painel **Publicar** confirmou todos os requisitos necessários e a publicação foi concluída. O envio do ícone não foi confirmado e não impediu essa publicação. Eventuais exigências de App Review dependem do acesso solicitado e devem ser verificadas no próprio aplicativo. [Requisitos de publicação da Meta](https://developers.facebook.com/documentation/development/create-an-app/whatsapp-use-case#publish).

## Acesso de produção confirmado

A conversão do usuário Employee `61596737737859` foi confirmada após recarregar o painel: os dois ativos de teste foram removidos e restaram exatamente os três ativos abaixo. A Meta recusou a renomeação para `CentralAtendimentoProducao` com “Nome não permitido”; a identidade conserva o nome **CentralAtendimentoTestes** e o mesmo ID, agora com os ativos reais autorizados. O nome não identifica o ambiente do token.

| Ativo atual | Permissão confirmada |
| --- | --- |
| App `1650797566794445` | Controle total de gerenciamento do aplicativo |
| WAAC `2126842537904631`, Hospital De Olhos Rio Verde (Wellon) | Acesso parcial: visualização do número e Mensagens |
| Messaging Account / WABA `4410011432650335` | Controle total |

Foi gerado um novo token de 60 dias. A consulta `debug_token` retornou HTTP **200**, token válido, tipo `SYSTEM_USER`, app `1650797566794445`, permissões `whatsapp_business_management`, `whatsapp_business_messaging` e `public_profile` e expiração em **2027-01-23T20:07:25Z**. O token está salvo no arquivo local `.env.meta-production.credentials`, ignorado pelo Git, e nas variáveis privadas do Railway. A implantação da troca de token, Phone Number ID e WABA foi concluída; a correspondência dos três valores e de `META_CHANNEL_MODE=observe` foi conferida sem revelar seus conteúdos.

Com esse token, `GET /4410011432650335/phone_numbers` retornou HTTP **200** e somente o Phone Number ID real **`1041569885698137`**. O acesso à conta de teste `1161776269727069` foi negado com HTTP **400**, código Graph **100**. A consulta direta ao outro WABA `1255458446803769`, com campos `id,name`, também foi negada com HTTP **400**, código **100**; uma consulta `phone_numbers` desse outro ID retornou lista vazia, o que isoladamente não comprova acesso ao WABA.

Essas verificações comprovam as atribuições e a autorização do token para os ativos esperados. A assinatura e o recebimento real foram posteriormente confirmados, conforme a seção Servidor; o envio e a transferência operacional ainda não foram ativados.

## Manter o aplicativo no celular

O caminho previsto é a coexistência: WhatsApp Business no celular e Cloud API no mesmo número. A [documentação oficial da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/) exige que a integração de Embedded Signup seja oferecida por um **Tech Provider ou Solution Partner**. A criação de um app comum, isoladamente, não comprova acesso a esse fluxo nem a elegibilidade do número.

A consulta ao WhatsApp Manager mostrou **Hospital de Olhos Rio Verde**, o número exibido **+55 64 9974-8080**, status **Conectado**, Phone Number ID **`1041569885698137`**, WABA **`4410011432650335`** e o parceiro **Wellon Digital Ltda**, com controle total. A associação ao WABA foi confirmada pelo `asset_id` do Manager. O responsável confirmou que o telefone público correto é **`+556499748080`**, o mesmo exibido no Manager. A conexão existente foi preservada durante a preparação da central; o vínculo posterior do app e o recebimento em observação estão registrados na seção Servidor.

Antes de alterar a integração do número em uso:

1. Usar o telefone confirmado `+556499748080` e conferir os aplicativos vinculados aos ativos reais. O WABA, o Phone Number ID e o parceiro atual foram identificados no Manager. Na sessão consultada, o portfólio “Hospital de Olhos Rio Verde” aparece como não verificado.
2. Confirmar as permissões e a situação da integração atual com o parceiro. Se for necessário um novo Embedded Signup, definir o Tech Provider/Solution Partner responsável e usar uma versão atualmente suportada do cadastro.
3. Usar o servidor HTTPS público já disponibilizado para validar a integração escolhida com as credenciais correspondentes. A prévia estática do Sites não executa o webhook; o endereço local também não recebe chamadas da Meta.
4. Se a conferência indicar necessidade de cadastro, abrir **Conectar pela Meta** e depois **Continuar na Meta**. O painel inicia o [Embedded Signup v5](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5). Escolher o WhatsApp Business existente e confirmar no celular responsável. A Meta apresenta o QR Code ou o código de confirmação.
5. Confirmar os IDs e as credenciais correspondentes à integração escolhida. No fluxo de coexistência, a Meta orienta pular o registro convencional do número, pois ele já está registrado.

## Servidor

O servidor público está disponível em <https://hospital-atendimento-production.up.railway.app>. A revisão **`f8e6bb9`** foi enviada à branch principal e implantada. A consulta a `/healthz` retornou HTTP **200**; `/api/state` sem autenticação retornou HTTP **401**. O frontend servido contém o novo bloqueio de envio, e a consulta administrativa ao Firestore confirmou `whatsappChannel.mode=observe` com uma geração configurada.

As seis variáveis de credenciais `META_*` em [.env.example](../.env.example) foram preenchidas originalmente com a conta de teste; o token dessa configuração foi revogado durante a conversão. A troca de `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID` e `META_WABA_ID` para produção foi implantada no ambiente privado do Railway, preservando `META_CHANNEL_MODE=observe`. As credenciais devem permanecer completas: o servidor rejeita uma configuração incompleta. `Business ID`, `App ID` e o telefone são referências de cadastro; não substituem `META_WABA_ID`, `META_PHONE_NUMBER_ID` ou `META_APP_SECRET`. A presença dessas variáveis não comprova autorização operacional para responder.

O callback <https://hospital-atendimento-production.up.railway.app/webhooks/whatsapp> foi verificado no painel da Meta. Os campos `messages`, `smb_message_echoes` e `messaging_handovers` estão assinados na versão `v27.0`; a ativação do terceiro campo foi confirmada no painel sem desativar os dois anteriores. O servidor valida a assinatura do corpo bruto, o WABA e o Phone Number ID antes de processar mensagens.

Na conta de teste, o primeiro `GET /1161776269727069/subscribed_apps` mostrou somente o aplicativo Meta DevX. Após autorização, o `POST` no mesmo recurso retornou HTTP **200**, com sucesso, e um novo `GET` confirmou a assinatura do aplicativo **`1650797566794445`**.

No WABA real `4410011432650335`, o `GET subscribed_apps` inicial mostrou somente a Wellon, app **`612028344013266`**. O `POST` de assinatura da central retornou HTTP **200**, `success=true`; o `GET` seguinte retornou HTTP **200** e confirmou ambos os apps: central **`1650797566794445`** e Wellon **`612028344013266`**. A assinatura adicionou a central sem retirar a Wellon.

Após essa configuração, foi confirmado o recebimento real por webhook com validação HMAC e persistência: **um atendimento WhatsApp em fila**, `lastInboundAt=2026-11-24T20:13:25.155Z` e **zero jobs de saída**. A conferência usou apenas estado e contagens, sem inspecionar nem registrar neste relatório texto, nome ou telefone do contato. O canal permaneceu em observação. Havia **um administrador ativo e nenhum atendente** cadastrado; não houve distribuição real para equipe nem resposta por este serviço. Foi solicitado ao responsável que iniciasse um teste pelo celular autorizado, ainda sem confirmação de resultado neste registro.

As verificações HTTP do endpoint retornaram:

| Verificação | Resultado observado |
| --- | --- |
| Challenge de verificação com o token esperado | HTTP 200 |
| POST com assinatura HMAC inválida | HTTP 403 |
| POST com assinatura HMAC válida, sem mensagens | HTTP 200 |

Esses resultados confirmam a verificação do callback e a validação de assinatura do servidor. Não confirmam a entrega de um POST de teste disparado pelo painel da Meta nem substituem o teste de mensagens de ponta a ponta. Nenhuma nova mensagem real foi enviada nesta etapa.

A operação implementada utiliza `messages` e `smb_message_echoes`, preservados na configuração atual, além de `messaging_handovers` para o controle conhecido da conversa. A integração distingue mensagens recebidas de pacientes das mensagens de texto enviadas pelo aplicativo do celular. Ecos de texto entram no histórico do atendimento correspondente ao horário do envio, sem enviar o menu, mudar a atribuição, criar leads ou renovar a janela de 24 horas. Se não houver atendimento correspondente, o texto permanece pendente e não cria nem entra automaticamente no próximo atendimento do contato.

Importação do histórico anterior, sincronização de contatos, mídia enviada pelo celular e edição/exclusão de mensagens ainda não estão implementadas. Não iniciar a sincronização de histórico como se ela já fosse suportada. A Meta exige suporte adicional aos eventos `history`, `smb_app_state_sync` e `account_update` para o fluxo completo descrito em sua documentação.

## Transição para o número real

O servidor implantado usa a variável privada `META_CHANNEL_MODE`, com os valores `observe` e `active`; a ausência da variável mantém o padrão `active`. O modo não é editável pelas configurações do painel. A revisão `f8e6bb9` está implantada e o modo efetivo **`observe`**, com geração, foi confirmado no Firestore antes de trocar as credenciais ou assinar o WABA real.

Em `observe`, os recebimentos assinados continuam sendo registrados, com deduplicação, texto e metadados de anexos, e podem entrar na fila. O servidor não cria menus nem novos jobs de resposta, rejeita respostas humanas e não inicia o worker de envios. Cada mudança de modo grava uma nova geração; ao voltar a processar, os jobs pendentes de gerações anteriores são cancelados, evitando sua reprodução tardia. Uma requisição de envio já em andamento não pode ser recolhida: drenar os envios antes de uma mudança planejada.

Em `active`, `WHATSAPP_AUTOMATIC_INTAKE_REPLIES=false` pausa o menu e a confirmação automática da triagem. A equipe pode responder pela Cloud API dentro da janela de atendimento. A IA continua selecionando a fila e, quando o destino não é claro, o atendimento entra no departamento padrão. As conversas abertas em observação continuam visíveis e voltam à fila operacional quando o contato envia uma nova mensagem.

Sequência da conexão, com o estado registrado:

1. **Concluído:** implantar o servidor em `observe` antes da troca de credenciais e da assinatura real; saúde HTTP 200 e modo/geração confirmados.
2. **Concluído:** revogar o token de teste antes das ampliações, retirar seus ativos, confirmar os três ativos autorizados e gerar/verificar o token de produção. A configuração local está protegida e ignorada pelo Git. As credenciais privadas foram implantadas no Railway e conferidas sem exposição.
3. **Concluído:** trocar as credenciais mantendo `observe`, assinar o WABA real e conferir ambos os apps no resultado, preservando a Wellon. `POST /WABA_ID/subscribed_apps` adiciona o app que faz a chamada; **não remove nem substitui o app da Wellon**. [Assinatura do WABA](https://www.postman.com/meta/whatsapp-business-platform/request/26gui66/subscribe-to-a-waba).
4. **Verificado, com bloqueio externo:** a aba de encaminhamento do WAAC `2126842537904631` mostra “Conversation routing needs at least two responders” e a opção de atribuir parceiro. Na sessão consultada, ela não oferece o app próprio `1650797566794445` como segundo respondente selecionável, apesar de a API confirmar dois apps assinados no WABA. A consulta não demonstrou um procedimento público aplicável a este caso para torná-lo selecionável; não estabelece uma exclusão geral de integrações diretas. Não foi criada uma atribuição do próprio negócio como parceiro nem tratado o app como BSP. Antes de configurar o encaminhamento, todos os apps assinados recebem as mensagens e não há um respondente principal definido por esse mecanismo. [Preparação do encaminhamento](https://developers.facebook.com/documentation/business-messaging/whatsapp/conversation-routing/prepare-for-conversation-routing/).
5. **Pendente de coordenação com a Wellon:** combinar o corte das respostas atuais e o tratamento dos atendimentos abertos. Solicitar que a Wellon pare de responder e retire **a assinatura de seu próprio app `612028344013266`** do WABA `4410011432650335`, preservando número, WABA e dados existentes. O endpoint `DELETE /WABA_ID/subscribed_apps` remove o app autenticado na chamada: executá-lo com o token da central retiraria o app `1650797566794445`, sem remover a Wellon. Essa retirada deve ser realizada pelo responsável pelo app da Wellon. Nenhuma solicitação foi enviada à empresa nesta etapa. [Remover a assinatura do próprio app](https://www.postman.com/meta/whatsapp-business-platform/request/r7pov2c/unsubscribe-from-a-waba).
6. **Pendente antes da ativação:** após a confirmação da Wellon, consultar novamente `GET /4410011432650335/subscribed_apps` e confirmar que resta somente o app `1650797566794445`. Preparar os atendentes e departamentos pelo administrador; na conferência havia um administrador ativo e nenhum atendente. Validar o recebimento com o contato autorizado enquanto o envio permanece bloqueado. Com o corte confirmado e a equipe pronta, ativar `active` na janela combinada e concluir o teste controlado de resposta, recibos, fila e encerramento. Nenhum envio foi ativado nesta etapa.

Texto preparado para o hospital encaminhar à Wellon, quando decidir a janela da troca — **rascunho, não enviado**:

> Estamos preparando a troca da central de atendimento do Hospital de Olhos Rio Verde. Precisamos combinar uma janela para interromper as respostas automáticas e humanas da integração Wellon, concluir ou encaminhar os atendimentos abertos e retirar somente a assinatura do app Wellon `612028344013266` no WABA `4410011432650335`. O app da nova central é `1650797566794445`. Não excluir nem migrar o número, a conta WhatsApp ou o WABA. Por favor, confirmem o procedimento e a conclusão da retirada da assinatura para validarmos a nova central antes de liberar seus envios.

O servidor interpreta os eventos assinados `messaging_handovers`, cuja assinatura na versão `v27.0` foi confirmada no painel, e guarda o estado conhecido de controle por contato. `control_taken` bloqueia novos menus, respostas e jobs pendentes daquela conversa; `control_passed` devolve o controle conhecido. Eventos mais antigos não sobrescrevem o estado recente, e conflitos no mesmo horário mantêm o bloqueio. Os recebimentos e o histórico continuam preservados quando outro provedor detém o controle. O erro Meta `131070` encerra o job como bloqueado por outro proprietário, sem repetição automática. A ausência de um evento de perda não comprova propriedade; a seleção e o teste na Meta continuam necessários. Nenhum handover real nem envio foi validado nesta etapa. [Controle da conversa](https://developers.facebook.com/documentation/business-messaging/whatsapp/conversation-routing/thread-control/).

## Anexos recebidos

O código preparado preserva ID da mídia, tipo, MIME, nome, legenda e hash quando fornecidos no webhook. A leitura dos bytes passa por um endpoint da própria central, com sessão válida e acesso ao atendimento e à mensagem exata; a credencial da Meta permanece no servidor. O download é limitado a **20 MB**, com tempo limite e destino da Meta validado antes do envio do Bearer. Imagens e áudios compatíveis podem aparecer no histórico; documentos e demais tipos são baixados como anexos.

Os bytes não são persistidos no Firestore nem em outro armazenamento. Arquivos recebidos têm disponibilidade temporária na Meta, de até sete dias; a URL de download obtida pela API dura cinco minutos e é consultada sob demanda. Um futuro backup do Firestore preservará apenas os metadados, sem arquivar os arquivos. Envios de anexos pelo painel, mídia enviada pelo celular e importação do histórico anterior não fazem parte dessa implementação. [Mídia na Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media).

O prazo de 24 horas do menu de pré-atendimento não elimina o contexto do contato. Se ele retornar depois desse prazo, o servidor preserva os textos e metadados de mídia pendentes, mesmo quando precisa oferecer um menu novo, e transfere esse contexto para o atendimento criado depois. O encaminhamento usa a configuração atual e a janela de resposta é calculada pela nova mensagem recebida; o histórico antigo não reabre sua janela vencida. No modo de observação, o recebimento cria ou atualiza o atendimento sem enviar o menu. A preservação do ID da mídia não amplia o prazo de disponibilidade dos bytes na Meta.

## Recuperação do banco de dados

O responsável decidiu manter o **Spark** e **deixar o backup diário pendente**, incluindo a alternativa de cópia local criptografada. Blaze, backups gerenciados, exportação local e automação de backup não foram ativados. O procedimento para uma decisão futura e os cuidados de restauração estão em [Recuperação da central](production-recovery.md).

## Validar antes de atender pacientes

Use primeiro contatos de teste autorizados. Confira o recebimento, a seleção de departamento, a distribuição única entre dois atendentes, a resposta pelo painel, o texto enviado pelo celular e o encerramento que libera a próxima conversa. Repita um webhook com o mesmo ID para confirmar que não duplica mensagens nem atendimentos. Confirme os recibos da Meta e a restrição de resposta fora da janela de 24 horas.

O responsável solicitou a validação de todo o painel e autorizou configurar uma senha para seu administrador. Uma senha temporária foi definida pela API administrativa do Firebase, preservando identidade e permissões. O login e a troca de senha foram validados na API publicada; ao concluir a validação, o primeiro acesso voltou a exigir troca de senha e as sessões de teste foram encerradas. A senha permanece fora do Git e deste registro. A inspeção visual autenticada completa das abas e formulários não foi concluída: a abertura automática da aba foi bloqueada pela política de protocolo de URL do navegador. Os testes abaixo não devem ser apresentados como essa validação visual.

Em 24/11/2026, o teste da API publicada também passou com duas contas de atendente temporárias, restritas a um departamento exclusivo de validação, e três atendimentos fictícios nesse departamento. As duas sessões receberam a mesma fila por SSE, a disponibilidade simultânea distribuiu dois atendimentos para responsáveis distintos, e o encerramento liberou e atribuiu uma única vez o atendimento seguinte. Ambas as sessões receberam a atualização posterior do estado da fila. O envio em observação retornou 409, a leitura do atendimento de outro responsável retornou 404 e a administração de departamentos por atendente retornou 403. O bloqueio anterior à primeira troca de senha retornou 403. As contas, departamento, atendimentos e registros auxiliares de validação foram removidos; os responsáveis e estados dos atendimentos reais foram preservados. A conferência final confirmou somente o administrador ativo, modo `observe` e nenhum job de saída.

A suíte local completa com emuladores opcionais passou **59/59**, sem testes ignorados, antes da correção adicional de retenção do pré-atendimento. Ela inclui Authentication e Firestore emulados, duas instâncias HTTP, sessões simultâneas, disputa pela mesma conversa, leitura protegida de anexos, bloqueio de envio em observação e com perda conhecida de controle, proteção de destino/limite/tempo de download e cancelamento por geração. Após essa correção, os testes focados de store e operações passaram **26/26**, incluindo duas regressões de retorno após 25 horas: escolha de menu antigo e emissão de menu novo com preservação da mídia pendente. A suíte completa não foi repetida depois dessa correção.

A validação local usa payloads e destinatários fictícios; ela não comprova o fluxo real completo. O token restrito de produção, as credenciais implantadas, a assinatura do WABA real e o recebimento em fila foram confirmados. O serviço continua em observação, com zero jobs de saída na conferência. A tela de encaminhamento não oferece a central como respondente; a coordenação para a Wellon retirar sua própria assinatura, a conferência de assinante único, o cadastro de atendentes e o teste autorizado com resposta e encerramento continuam pendentes. O atendimento pela central só pode ser declarado ativo depois desse corte operacional e do teste de ponta a ponta.
