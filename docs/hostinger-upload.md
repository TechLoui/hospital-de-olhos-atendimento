# Publicar o painel na Hostinger

O painel e seus arquivos visuais ficam na Hostinger. O servidor continua no Railway, com Firebase, autenticação, fila, distribuição, WhatsApp e IA. O Railway continua consumindo recursos enquanto executa essas funções.

O endereço de entrada da equipe é [atendimentohospitaldeolhos.com.br](https://atendimentohospitaldeolhos.com.br/). No Railway, `PANEL_ORIGIN=https://atendimentohospitaldeolhos.com.br` direciona antigas visitas ao painel para esse domínio. `APP_ORIGIN` continua com a origem de API esperada pelo proxy PHP. As URLs de privacidade e exclusão cadastradas na Meta continuam disponíveis.

## Subir os arquivos

1. No site **atendimentohospitaldeolhos.com.br**, use a hospedagem **PHP/HTML**, com PHP 8.2 ou superior e extensão cURL habilitada. Este pacote não usa o instalador de aplicação Node.js.
2. Faça uma cópia dos arquivos que já estiverem na pasta `public_html` do domínio.
3. Envie e extraia `ENVIAR-PARA-PUBLIC_HTML.zip` dentro dessa pasta. O `index.html`, o `.htaccess` e o `_hospital_api.php` precisam ficar diretamente em `public_html`, junto de `src`, `brand` e `legal`. Não crie uma segunda pasta `public_html` dentro dela.
4. Confira se nenhum `index.php` ou página inicial antiga está prevalecendo sobre o novo `index.html`. Inclua o arquivo oculto `.htaccess`; ele faz a ligação das rotas com o servidor.
5. Abra **https://atendimentohospitaldeolhos.com.br/api/config**. Deve retornar `{"mode":"production"}`. Depois abra a página inicial e entre com um acesso existente.

Não é necessário copiar senhas, arquivos `.env`, chaves do Firebase ou tokens para a Hostinger. O arquivo PHP encaminha somente as requisições `/api/` para o endereço fixo do Railway por HTTPS. O cookie de acesso fica no domínio do painel, com as proteções Secure e HttpOnly. O webhook da Meta permanece no Railway.

Em **Automação e IA → Encaminhamento inicial**, use **Ensinar** para cadastrar frases fictícias por opção do pré-atendimento. O botão **Testar encaminhamento** consulta o servidor e mostra o destino e o método usados. O teste não cria conversas nem envia mensagens. Quando a triagem estiver ativa, a primeira mensagem com destino claro recebe a confirmação de encaminhamento. A equipe continua usando **Transferir** na Caixa de entrada.

O envio automático de reportes requer a versão atual do servidor no Railway, incluindo `POST /api/support/report`. Com o canal ativo e a janela de atendimento aberta para o número do suporte, a central coloca o reporte na fila de envio. Com a janela fechada ou o canal em observação, a administração pode abrir a mensagem no WhatsApp e confirmar o envio.

## Conferir depois da publicação

Abra duas sessões separadas, entre com atendentes diferentes e confira a atualização da fila, a atribuição única, a transferência e o encerramento. Valide também anexos, notificações, troca de senha e mensagens rápidas. A atualização em tempo real usa conexões que se renovam automaticamente; cache ou buffering do provedor nessas rotas precisa estar desativado.

Se `/api/config` falhar, confira o `.htaccess`, PHP e cURL antes de liberar o acesso. O painel deste pacote exige o servidor e não entra no modo de demonstração quando a ligação está ausente.

**Não pare o serviço no Railway nesta arquitetura.** A Hostinger hospeda a interface; o Railway continua necessário para operar a central. As configurações e bloqueios atuais do WhatsApp e da IA são preservados: publicar este pacote não ativa disparos ou automações.

## Referências do provedor

- [PHP e extensões na Hostinger](https://www.hostinger.com/support/which-php-extensions-and-configuration-options-are-supported-at-hostinger/)
- [Conectividade e cURL na Hostinger](https://www.hostinger.com/support/which-web-standards-and-connectivity-features-are-supported-at-hostinger/)

Este pacote foi preparado e validado localmente. O upload e a validação do domínio na hospedagem ainda precisam ser concluídos.
