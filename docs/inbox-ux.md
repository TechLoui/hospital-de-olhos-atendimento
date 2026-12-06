# Continuidade da Caixa de entrada

Revisão de 06/12/2026.

- Ao alternar conversas, filtros ou abas, o texto não enviado de cada atendimento é restaurado separadamente.
- Os rascunhos ficam somente na memória da aba. Não são gravados no servidor, no armazenamento do navegador ou no Git. Recarregar ou fechar a página os descarta.
- Sair da conta, trocar de perfil, perder acesso ao atendimento ou encerrá-lo descarta o rascunho correspondente.
- Durante uma requisição de envio, voltar ao mesmo atendimento mantém o botão ocupado. Não é possível iniciar outro envio nessa conversa até a resposta da requisição.
- Se o atendente alterar o texto durante o envio, a confirmação da mensagem anterior preserva o texto novo. Falhas mantêm o rascunho e apresentam o erro mesmo se o atendente já tiver mudado de tela.
- Os filtros de departamento, período da visão geral e período dos relatórios conservam o foco após atualizações da tela.
- A busca de conversas aguarda a conclusão da composição do teclado antes de substituir os resultados.

Os cenários de separação de rascunhos, envio simultâneo, falha, perda de acesso e troca de perfil são cobertos em `tests/reply-drafts.test.mjs`. A revisão visual no navegador continua pendente: o controle local de navegador desta conversa está indisponível. Os testes locais não enviam mensagens reais.
