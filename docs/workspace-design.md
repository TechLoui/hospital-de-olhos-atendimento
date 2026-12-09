# Layout e navegação responsiva

Revisão de 07/12/2026.

O refinamento preserva a logo, as imagens e a paleta azul com taupe. `src/workspace-design.css` reúne os ajustes de estrutura e `src/mobile-chat.css` define a experiência de chat no celular.

## Ícones gerados

O atlas transparente `public/brand/icons-3d-v2.png`, já existente, contém nove ilustrações 3D: mensagem, headset, relógio, confirmação, equipe, departamento, fluxo, gráfico e proteção. Agora é aplicado às 13 entradas principais do menu, aos atalhos inferiores, aos acessos rápidos e aos cards de equipe, departamentos e permissões. Seções relacionadas compartilham o mesmo símbolo semântico.

Os controles pequenos de fechar, voltar, enviar e abrir menu preservam os glifos funcionais. Rótulos e nomes acessíveis permanecem independentes das imagens; caso o atlas não carregue, o glifo de reserva continua visível. Esta revisão aplicou a família existente e não gerou novas imagens nem modificou a logo.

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

## Perfis e organização da navegação

São três perfis no mesmo aplicativo, com acesso conferido pelas permissões existentes:

| Perfil | Abas | Abrangência |
| --- | --- | --- |
| Administrador | 14 | Visão geral, Caixa de entrada, Leads, Relatórios, Equipe, Permissões, Departamentos, Pré-atendimento, Encerramentos, Mensagens rápidas, Automação, WhatsApp, Preferências e Auditoria. |
| Supervisor | 4 | Visão geral, Caixa de entrada, Leads e Relatórios, limitados aos departamentos atribuídos. |
| Atendente | 2 | Visão geral e Caixa de entrada; conversas próprias e fila dos seus departamentos. |

Minha conta e notificações são janelas auxiliares, não abas adicionais. O refinamento não amplia permissões.

Mensagens rápidas é uma área administrativa de cadastro. Supervisores e atendentes usam os textos diretamente na conversa, sem acesso à gestão; consulte `docs/quick-replies.md`.

O menu lateral do administrador separa Atendimento, Equipe, Jornada do contato e Sistema. Grupos sem itens autorizados ficam ausentes nos outros perfis. O cabeçalho indica o grupo e a aba atual; no desktop também mostra o nome e o perfil da conta.

Abas extensas, como Automação, Relatórios, WhatsApp, Pré-atendimento e Preferências, têm uma faixa horizontal de atalhos para suas seções. A navegação rola até o painel e posiciona o foco no título, preservando os formulários.

## Celular e tablet

- Abaixo de 960 pixels, o menu fica em uma gaveta. O fundo fica inerte enquanto ela está aberta; Tab permanece no menu e Escape fecha a gaveta com retorno do foco.
- Em telas de até 760 pixels, uma barra inferior reúne Início, Conversas, Leads e Menu. Para atendentes, Conta substitui Leads, respeitando as permissões existentes.
- Ao abrir uma conversa no celular, a interface prioriza o cabeçalho do contato, o histórico e o campo de mensagem. Os atalhos inferiores e o cabeçalho global saem dessa área.
- Voltar à lista no celular devolve o foco ao título das conversas, sem abrir o teclado de busca automaticamente.
- A altura acompanha `visualViewport` quando disponível para adaptar a área ao teclado. Rascunho e foco não são recriados durante esse ajuste. Zoom por pinça não força esse redimensionamento.
- Botões e ações recorrentes usam áreas de toque de pelo menos 44 pixels. As tabelas administrativas usam os cartões responsivos existentes, com melhor separação e leitura.
- Busca permanece visível. Filtros secundários podem ser abertos por um botão com contagem de filtros ativos, sem recriar o campo de busca.
- Abrir a gaveta não recria a página nem os formulários. Ao fechá-la, o foco retorna ao acionador usado no cabeçalho ou na barra inferior.
- A barra inferior indica quando a aba atual está no menu completo. Em celular na horizontal, com ponteiro de toque e tela baixa de até 960 pixels, os atalhos inferiores usam uma faixa compacta. A conversa aberta continua priorizando histórico e composição.
- O seletor de tema está disponível na gaveta; o cabeçalho estreito prioriza a aba atual, notificações e conta. O estado da conexão permanece acessível ao leitor de tela.

## Conversas no celular

A Caixa de entrada usa uma estrutura própria de aplicativo de mensagens: lista sem card externo, cabeçalho com menu, notificações e conta, busca em largura útil e filtros de situação em botões horizontais. O seletor de departamento fica sob demanda; escolher um setor fecha esse painel e devolve o foco ao acionador.

Abrir um contato apresenta a conversa em tela inteira, com nome, telefone, mensagens e composição. Dados do atendimento, transferência e encerramento ficam em um menu de ações. A opção Assumir permanece disponível na base da conversa quando as regras de presença, departamento e capacidade permitem.

O campo de mensagem aceita várias linhas e cresce até um limite proporcional à altura disponível. Enter insere uma linha no celular; no desktop, Enter envia e Shift+Enter insere uma linha. O estado visual acompanha a altura e o deslocamento de `visualViewport`, sem recriar o rascunho durante esse ajuste.

Abrir uma conversa pela lista mobile cria uma entrada no histórico do navegador. Voltar pelo aplicativo ou navegador restaura a lista e sua posição; avançar ou reabrir o contato mantém o rascunho ainda não enviado. Falhas de envio, bloqueio do canal, conversas de outro responsável e encerramentos mantêm os avisos e as restrições existentes.

As demais abas mobile recebem títulos e ilustrações mais compactos e ações primárias em uma linha inteira. Os ícones 3D existentes continuam na navegação; os controles do chat mantêm símbolos funcionais com rótulos acessíveis.

## Formulários e acessibilidade

Cadastros por etapas têm cabeçalho e ações separados da área rolável de campos. No celular, as janelas assumem formato de painel inferior. Campos usam texto de 16 pixels para evitar zoom automático em dispositivos compatíveis, e as áreas seguras da tela recebem espaço próprio.

Os ajustes preservam temas claro e escuro, foco visível, preferência por movimento reduzido, proteção de alterações não salvas e regras de acesso por perfil.

## Verificação

O CSS foi analisado por Lightning CSS sem avisos. A interação foi exercitada em DOM simulado com alterações de consultas de mídia e altura visual: gaveta, isolamento do fundo, foco, Escape, menu recolhível, filtros, redimensionamento com teclado e permissões da barra inferior.

A revisão dos diretórios também validou em DOM simulado as contagens de ocupação, o atalho de departamento, a sincronização das etapas dos leads e a preservação de rascunhos durante a filtragem. A suíte Node passou em 142 testes, com um cenário de emuladores Firebase não executado nesta mudança de frontend.

A revisão dos perfis percorreu as 13 rotas administrativas, conferiu as quatro rotas de supervisão e as duas de atendimento, rejeitou uma rota restrita e exercitou atalhos internos, preservação dos campos ao abrir o menu, foco de retorno e o modo horizontal. São contas locais fictícias; não foram criadas contas reais nem enviadas mensagens.

A revisão do chat adicionou 16 cenários em DOM simulado: filtros, cabeçalho próprio, histórico do navegador, retorno à rolagem, rascunho multilinha, redimensionamento do teclado, ações do contato e restrição dos detalhes por visibilidade da conversa. Também foram repetidos os cenários de atualização de recibos e preservação dos formulários. Esses testes não substituem inspeção visual em navegador ou aparelhos reais.

Essas verificações não confirmam pixels, ausência de recortes ou aparência em dispositivos reais. O controle do navegador desta conversa continua indisponível, portanto a conferência visual permanece pendente.
