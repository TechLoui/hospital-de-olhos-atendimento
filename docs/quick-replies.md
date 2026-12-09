# Mensagens rápidas

O administrador acessa **Jornada do contato → Mensagens rápidas** para criar, editar, ativar ou pausar textos. O cadastro possui duas etapas: texto e atalho; departamentos e disponibilidade. É possível manter até 100 mensagens, com título de até 80 caracteres e corpo de até 2.000 caracteres. Os atalhos são únicos e usam até 32 letras sem acentos, números, hífen ou sublinhado, começando por uma letra.

Sem departamento selecionado, a mensagem é geral. Com um ou mais departamentos selecionados, o texto fica restrito a esses setores. Atendentes e supervisores recebem apenas textos ativos dos seus departamentos e os gerais. Na conversa, o seletor considera especificamente o departamento do atendimento aberto, inclusive para pessoas vinculadas a vários setores. A administração vê mensagens pausadas na área de gestão.

Durante uma conversa que permite resposta, o botão **Mensagens rápidas** abre busca por título, atalho ou texto. Também é possível digitar `/` ou um prefixo como `/boas`. Selecionar uma opção insere o conteúdo na posição do cursor, preservando o restante do rascunho; um comando de atalho isolado é substituído pelo texto. A pessoa pode editar e enviar depois. A inserção não cria mensagens no histórico nem jobs de saída.

Todas as novas respostas humanas recebem automaticamente o cabeçalho **Nome do atendente - Departamento** em uma linha separada, com uma linha em branco antes do conteúdo. Isso também vale para textos inseridos pelas mensagens rápidas. O campo mantém apenas o conteúdo editável; uma prévia mostra a identificação que será adicionada. O servidor usa o usuário autenticado e o departamento da conversa, preserva esses nomes no histórico e prepara o texto do WhatsApp com os marcadores de negrito. Mensagens antigas e mensagens recebidas do aplicativo externo não recebem atribuição retroativa de atendente.

Enter na busca do seletor insere uma correspondência única ou posiciona o foco nas opções. Enter enquanto um comando está sendo escolhido não envia esse comando ao paciente. Escape fecha o seletor e retorna ao campo de mensagem. Se a inserção ultrapassar 2.000 caracteres, o texto original é preservado e a pessoa recebe uma orientação.

O cadastro é persistido no documento de configuração compartilhado do Firestore, em `quickReplies`, com incremento de revisão e auditoria na mesma transação. A projeção HTTP filtra os textos por perfil e departamento. O fluxo usa a atualização existente por SSE; não exige IA nem altera o canal do WhatsApp. A disputa por um mesmo atalho é verificada novamente na transação.

Não são cadastrados textos clínicos ou instruções ao paciente automaticamente. O hospital define os textos que deseja disponibilizar. A função também não autoriza respostas fora das condições existentes do canal.

Validação: testes de regras, persistência transacional, concorrência, projeção HTTP, permissões e interação em DOM simulado. A conferência visual em navegador e celular continua pendente enquanto o controle de navegador estiver indisponível.
