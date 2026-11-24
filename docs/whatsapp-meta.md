# Conexão do WhatsApp do hospital

Registro de configuração atualizado em 24/11/2026 com os dados informados pelo hospital e o App ID confirmado no painel da Meta. O vínculo do número e os demais dados de cadastro ainda aguardam confirmação.

| Dado | Valor |
| --- | --- |
| Número em uso no WhatsApp Business | +55 64 99974-8080 |
| Número no formato internacional | `5564999748080` |
| Portfólio empresarial / Business ID | `511676134020206` |
| WABA ID informado | `4410011432650335` |
| App ID | `1650797566794445` |
| Phone Number ID | Pendente de obtenção pelo cadastro oficial |

O aplicativo **Hospital de Olhos Rio Verde** foi criado após a verificação da sessão na Meta. O cadastro pode ser consultado no [painel do aplicativo](https://developers.facebook.com/apps/1650797566794445/dashboard/?business_id=511676134020206).

O app ainda não está publicado. A tela de configuração da produção exige aceitar os [Termos da Plataforma do WhatsApp Business](https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform) e os [Termos da Cloud API](https://www.facebook.com/legal/Meta-Hosting-Terms-Cloud-API) antes de habilitar o ambiente com número de teste. Esse cadastro de teste não conecta o telefone real do hospital.

O número de telefone não substitui o Phone Number ID. O ID retornado pelo fluxo de cadastro deve ser conferido antes de preencher a configuração do servidor. Senhas, tokens, App Secret e códigos de confirmação devem permanecer fora do repositório e do chat.

## Manter o aplicativo no celular

O caminho previsto é a coexistência: WhatsApp Business no celular e Cloud API no mesmo número. A [documentação oficial da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/) exige que a integração de Embedded Signup seja oferecida por um **Tech Provider ou Solution Partner**. A criação de um app comum, isoladamente, não comprova acesso a esse fluxo nem a elegibilidade do número.

Antes de conectar o número em uso:

1. A criação do aplicativo foi concluída após a verificação da sessão. A configuração do caso de uso WhatsApp e o vínculo do número seguem pendentes. Na sessão consultada, o portfólio “Hospital de Olhos Rio Verde” aparece como não verificado.
2. Definir o Tech Provider/Solution Partner que oferecerá o Embedded Signup e concluir seus requisitos. Usar uma versão atualmente suportada do cadastro, conforme a documentação da Meta.
3. Disponibilizar o servidor em uma URL HTTPS que a Meta consiga alcançar. A prévia estática do Sites não executa o webhook; o endereço local também não recebe chamadas da Meta.
4. Entrar no cadastro oficial com a opção de conectar a conta existente do WhatsApp Business. A pessoa com o celular confirma a conexão pelo método apresentado pela Meta. Não excluir a conta atual para tentar liberar o número.
5. Conferir o WABA retornado e obter o Phone Number ID e as credenciais do app. No fluxo de coexistência, a Meta orienta pular o registro convencional do número, pois ele já está registrado.

## Servidor

As seis variáveis `META_*` em [.env.example](../.env.example) devem ser preenchidas juntas, no ambiente privado do servidor. Não preencher parcialmente o `.env` em uso: o servidor rejeita uma configuração incompleta. `Business ID`, `App ID` e o telefone são referências de cadastro; não substituem `META_WABA_ID`, `META_PHONE_NUMBER_ID` ou `META_APP_SECRET`.

Configure `https://<origem-do-servidor>/webhooks/whatsapp` como callback, com o mesmo token de verificação. O servidor valida a assinatura do corpo bruto, o WABA e o Phone Number ID antes de processar mensagens.

Para a operação implementada, assine `messages` e `smb_message_echoes`. A integração distingue mensagens recebidas de pacientes das mensagens de texto enviadas pelo aplicativo do celular. Ecos de texto entram no histórico do atendimento correspondente ao horário do envio, sem enviar o menu, mudar a atribuição, criar leads ou renovar a janela de 24 horas. Se não houver atendimento correspondente, o texto permanece pendente e não cria nem entra automaticamente no próximo atendimento do contato.

Importação do histórico anterior, sincronização de contatos, mídia enviada pelo celular e edição/exclusão de mensagens ainda não estão implementadas. Não iniciar a sincronização de histórico como se ela já fosse suportada. A Meta exige suporte adicional aos eventos `history`, `smb_app_state_sync` e `account_update` para o fluxo completo descrito em sua documentação.

## Validar antes de atender pacientes

Use primeiro contatos de teste autorizados. Confira o recebimento, a seleção de departamento, a distribuição única entre dois atendentes, a resposta pelo painel, o texto enviado pelo celular e o encerramento que libera a próxima conversa. Repita um webhook com o mesmo ID para confirmar que não duplica mensagens nem atendimentos. Confirme os recibos da Meta e a restrição de resposta fora da janela de 24 horas.

A validação local usa payloads e destinatários fictícios; ela não comprova que o número real foi conectado. A integração só pode ser declarada ativa depois da confirmação no cadastro da Meta e de um teste autorizado de ponta a ponta.
