# Central de Atendimento · Hospital de Olhos de Rio Verde

Protótipo interativo do painel administrativo e da caixa de entrada. A demonstração usa contatos e números fictícios. Os dados são guardados no navegador e o perfil selecionado fica na aba. A demonstração não tem autenticação real, banco de dados compartilhado nem envio de mensagens.

## Rodar e testar

Requer Node.js 22 ou mais recente. Não é necessário instalar dependências.

```sh
node scripts/serve.mjs
node --test
node scripts/build.mjs
```

A prévia local fica em `http://127.0.0.1:4173/`. A compilação estática fica em `dist/`. A marca está em `public/brand/` e o favicon em `public/favicon.svg`.

## Experimentar o fluxo

1. Em **Visão geral**, selecione **Simular atendimento** e escolha uma opção de pré-atendimento.
2. Confira o departamento e responda na **Caixa de entrada**. Use um telefone de teste diferente a cada simulação que deva criar uma nova conversa.
3. Encerre com **Interesse em consulta** e confira o novo registro em **Leads**.
4. Use o menu do perfil para experimentar a visão de supervisão ou de atendimento e mudar a disponibilidade. O pré-atendimento, os motivos de encerramento e as regras da fila ficam no menu administrativo.

O modo padrão prioriza a ordem de entrada na fila. Para cada conversa, seleciona uma pessoa disponível do departamento, priorizando quem está sem atendimentos e, a seguir, quem tem a menor carga e ainda tem capacidade. Se não houver capacidade, a conversa espera; a fila é reavaliada em encerramentos, transferências e mudanças na equipe. Perfis de supervisão e atendimento respeitam o escopo dos departamentos definidos.

## Próxima etapa de implementação

- Login individual com sessão de servidor e permissões verificadas em cada operação; presença e atualizações de conversa entre navegadores e dispositivos.
- Banco compartilhado e atribuição transacional para que dois atendentes não recebam a mesma conversa. Persistir eventos, mensagens, classificações e histórico de transferência. Definir com o hospital o acesso e o ciclo de vida de dados de pacientes.
- Integrar um único número pela WhatsApp Cloud API. Usar o [cadastro oficial da Meta](https://www.postman.com/meta/whatsapp-business-platform/documentation/du6gzjv/embedded-signup) e webhooks autenticados com deduplicação. Se o hospital já usa o WhatsApp Business App, verificar [elegibilidade para coexistência](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/) no cadastro. A confirmação é apresentada pela Meta conforme o fluxo disponível para a conta.
- Definir expediente e calendário, aplicar a mensagem fora do horário, implementar o caminho para atendimento humano e gerenciar modelos aprovados para mensagens fora da janela de atendimento, conforme a [política do WhatsApp Business](https://whatsappbusiness.com/policy/).
