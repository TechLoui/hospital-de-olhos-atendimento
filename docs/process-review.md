# Revisão dos processos da central

06/12/2026.

## Cadastro e organização da equipe

O cadastro continua dividido em identificação, perfil/departamentos e disponibilidade/capacidade. A segunda etapa verifica se um atendente ou supervisor com acesso ativo pertence a pelo menos um departamento ativo. O próprio administrador recebe um aviso nessa etapa se tentar retirar seu acesso administrativo.

As mesmas regras são verificadas no servidor durante a gravação. A validação no formulário reduz retrabalho e não substitui a verificação transacional.

## Transferência

1. Escolher outro departamento ativo.
2. Conferir o destino e, se necessário, registrar até 1000 caracteres de contexto para a próxima equipe.
3. Confirmar a transferência.

O contexto é uma entrada interna no histórico da conversa e não cria envio no WhatsApp. A distribuição continua automática, respeitando departamento, presença e capacidade. Sem vaga no destino, o atendimento aguarda na fila. A vaga liberada na origem volta à distribuição.

## Encerramento e continuidade

1. Selecionar um motivo ativo.
2. Conferir se o motivo apenas encerra ou cria um lead, com o destino inicial explícito.
3. Registrar um resumo opcional e confirmar.

Se a classificação automática estiver habilitada sem revisão obrigatória, a conferência informa que ela pode ajustar o destino do lead. Após encerrar, a conversa oferece acesso ao atendimento ativo mais antigo atribuído à mesma pessoa; sem outro atendimento, oferece acesso à fila. Essa navegação limpa filtros incompatíveis com o próximo atendimento.

## Desativação de cadastros

- O sistema mantém pelo menos um motivo de encerramento ativo. Para substituí-lo, cadastre ou reative o novo motivo antes de desativar o anterior.
- A edição do departamento lista vínculos com atendimentos abertos, equipe sem outra área ativa, pré-atendimento, motivos e assuntos de automação.
- A desativação é bloqueada enquanto esses vínculos existirem. A equipe deve ser reassociada ou desativada; assuntos e destinos precisam ser retirados ou redirecionados.
- O servidor relê os vínculos na transação. Alterações concorrentes não podem deixar a central sem um motivo ativo nem ignorar um assunto ativo de automação.

## Validação

Os testes cobrem os novos fluxos, texto interno sem envio, limites de conteúdo, escape de nomes, avanço da fila, escopo por usuário, desativações concorrentes e as mesmas regras no HTTP e no armazenamento. A suíte com Firebase Authentication e Firestore emulados usa somente dados fictícios, dois atendentes autenticados e um provedor de mensagens local. Não envia mensagens reais.

A inspeção visual dos novos cards no navegador permanece pendente porque o controle de navegador desta conversa está indisponível.
