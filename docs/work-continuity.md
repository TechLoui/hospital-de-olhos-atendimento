# Continuidade de edição e encaminhamento de leads

Revisão de 07/12/2026.

## Formulários

- Abrir ou fechar o menu e atualizar a mesma tela preserva os formulários alterados, seus campos e a etapa atual.
- Ao trocar de tela ou fechar um cadastro com alterações, o painel oferece **Continuar editando** ou **Descartar alterações**. Escape e clique fora da janela seguem a mesma proteção.
- Continuar editando devolve o foco ao campo usado por último. Voltar um campo ao valor original deixa de contar como alteração.
- Durante o salvamento, o formulário fica ocupado e a navegação que o descartaria é bloqueada. Após sucesso, o aviso é removido; em caso de erro, os dados continuam no formulário.
- O navegador recebe um pedido de confirmação ao recarregar ou fechar a página com alterações ou rascunhos. A apresentação depende do suporte do navegador.
- Tudo permanece apenas na memória da aba. Não foi acrescentada persistência de senhas, fotos selecionadas ou textos de atendimento no armazenamento do navegador. Sair da conta e mudanças de acesso descartam o contexto anterior.

## Encaminhamento manual de leads

Na aba Leads, usar **Encaminhar** em um lead Novo ou Em acompanhamento. Escolher outro departamento ativo, conferir o destino e registrar até 500 caracteres de contexto interno, se necessário.

O encaminhamento mantém a etapa do lead, registra quem o realizou e não transfere a conversa nem cria envio no WhatsApp. Administradores podem escolher qualquer departamento ativo; supervisores podem escolher apenas departamentos que já estão sob sua supervisão. Atendentes não recebem esse acesso.

A confirmação compara o departamento esperado com o departamento atual na transação. Duas tentativas concorrentes com o mesmo destino original não podem sobrescrever uma à outra: uma vence e a outra recebe conflito. Leads convertidos ou perdidos não podem ser encaminhados por esse fluxo.

Um departamento com leads Novos ou Em acompanhamento não pode ser desativado. Primeiro encaminhar os leads ou concluir seus acompanhamentos. A verificação usa consulta por departamento, sem exigir um novo índice composto.

## Verificação

Os testes incluem rastreamento de alterações, permissões, conteúdo e transações concorrentes. A interação dos formulários foi exercitada em DOM simulado com jsdom, incluindo navegação, Escape, recuperação de foco, preservação no menu, bloqueio durante salvamento e as duas etapas do encaminhamento de lead.

DOM simulado não confere aparência, tamanho dos elementos ou comportamento real do navegador. A inspeção visual continua pendente pela indisponibilidade do controle de navegador desta conversa. Os testes não enviam mensagens reais.
