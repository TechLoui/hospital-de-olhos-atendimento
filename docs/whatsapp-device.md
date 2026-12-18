# Pareamento por QR Code

Na aba **WhatsApp Business**, o administrador clica em **Gerar QR Code**. No celular do número de atendimento, abre **WhatsApp Business → Aparelhos conectados → Conectar um aparelho** e escaneia o código que aparece na central. O código se renova durante a tentativa e o painel confirma o número vinculado.

## Servidor

Configure estas variáveis privadas no processo Node. No Railway, monte um volume privado persistente e use uma réplica do serviço para a sessão. A pasta deve ficar fora do código, do `public_html` e do pacote da Hostinger.

Em uma central que já recebe pela Meta, mantenha `WHATSAPP_TRANSPORT=meta` e habilite temporariamente `WHATSAPP_DEVICE_PAIRING_ENABLED=true` com o número e a pasta abaixo. O administrador pode parear e conferir o aparelho, enquanto a Meta continua sendo a origem das entradas. Depois do vínculo, selecione o transporte `device` e valide em observação antes de liberar envios.

```dotenv
WHATSAPP_TRANSPORT=device
WHATSAPP_DEVICE_PHONE=<DDI+DDD+número, apenas dígitos>
WHATSAPP_DEVICE_SESSION_PATH=/data/whatsapp
WHATSAPP_CHANNEL_MODE=observe
```

Para teste local, use um caminho absoluto fora da pasta do projeto. O número configurado é conferido ao concluir o vínculo. O dispositivo vinculado aparece com o nome **Desktop** em **Aparelhos conectados** e pode ser removido pelo celular. Após reiniciar o serviço, a central tenta reabrir a sessão salva. Se o celular remover o dispositivo, a central volta a pedir o QR Code.

Em `observe`, novas mensagens individuais chegam para conferência na Caixa de entrada e os envios ficam pausados. Depois de conferir com um número de teste, `active` permite que as mensagens entrem no pré-atendimento e na distribuição. O menu sai como lista numerada de texto. As respostas da equipe e a digitação configurada usam a sessão vinculada. Anexos recebidos aparecem como indicação no histórico. Download de anexos, recibos de leitura, sincronização de mensagens enviadas pelo celular e campanhas com modelos não estão implementados neste conector.

O conector usa Baileys, uma integração não oficial com o WhatsApp Web. O WhatsApp descreve os aparelhos compatíveis e os cuidados para vincular uma conta. [Sobre aparelhos conectados no WhatsApp Business](https://faq.whatsapp.com/647349420360876/?locale=pt_BR) · [Baileys](https://github.com/WhiskeySockets/Baileys)
