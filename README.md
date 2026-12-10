# Central de Atendimento · Hospital de Olhos de Rio Verde

Painel para administração, supervisão e atendimento. A versão com servidor usa Firebase Authentication, Firestore e atualização em tempo real. A prévia estática usa dados fictícios no navegador.

Assuntos, classificação com DeepSeek, revisão de leads, campanhas e requisitos de conexão oficial pelo WhatsApp Business estão descritos em [Automação e conexão do WhatsApp](docs/automation-setup.md).

## Teste local com Firebase

Use Node.js 22 ou 24 e Java 21 para o emulador do Firestore. Instale as dependências e copie `.env.example` para `.env`. O exemplo aponta para os dois emuladores locais.

```sh
npm ci
npx firebase-tools emulators:start --only auth,firestore --project demo-hospital-de-olhos
```

Em outro terminal, defina `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL` e `BOOTSTRAP_ADMIN_PASSWORD` no ambiente ou no seu `.env` ignorado pelo Git. Use uma senha com ao menos 12 caracteres. Inicialize o primeiro administrador, retire as variáveis de bootstrap depois e suba a central.

```sh
npm run bootstrap
npm run build
npm start
```

Abra [a central local](http://127.0.0.1:4174/). Em **Equipe e usuários**, crie dois atendentes com o mesmo departamento. Abra sessões em perfis de navegador separados e conclua a troca da senha inicial para que ambos possam receber conversas. O agente altera a própria disponibilidade e foto no menu de conta. A administração edita os nomes no cadastro da equipe.

A atribuição considera departamento, presença e capacidade. A fila avança ao encerrar ou transferir uma conversa, ou quando um atendente volta a ficar disponível. A transação no Firestore decide a atribuição. O servidor transmite somente os dados autorizados para cada sessão.

Na versão com servidor, a preferência **Disponível** só permite novas atribuições enquanto houver uma sessão autenticada confirmando presença pelo navegador. Sem confirmação por 120 segundos, o atendente deixa de receber novos casos; os atendimentos em andamento mantêm seu responsável. Outra sessão válida do mesmo usuário continua habilitando a distribuição. Ao retornar, a sessão pode receber os itens que aguardam na fila. Renovações rotineiras de presença não alteram a revisão do estado. Após esta atualização do formato das sessões, usuários com cookies anteriores precisam entrar novamente.

### Validação automatizada

```sh
npm test
```

Para executar também o teste de integração, mantenha os emuladores acima rodando. No PowerShell:

```powershell
$env:RUN_FIREBASE_EMULATOR_TESTS = '1'
$env:FIREBASE_PROJECT_ID = 'demo-hospital-de-olhos'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
node --test tests/emulator.test.mjs
Remove-Item Env:RUN_FIREBASE_EMULATOR_TESTS
```

O teste usa contas e contatos fictícios, duas sessões e um cliente Graph simulado. A prévia estática é independente e pode ser iniciada com `npm run dev` na porta 4173.

## Configurar o serviço quando o domínio estiver disponível

1. **Firebase.** Crie um projeto, ative e-mail/senha no Authentication e crie o Cloud Firestore. Publique as regras de `firestore.rules`, que bloqueiam acesso direto de clientes. Use credenciais do Admin SDK apenas no servidor. Defina `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY` e `FIREBASE_SERVICE_ACCOUNT_JSON` ou forneça Application Default Credentials. Retire as variáveis dos emuladores e inicialize o administrador no projeto escolhido. [Firebase Admin SDK](https://firebase.google.com/docs/admin/setup)
2. **Railway.** Conecte o repositório privado pelo GitHub. Nos serviços novos, configure pela interface de **Settings**: diretório raiz `/`, builder **Railpack**, build `npm run build`, start `npm start`, healthcheck `/healthz` com timeout de 30 segundos e restart **On Failure** com no máximo 5 tentativas. Use uma réplica, sem volume nem comando de pré-deploy. Em **Variables**, fixe Node.js 24 pela variável `RAILPACK_NODE_VERSION`, cadastre as variáveis do servidor e defina `APP_ORIGIN` como a origem HTTPS pela qual a equipe vai acessar a central, sem barra final. Deixe o Railway injetar `PORT`; o servidor já escuta nessa porta. Inicialize o administrador no Firebase antes de validar o healthcheck. O `railway.toml` permanece como referência histórica e para compatibilidade com serviços legados: Config as Code foi descontinuado, não pode ser habilitado em serviços novos e deixa de ser lido em 1º de dezembro de 2026. [Railway IaC](https://docs.railway.com/infrastructure-as-code), [healthchecks](https://docs.railway.com/deployments/healthchecks), [rede pública](https://docs.railway.com/networking/public-networking)
3. **Hostinger.** Em **Settings → Networking**, adicione o subdomínio no Railway. Na zona DNS ativa, adicione o CNAME para o destino que o Railway fornecer e os registros adicionais que ele solicitar. Aguarde a confirmação do certificado antes de usar a URL. [Editor DNS da Hostinger](https://www.hostinger.com/support/how-to-use-hostingers-dns-zone-editor/)

## Ativar o WhatsApp

Para conectar pelo menu **Aparelhos conectados** do WhatsApp Business, veja [Pareamento por QR Code](docs/whatsapp-device.md).

Os dados do número do hospital e as etapas pendentes estão no [guia de conexão da Meta](docs/whatsapp-meta.md). Para manter um número existente no aplicativo WhatsApp Business, o fluxo de [coexistência](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/) exige Embedded Signup por um Tech Provider ou Solution Partner. A Meta indica o método de confirmação no cadastro.

Preencha as seis variáveis `META_*` de `.env.example` no servidor. Use a versão Graph habilitada para o aplicativo. Configure `https://<domínio>/webhooks/whatsapp` como callback, use o mesmo token de verificação e assine os campos `messages` e `smb_message_echoes`. O webhook confere a assinatura sobre o corpo bruto e aceita somente os eventos da conta e do número configurados. Textos enviados pelo aplicativo do celular são acrescentados ao histórico sem iniciar o pré-atendimento ou alterar a distribuição. A importação do histórico anterior, a sincronização de contatos e os demais tipos de eco ainda não estão implementados.

O primeiro contato recebe o menu salvo no pré-atendimento. A seleção encaminha o contato ao departamento. Se a próxima mensagem não corresponder a uma opção, o sistema encaminha para o departamento padrão. As respostas da equipe entram numa fila de envio registrada no Firestore. O painel mostra o estado do envio e os recibos da Meta. Fora da janela de 24 horas, a conversa aguarda nova mensagem do contato. Envio por modelos aprovados e automação por expediente ficam para uma etapa posterior. [Política do WhatsApp Business](https://whatsappbusiness.com/policy/)

## Identidade visual

O símbolo em relevo e o favicon usam `public/brand/mark-3d.svg`, que mantém os traços da versão plana `symbol.svg`. Os nove pictogramas 3D em azul e taupe estão em `icons-3d-v2.png`. Os ícones funcionais são vetoriais, com rótulos nos controles interativos. A interface usa a fonte Inter, servida localmente com sua licença.
