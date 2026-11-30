# Transmissão: qualidade de imagem

## Modo transmissão

| Como abrir | O que faz |
|---|---|
| `npm run janela` | **Recomendado.** Abre o jogo numa janela de aplicativo do Edge/Chrome (sem abas, sem barra de endereço), 9:16, a maior que cabe na tela, já no modo TIKTOK LIVE e com som liberado. |
| Botão **⧉ Janela 9:16** (cabeçalho) | Abre um pop-up 9:16 no modo atual. A aba original libera o jogo (não roda duas partidas) e mostra "Trazer o jogo de volta". Pop-ups ainda exibem uma faixa fina com o endereço. |
| `http://localhost:5173/?live=1` | Modo transmissão na aba atual. |
| Botão **Modo live** | Alterna para o modo transmissão; **Esc** volta aos controles. |

Opções de `npm run janela`: `--altura=1000` (pixels lógicos), `--simulacao`, `--fps` (diagnóstico), `--url=...`, `--teste` (só mostra o comando).

No modo transmissão:
- palco 1080×1920 (9:16) com o tabuleiro usando a largura toda (margens de 24 px no palco);
- sem controles, sem botões de som/efeitos, sem mensagens de teste: só eventos e destaques de origem **REAL** aparecem;
- **Esc** mostra os controles (Config., provedor etc.) na mesma janela.

### Layout compacto (posições no canvas 1080×1920 do OBS)

| Faixa | y (px) | Conteúdo |
|---|---|---|
| Cabeçalho | 28–102 | título, indicador LIVE e recorde (sem legenda nem instruções na tela) |
| Cards e progresso | 118–204 | uma linha de cards de 48 px — ocupação do tabuleiro (%), vitórias, tempo, maçãs e bombas — e, abaixo, a barra de progresso, os itens dos espectadores e a fila |
| Presentes (opcional) | 216–289 | os 6 presentes configurados com ícone e quantidade, na largura do tabuleiro — só com "presentes geram itens" ligado |
| Tabuleiro | 309–1269 (224–1184 sem a linha de presentes) | 960×960, centralizado (x 60), canvas interno 960×960, 1:1; mesmas 20×20 casas |
| Histórico | ~1293–1447 | destaque do último comando/presente (60 px) + 2 linhas de eventos (40 px) |
| **Facecam / avatar** | **1459–1896** | **x 60, y 1459, 960×437** (com a linha de presentes; ~960×520 sem ela) — retângulo com moldura discreta, vazio, para a fonte da facecam no OBS |

Para posicionar o avatar no OBS, abra a fonte Navegador com **`?live=1&modo=tiktok&guias=1`**. A área do avatar aparece tracejada, com as coordenadas, e as regiões que a interface do TikTok costuma cobrir aparecem em vermelho: perfil no topo, comentários embaixo à esquerda, botões à direita e campo de mensagem. Essas regiões são aproximadas e variam por aparelho. Depois de posicionar, volte para a URL sem `guias=1`.

Na prática, os comentários do TikTok cobrem a parte esquerda do rodapé. Prefira o avatar no centro/direita da área reservada e confira num celular antes de transmitir.

## O que foi feito para a nitidez

1. **Canvas 1:1 com a tela.** A resolução interna do canvas = tamanho do tabuleiro no palco × escala × `devicePixelRatio`, recalculada ao redimensionar a janela, mudar o zoom ou trocar de monitor. Antes era fixa em 1440 px e o navegador a reduzia (serrilhado: olhos da cobra viravam "+") ou ampliava (desfoque). Tudo no tabuleiro é desenhado em vetor (cobra, maçãs, bombas, pontuações), então fica nítido em qualquer resolução.
2. **`zoom` em vez de `transform: scale()`.** O palco é montado no tamanho final, então textos, emojis, bordas e cartões são rasterizados direto na resolução da tela, alinhados à grade de pixels.
3. **Posição em pixels físicos inteiros.** A escala é arredondada para que o palco tenha largura inteira em pixels físicos, e ele é centralizado sem meio pixel de deslocamento.
4. **60 FPS:** um único loop `requestAnimationFrame` (inalterado). `?fps=1` (ou `npm run janela -- --fps`) mostra FPS, a resolução do canvas e o tamanho físico da janela.

Nada do motor, da IA, da velocidade, do som, das regras ou da integração com o TikFinity foi alterado.

## Limites reais da captura de janela

**A resolução de referência 1080×1920 é virtual.** A captura de janela entrega os **pixels físicos** que a janela ocupa no monitor, e uma janela não pode ser maior que a tela.

Exemplo medido neste computador: monitor **1920×1200** com escala de **125%** (1536×960 lógicos, área útil 912 de altura):

| | |
|---|---|
| Maior janela 9:16 acima da barra de tarefas | ≈ 495×880 lógicos = **≈ 619×1100 pixels físicos** |
| O que o TikTok recebe | ≈ 619×1100, ampliado por ele para 1080×1920 (≈ 1,75×) |

O jogo agora entrega esses ≈ 619×1100 pixels perfeitamente nítidos, mas a ampliação feita pelo TikTok LIVE Studio (e qualquer recorte/zoom extra na cena) ainda suaviza a imagem. **Recortar e ampliar dentro do LIVE Studio piora a nitidez**: ajuste a fonte sem recorte, e use a janela 9:16 exata em vez de recortar uma janela maior.

A escala do Windows (100%, 125%…) **não muda** quantos pixels físicos a janela tem; o jogo já se adapta a ela.

### Como chegar perto de 1080×1920 de verdade

1. **Monitor na vertical** (Configurações → Sistema → Tela → Orientação: Retrato). Esta tela vira 1200×1920 físicos e a janela 9:16 chega a ≈ 1040×1850 físicos. É o caminho mais simples e não precisa de nenhum programa extra.
2. **Segundo monitor** (em pé, ou de resolução maior) dedicado à janela do jogo.
3. **OBS Studio + câmera virtual** (não testado aqui): fonte "Navegador" no OBS com `http://localhost:5173/?live=1&modo=tiktok` em 1080×1920 (o OBS renderiza nessa resolução independentemente do monitor), tela do OBS em 1080×1920, **Iniciar câmera virtual** e, no TikTok LIVE Studio, adicionar a fonte **Câmera → OBS Virtual Camera**. O áudio não vai pela câmera virtual: capture o som do sistema no LIVE Studio. Confirme se a sua versão do LIVE Studio aceita a câmera virtual na vertical antes de transmitir.

### Dicas para a captura de janela

- Não minimize a janela do jogo (janelas minimizadas não são capturadas); pode ficar atrás de outras.
- Use "Captura de janela" da janela **Snake Live**, não captura de tela inteira.
- Deixe o zoom do navegador em 100% na janela de transmissão (o jogo se adapta, mas o zoom diminui o palco).
- `npm run janela -- --fps` mostra no canto o tamanho físico real que está sendo capturado.

## Validação feita

- Edge headless em 1080×1920 (DPR 1), 540×960 (DPR 2), 608×1080 (DPR 1) e 1920×1080: canvas interno = pixels na tela em todos (1032, 1032, 580, 580); 59–60 FPS; nenhum botão visível no modo transmissão; no modo normal os controles cabem em 1920 px.
- Comparação ampliada antes × depois em 608×1080: contornos e olhos da cobra sem serrilhado.
- Pop-up: abre em modo transmissão, a aba original libera o jogo e o recupera ao fechar.
- **Não validado aqui:** a captura no TikTok LIVE Studio em si e o caminho OBS + câmera virtual — confira na sua máquina com `--fps` ligado.
