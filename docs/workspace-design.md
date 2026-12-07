# Layout e navegação responsiva

Revisão de 07/12/2026.

O refinamento preserva a logo, as imagens e a paleta azul com taupe. `src/workspace-design.css` reúne os novos ajustes de estrutura, espaçamento, escala de texto e comportamento responsivo.

## Desktop

- Menu lateral pode ser recolhido para uma faixa de ícones, com nomes acessíveis e dicas de contexto. A preferência visual é salva localmente.
- Cabeçalho, títulos e ações usam uma hierarquia consistente. Os painéis têm bordas suaves, raios e espaçamentos padronizados.
- A visão geral adapta seus painéis à largura real do conteúdo, inclusive quando o menu muda de tamanho.
- A Caixa de entrada usa a altura disponível da área de trabalho, com lista limitada em largura e mais espaço para o histórico.
- Em telas baixas, o título da página e o rodapé deixam espaço para a conversa. No celular na horizontal, a conversa aberta também pode usar a área completa.

## Diretórios e acompanhamento

- Equipe apresenta resumos separados de acessos ativos, pessoas disponíveis e pessoas em pausa. Cada linha mostra os departamentos em etiquetas e a ocupação atual em relação à capacidade configurada, calculada a partir dos atendimentos em curso.
- Departamentos usam cards com descrição, status e contagens reais de equipe, atendimentos e fila. O atalho “Ver fila” abre a Caixa de entrada já filtrada pelo setor e pela fila.
- Leads têm atalhos por etapa com contagem que respeita a busca e o departamento. Os atalhos e o seletor de etapa permanecem sincronizados; alterações ainda não salvas nos leads sobrevivem à troca de filtros.
- Os acessos rápidos da visão geral têm uma organização mais clara. A área sem conversa selecionada explica como começar, sem preencher a central com conteúdo fictício.
- Os novos componentes se adaptam à largura disponível, mantêm navegação por teclado e usam as mesmas cores semânticas nos temas claro e escuro.

## Celular e tablet

- Abaixo de 960 pixels, o menu fica em uma gaveta. O fundo fica inerte enquanto ela está aberta; Tab permanece no menu e Escape fecha a gaveta com retorno do foco.
- Em telas de até 760 pixels, uma barra inferior reúne Início, Conversas, Leads e Menu. Para atendentes, Conta substitui Leads, respeitando as permissões existentes.
- Ao abrir uma conversa no celular, a interface prioriza o cabeçalho do contato, o histórico e o campo de mensagem. Os atalhos inferiores e o cabeçalho global saem dessa área.
- Voltar à lista no celular devolve o foco ao título das conversas, sem abrir o teclado de busca automaticamente.
- A altura acompanha `visualViewport` quando disponível para adaptar a área ao teclado. Rascunho e foco não são recriados durante esse ajuste. Zoom por pinça não força esse redimensionamento.
- Botões e ações recorrentes usam áreas de toque de pelo menos 44 pixels. As tabelas administrativas usam os cartões responsivos existentes, com melhor separação e leitura.
- Busca permanece visível. Filtros secundários podem ser abertos por um botão com contagem de filtros ativos, sem recriar o campo de busca.

## Formulários e acessibilidade

Cadastros por etapas têm cabeçalho e ações separados da área rolável de campos. No celular, as janelas assumem formato de painel inferior. Campos usam texto de 16 pixels para evitar zoom automático em dispositivos compatíveis, e as áreas seguras da tela recebem espaço próprio.

Os ajustes preservam temas claro e escuro, foco visível, preferência por movimento reduzido, proteção de alterações não salvas e regras de acesso por perfil.

## Verificação

O CSS foi analisado por Lightning CSS sem avisos. A interação foi exercitada em DOM simulado com alterações de consultas de mídia e altura visual: gaveta, isolamento do fundo, foco, Escape, menu recolhível, filtros, redimensionamento com teclado e permissões da barra inferior.

A revisão dos diretórios também validou em DOM simulado as contagens de ocupação, o atalho de departamento, a sincronização das etapas dos leads e a preservação de rascunhos durante a filtragem. A suíte Node passou em 142 testes, com um cenário de emuladores Firebase não executado nesta mudança de frontend.

Essas verificações não confirmam pixels, ausência de recortes ou aparência em dispositivos reais. O controle do navegador desta conversa continua indisponível, portanto a conferência visual permanece pendente.
