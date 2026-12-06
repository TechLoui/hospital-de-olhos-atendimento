# Automação e conexão do WhatsApp

Revisão publicada em 06/12/2026 no Railway e na prévia do Sites. A suíte local passou com 111 testes, incluindo os emuladores Firebase. O login de produção foi validado após a ativação do Blaze. A revisão visual final no celular permanece pendente por indisponibilidade do acesso ao navegador.

## O administrador configura

Em **Automação e IA**, cadastre assuntos, palavras-chave e departamentos de destino. As regras locais identificam correspondências claras sem serviço externo; resultados ambíguos permanecem para revisão.

Em **Leads**, administradores e supervisores revisam os assuntos dentro de seu acesso. A administração registra separadamente a autorização ou recusa para campanhas e sua origem. Um assunto identificado não representa consentimento.

Campanhas começam como **rascunho** ou **preparadas para revisão**, com assuntos, departamentos, modelo da Meta e idioma. Salvar não envia mensagens. A implementação de reserva de envios depende de `WHATSAPP_CAMPAIGNS_ENABLED=true`, `META_CAMPAIGNS_ROUTING_CONFIRMED=true` e canal em modo `active`; esses envios não foram ativados em produção nesta etapa.

Na primeira versão, apenas modelos de texto estático aprovados na Meta são aceitos, sem variáveis, mídia ou botões, com até 100 destinatários por confirmação. A prévia consulta o texto real do modelo e exibe destinatários mascarados; exige classificação confirmada e autorização explícita. O administrador confere a quantidade e digita o nome da campanha antes de reservar os envios. A reserva não comprova entrega: os recibos da Meta distinguem aceitação, entrega, leitura e falhas. Uma campanha reservada fica sem edição.

## Integração opcional com a DeepSeek

A chave foi instalada nas variáveis privadas do Railway com `DEEPSEEK_MODEL=deepseek-flash` e `AUTOMATION_EXTERNAL_AI_ALLOWED=true`. Um teste real com uma frase fictícia classificou agendamento e gerou um rascunho; nenhum cadastro ou texto de paciente foi usado. Nenhuma chave aparece no painel ou Git.

No painel, selecionar **DeepSeek**, permitir o processamento externo em `externalAiEnabled` e ativar a classificação. A chave sozinha não habilita o envio de textos.

A integração usa texto e assuntos, sem acrescentar o cadastro ou histórico completo; o próprio texto pode conter dados pessoais. Sugestões de mensagens são rascunhos para revisão e aprovação na Meta. O processamento de mensagens de pacientes não foi habilitado nesta etapa e nenhum conteúdo de paciente foi enviado à DeepSeek nesta implementação.

## Conexão oficial do WhatsApp Business

Quando habilitado, o fluxo usa dois cliques: **Conectar WhatsApp Business** prepara o SDK oficial e uma tentativa vinculada à sessão; **Continuar na Meta** abre a confirmação diretamente no segundo clique, preservando a autorização normal de pop-up do navegador. A preparação expira em cinco minutos. QR ou código são apresentados pela Meta; não há QR fictício ou pareamento de WhatsApp Web.

Além das credenciais existentes do canal, a preparação exige:

| Variável privada do serviço | Finalidade |
| --- | --- |
| `META_APP_ID` | Identificar o app autorizado. |
| `META_EMBEDDED_SIGNUP_ENABLED=true` | Habilitar a abertura do cadastro. |
| `META_EMBEDDED_SIGNUP_APPROVED=true` | Registrar elegibilidade e domínios conferidos; não concede aprovação. |
| `META_EMBEDDED_SIGNUP_CONFIG_ID` | Usar uma configuração aprovada de Facebook Login for Business com Embedded Signup v4. |
| `META_CONNECTION_ENCRYPTION_KEY` | Proteger a credencial de conexão no servidor, com chave de 32 bytes em base64. |

A coexistência exige **Tech Provider ou Solution Partner** elegível, permissões e configuração aprovada. O último estado consultado foi `is_on_biz_app=false`; exibir um QR não converte esse estado. O botão fica indisponível se faltar configuração. [Coexistência oficial](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users), [Embedded Signup v4](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-4).

O fluxo inicial exige `META_CHANNEL_MODE=observe`, valida app, permissões, número, coexistência e sessão administrativa antes de guardar o token com AES-256-GCM, acessível somente pelo servidor. Mantém **observação**, sem envios; não exclui ou migra o número nem retira a integração anterior.

## Antes de ativar

O responsável ativou o Blaze em 06/12/2026. Após a propagação, o banco voltou a responder, `/healthz` retornou HTTP 200 e o login administrativo foi validado na central publicada. O backup diário foi agendado com retenção de 7 dias; a primeira cópia e o teste de restauração ainda não foram validados. Consulte [Recuperação da central](production-recovery.md).

O processo usa `/livez` para a verificação de inicialização no Railway. A prontidão do banco continua em `/healthz`, com HTTP 503 quando indisponível. Assim, o frontend e as páginas públicas podem ser atualizados sem apresentar a operação do banco como recuperada. O monitoramento operacional deve consultar `/healthz`.

Antes de ativar: concluir a conexão oficial na Meta, coordenar o controle do número, trocar a senha inicial do administrador, cadastrar a equipe e os assuntos, revisar a autorização de processamento pela DeepSeek e concluir a revisão visual. O atendimento ativo depende também de um teste completo no número real. O canal e as campanhas permanecem desativados para envios nesta etapa.
