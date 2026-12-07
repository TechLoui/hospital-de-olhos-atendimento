# Entrega, reconexão e notificações

Revisão de 07/12/2026.

## Entrega de mensagens

O worker grava uma revisão de entrega no resumo da conversa quando o estado de um envio muda. Se o envio corresponde à última mensagem, atualiza também seu estado e horário de confirmação; confirmações de mensagens anteriores preservam a última mensagem da lista.

A conversa aberta usa essa revisão para atualizar o histórico, inclusive quando o recibo é de uma mensagem antiga. Mudanças em outras conversas não provocam novas leituras do histórico selecionado. Recibos repetidos mantêm o tratamento idempotente existente.

Falhas, envios sem confirmação, cancelamentos e bloqueios de controle recebem orientações no histórico. Um envio sem confirmação não é apresentado como falha definitiva nem ganha reenvio automático. As regras de repetição do worker permanecem as mesmas.

O resumo não cria documentos de conversa para jobs sem conversa existente. A atualização transacional lê os documentos antes de gravar e preserva as mensagens e contagens existentes.

## Reconexão

Durante a conexão inicial ou a reconexão, o painel informa que os dados podem estar desatualizados. **Atualizar agora** confere a sessão, atualiza o estado e reabre a conexão de eventos. O retorno HTTP sozinho não muda o indicador para Ao vivo: é necessário que o fluxo em tempo real abra.

O rascunho e o foco do campo de mensagem são preservados nas atualizações. Os formulários com alterações mantêm a proteção de edição já implementada.

## Notificações

- Leads encaminhados novamente usam o horário do encaminhamento. Isso também vale para leads Em acompanhamento.
- As notificações respeitam o departamento e o perfil do usuário. Leads concluídos não continuam aparecendo como pendências de encaminhamento.
- Ao abrir uma notificação de lead, o painel remove filtros incompatíveis, localiza o lead e destaca sua linha.
- Falhas ou envios sem confirmação na última mensagem de uma conversa ativa usam o horário do evento de entrega. Não substituem uma fila completa de todos os erros históricos.

## Verificação

Testes cobrem recibos antigos e repetidos, status da última mensagem, preservação do resumo, permissões e horário das notificações. A interação foi validada em DOM simulado com HTTP e eventos fictícios: atualização do histórico aberto, preservação do rascunho, reconexão e localização do lead.

DOM simulado não verifica aparência ou comportamento real do navegador. A revisão visual permanece pendente nesta conversa. Não foram enviados dados ou mensagens reais nos testes.
