# Acesso da equipe

O login usa o efeito GlassFold já adotado no projeto Megabox, adaptado para módulos do hospital em `src/auth-background.js`. A atribuição original ao GradFlow foi mantida. As cores são azul, grafite e areia, preservando o desenho e o nome da marca em `public/brand/logo-login.svg`, derivados do vetor existente.

O card central substitui o painel lateral com fotografia. Login, recuperação, primeira troca de senha e indisponibilidade usam a mesma composição. Mostrar/ocultar senha não altera o valor, o autocomplete ou o envio do formulário. O tema da equipe continua salvo pela preferência existente.

O fundo preserva os mesmos canvases na transição entre login e recuperação, pausa em segundo plano e fora da tela e libera os recursos quando o painel autenticado abre. A preferência por movimento reduzido produz um quadro estático. Se WebGL falhar, permanece o fundo em CSS. O orçamento é de até 900 mil pixels no desktop e 100 mil no mobile, sem leitura de layout em cada quadro.

Validação: shader e ciclo de vida automatizados; integração DOM entre login, recuperação e primeiro acesso; revisão visual no navegador em 1440 × 900, 390 × 844 e largura de 320 px. As interações de erro e recuperação foram verificadas com contas e respostas fictícias em um servidor local, sem acessar Firebase ou enviar e-mails. O login real continua no servidor existente, sem mudança de permissões ou credenciais.

Para entregar o painel à Hostinger, gere uma nova pasta com `npm run package:hostinger` e compacte somente o conteúdo de `public_html`, incluindo `.htaccess`. O guia de upload está em `docs/hostinger-upload.md`. Não republicar a prévia do Sites: ela foi retirada por solicitação do usuário.
