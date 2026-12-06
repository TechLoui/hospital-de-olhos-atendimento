# Imagens e movimento da interface

Revisão de 06/12/2026. Os arquivos foram criados com a ferramenta integrada `image_gen.imagegen`, sem CLI, e otimizados em WebP para uso local no projeto. As fotografias são ilustrativas e não representam instalações ou funcionários reais do hospital. Nenhum dado de paciente foi usado.

O símbolo, a logo e o favicon existentes foram preservados. As cenas usam azul-marinho, marfim e taupe, com transparência nas quatro ilustrações.

| Arquivo em `public/brand/scenes/` | Uso | Tamanho |
| --- | --- | --- |
| `optical-photo-v3.webp` | Foto decorativa na entrada e recuperação de acesso | 52.620 bytes |
| `workspace-photo-v3.webp` | Foto de apoio na visão geral | 59.622 bytes |
| `team-scene-v3.webp` | Equipe e departamentos | 21.474 bytes |
| `routing-scene-v3.webp` | Caixa de entrada, leads, fluxo, IA e WhatsApp | 80.144 bytes |
| `insights-scene-v3.webp` | Relatórios | 36.534 bytes |
| `workspace-scene-v3.webp` | Permissões, motivos, preferências e auditoria | 30.738 bytes |

## Movimento

As 13 abas têm entradas decorativas distintas. O controle `createPageMotion` só as habilita na navegação: atualizações do estado em tempo real na mesma aba não repetem a entrada. Também há transições curtas em formulários por etapas, diálogos e controles.

As animações são finitas e respeitam `prefers-reduced-motion`, inclusive quando a preferência muda com a página aberta. Elas não representam fila, aprovação, conexão ou entrega de mensagens. Os indicadores operacionais continuam ligados ao estado do servidor.

Os estilos incluem adaptações para 1180, 850 e 600 pixels. Sem acesso ao navegador, a revisão visual final em dispositivos reais permanece pendente; renderizações de HTML, testes funcionais e inspeção dos arquivos não substituem essa conferência.

## Prompts finais

### optical-photo

Create an original photorealistic editorial photograph for the login of an ophthalmology hospital staff web application. Landscape composition 3:2. A close-up of a modern slit-lamp eye examination instrument, no patient and no staff, no faces, no readable text, no logos, no eye anatomy. Carefully arranged optical lenses, brushed navy blue metal, ivory surfaces and muted warm taupe details. Realistic natural window light, refined Brazilian private clinic atmosphere, physically plausible equipment, quiet sophisticated composition, shallow depth of field, no exaggerated futuristic styling, no bright cyan lighting, no stock-photo handshake. The main instrument occupies the right half; soft clean negative space at left for cropping. This is illustrative photography, not a depiction of a named hospital.

### workspace-photo

Create an original photorealistic editorial photograph for the overview page of a hospital contact-center staff web application. Wide horizontal 3:2 crop. A beautifully organized quiet workstation with a matte navy professional over-ear support headset resting beside a closed warm taupe notebook and an ivory ceramic pencil tray, a subtle blurred modern clinic interior in the distance. No people, no hands, no faces, no patients, no screens showing any data, no words, no readable documents, no logos, no eye anatomy, no crosses. Natural morning window light, soft shadows, tactile materials, muted palette navy #28516b, warm white and taupe #a68e72. Real physical details, sophisticated and understated, not a glossy futuristic render, not an advertisement. The objects occupy the right side with calm negative space at left. This is an illustrative support-workspace photograph, not a depiction of the named hospital.

### team-scene

Generate an elegant small 3D product illustration on a genuinely transparent background for an ophthalmic hospital administration software. One coherent centered still life: three abstract matte ivory human profile tokens, a small deep desaturated navy organizer tray, one subtle warm taupe identification card without text. The objects have tactile ceramic and brushed metal materials, gentle rounded edges, restrained realistic depth, soft contact shadows, balanced compact composition and generous empty transparent margins. Colors only navy #28516b, ivory #f5f3ee, warm taupe #a68e72. Isometric three-quarter view, subtle studio lighting from upper left. No text, no letters, no logos, no crosses, no eyes, no real people, no checkmark badges, no glossy toy-like plastic. Not an icon sheet or a collage, just one scene. Intended as a 200px decorative illustration beside a functional page title.

### routing-scene

Generate an elegant small 3D product illustration on a genuinely transparent background for an ophthalmic hospital contact-center web app. One coherent centered still life showing a small ivory message tile splitting along two brushed navy curved rails to two rounded ceramic department blocks. A small taupe destination pin rests next to one block. Make the routing arrangement visually clear, calm and architectural, compact and balanced with generous transparent margins. Matte ceramic and navy painted metal, gentle rounded edges, restrained realistic depth, soft contact shadows. Palette navy #28516b, ivory #f5f3ee, warm taupe #a68e72 only. Three-quarter perspective, soft studio light upper left. No words, no letters, no logos, no crosses, no eye symbols, no people, no generic glowing AI brain. Not an icon sheet or collage. Intended as a subtle 200px editorial UI illustration.

### insights-scene

Generate an elegant small 3D product illustration on a genuinely transparent background for hospital contact-center analytics. One coherent compact still life: a low navy circular instrument base holding three sculpted ivory and muted taupe histogram columns at different heights, with a thin brushed navy circular timing dial leaning behind. Precise tactile ceramic and painted metal materials, restrained architectural shapes, rounded edges, very gentle depth, soft contact shadows. Color palette navy #28516b, ivory #f5f3ee, taupe #a68e72 only. Three-quarter studio view, upper left soft light, generous transparent margins. No readable numbers, no letters, no words, no logos, no crosses, no eyes, no glowing neon, no coin or money imagery. One scene, not a sprite sheet. A decorative illustration for a sophisticated staff dashboard.

### workspace-scene

Generate an elegant small 3D product illustration on a genuinely transparent background for the configuration and governance pages of a hospital support platform. A coherent compact centered still life: one sculpted ivory control panel with two short navy sliders, a slim closed warm taupe notebook, and one navy key-shaped abstract access token. Tactile matte ceramic and brushed painted metal, refined gentle rounded geometry, physically realistic soft contact shadows and restrained depth. Palette navy #28516b, ivory #f5f3ee, warm taupe #a68e72 only. Three-quarter studio view from slightly above, soft upper left light, generous transparent margins. No text, no letters, no logos, no crosses, no eyes, no padlock/shield checkmark badges, no neon, no generic AI brain. One connected editorial scene, not an icon sheet. Intended as a quiet 200px UI illustration.
