# Snake Live AI

Jogo da cobrinha 100% autônomo para transmissões verticais (1080x1920) no TikTok.
Eventos da LIVE: modo simulação ou provedor real (TikFinity, recomendado) via backend local — veja [docs/TIKTOK_LIVE.md](docs/TIKTOK_LIVE.md).

## Comandos

```bash
npm install
npm run dev      # interface em http://localhost:5173  (?live=1 abre direto no modo transmissão)
npm test         # testes automatizados (Vitest), inclui 100 simulações completas
npm run sim      # relatório de simulação: 100 partidas por cenário (GAMES=200 npm run sim)
npm run build    # build de produção
npm run janela   # janela exclusiva 9:16 para captura no TikTok LIVE Studio (ver docs/TRANSMISSAO.md)
```

Atalhos: `Espaço` pausa e retoma; `Esc` sai do modo live.

O som é liberado no primeiro clique ou tecla, por causa da regra de reprodução automática dos navegadores. Antes disso, o cabeçalho mostra o botão **🔈 Ativar som**. O volume e o silenciar ficam salvos no navegador.

## Arquitetura

```
src/
  engine/        Motor puro (sem DOM): regras, colisões, crescimento, bombas, pontuação, tempo, eventos
    GameEngine.ts      dispatch(GameCommand) · update(dtMs) · step() · events
    spawner.ts         posicionamento de itens, fila FIFO dos itens pedidos pelos espectadores
    naturalSpawner.ts  geração natural por faixas de ocupação, maçã acessível
    types.ts           contratos: GameState, GameCommand, SnakeBrain, WorldView, SizeRules
  ai/            "Cérebro" plugável (implementa SnakeBrain)
    SnakeAI.ts         estratégia adaptativa (ver abaixo)
    hamiltonian.ts     ciclos Hamiltonianos (serpentina e labirinto aleatório) e checagem de ordem
    cycleRepair.ts     reparo de ciclo: devolve qualquer corpo ao regime seguro
    progressMonitor.ts fome, laços, regiões pouco visitadas, idade das maçãs
    pathfinding.ts     A* com obstáculos temporais (a cauda libera células)
    floodFill.ts       Flood Fill e BFS
    simulation.ts      simulação fiel ao motor (crescimento, bombas, encolhimento)
  integration/   Eventos externos → comandos do motor (LiveController, ChatCommandProcessor, fonte simulada)
  audio/         SoundManager (Web Audio), crunch.ts (mordida e impacto sintetizados), gameAudio.ts
  render/        CanvasRenderer, FloatingScores (+125/-125), tongue.ts (língua), theme.ts
  ui/            React + Tailwind (palco 1080x1920 escalado), uiConfig.ts
  game.ts        composição: createGame() = GameEngine + SnakeAI
tests/           engine, ai, naturalSpawn, audio, visual, integration, lowerHalf, simulation (100 partidas)
scripts/         simLib.ts (métricas), simulate.ts (relatório)
```

Integração com o TikTok: o servidor Node (`server/`, `npm run server`) lê os eventos do provedor escolhido (TikFinity, conector ou nenhum) e os envia por WebSocket ao jogo. O motor e a IA não mudam. Detalhes e passo a passo em [docs/TIKTOK_LIVE.md](docs/TIKTOK_LIVE.md).

## Bombas e pontuação (v1.2)

Bombas **não são obstáculos**. Ao passar por uma bomba:
- ela some do tabuleiro;
- a cobra perde `bombShrink` segmentos (padrão 3), nunca ficando abaixo de `minLength` (padrão 3);
- a partida perde `bombPenalty` pontos (padrão 125);
- toca o som de impacto e aparece **-125** em vermelho;
- o jogo continua normalmente. A cauda recolhe com animação suave, sem saltos.

Cada maçã vale `scorePerApple` (padrão 125), mostra **+125** em branco, toca a mordida e faz a cobra crescer `growthPerApple` segmentos (padrão 1). A pontuação não depende do comprimento da cobra.

A IA não desvia de bombas de propósito: elas contam como células comuns no planejamento, e a simulação aplica o encolhimento.

## Estratégia de movimentação (v1.2)

### 1. Ciclo-guia como corredor de segurança, não como trilho

A cada partida a IA sorteia um **ciclo Hamiltoniano em labirinto**:
1. sorteia uma árvore geradora aleatória sobre blocos 2x2 do tabuleiro;
2. contorna essa árvore, formando um percurso que passa por todas as células.

O resultado tem corredores sinuosos, curvas em U e em S, e é diferente em toda partida.

O ciclo não é seguido à risca. Ele define um **corredor seguro**: a cabeça pode ir para qualquer célula à frente no ciclo, desde que não ultrapasse a cauda. Assim o corpo continua "ordenado" no ciclo. Com crescimento de 1 por maçã e sem obstáculos sólidos, isso nunca leva a uma colisão: dá para provar que seguir o próximo passo do ciclo é sempre seguro, e que qualquer atalho que não ultrapasse a cauda mantém essa propriedade.

### 2. Escolha livre dentro do corredor

Dentro do corredor, cada movimento possível recebe uma nota baseada em:
- **Distância até a maçã:** é a menor rota até uma maçã andando só para frente no ciclo e sem ultrapassar a cauda, calculada de forma exata. Esse é o critério principal.
- **Tolerância estética por fase:** a IA aceita rotas um pouco mais longas, por exemplo 0 a 2 passos a mais, quando elas são mais bonitas.
- **Estética:**
  - curvas (`turnFrequency`), com penalidade para retas longas;
  - zigue-zague em escada (`zigzagIntensity`);
  - espirais e U, que são giros seguidos no mesmo sentido (`spiralPreference`);
  - movimento compacto encostado em paredes e no corpo, para preencher espaços internos.
- **Exploração:** prefere células que não visita há mais tempo (`explorationPriority`).
- **Penalidades:**
  - pular maçãs, que só seriam alcançadas na volta seguinte;
  - saltos longos, que consomem o espaço à frente;
  - revisitar a trajetória recente.
- **Aleatoriedade controlada** (`randomness`): age só entre opções já seguras.
- **Urgência:** quando a cobra fica sem comer, a urgência sobe (`noProgressLimit`). A tolerância estética cai a zero e a coleta volta a dominar.

### 3. Comportamento por fase de ocupação

| Ocupação | Comportamento |
|---|---|
| 0–25% | coleta eficiente; curvas só entre rotas empatadas |
| 25–50% | mais curvas e zigue-zagues (tolerância de 1 passo) |
| 50–75% | espirais, geometria e exploração de espaços internos (tolerância de 2) |
| 75–90% | movimentos compactos, espirais e zigue-zagues, sem parar de coletar |
| 90–100% | sobrevivência e preenchimento: saltos curtos, encostado no corpo |

### 4. Modo livre e reparo do ciclo

Se o corpo não estiver ordenado em nenhum ciclo (por exemplo, num cenário montado à mão), a IA joga no **modo livre**:
- A* até as maçãs, com o caminho inteiro simulado e validado (cauda alcançável, ou espaço suficiente até o corpo se soltar);
- desvio de laços repetitivos com base no **monitor de progresso**, que acompanha a fome, detecta trajetórias e estados repetidos, aponta regiões esquecidas e prioriza as maçãs mais antigas.

A cada poucos passos ela tenta o **reparo do ciclo**:
1. traça um caminho pelas células livres da cabeça até um segmento do corpo;
2. passa pelas maçãs no caminho e infla o trajeto para cobrir o máximo de células;
3. o caminho pode fechar num segmento que ainda vai se soltar, desde que seja longo o bastante para que ele esteja livre quando a cabeça chegar.

Corpo e caminho formam um ciclo novo em que a cobra já está ordenada, e ela volta ao corredor seguro. Quando a cauda está inalcançável, a prioridade é sobreviver: o reparo monta trajetos que deixam as maçãs de fora, para a cobra não crescer antes de o corpo se soltar.

## Interações gratuitas (v2.0 — diretrizes do TikTok)

Na primeira transmissão real o TikTok suspendeu os presentes da LIVE por *solicitação artificial de presentes*. O jogo foi adequado para ser entretenimento autônomo com participação **gratuita e igual para todos**:

- cabeçalho só com o título (sem legenda nem instruções; os comandos são divulgados fora do jogo);
- `!maçã` → +3 🍎 e `!bomba` → +3 💣, com 1 comando a cada 30 s por espectador e no máximo 5 comandos a cada 10 s no total;
- presentes **não alteram o jogo por padrão**; uma chave opcional (desligada) faz Rosa, Rosa Vermelha, Dinossauro, Rosquinha, Capivara e Coração de Diamante gerarem itens por uma fila de inserção (ajustes em `src/integration/giftRewards.ts`);
- seguidores recebem um agradecimento sem recompensa; curtidas só são contadas; compartilhamentos só são registrados; não há ranking por valor de presentes;
- o jogo segue igual sem espectadores, sem comentários e sem o TikFinity.

Detalhes, configurações e o roteiro de teste numa LIVE real: [docs/TIKTOK_LIVE.md](docs/TIKTOK_LIVE.md#interações-regras-atuais).

> Nas seções históricas abaixo (v1.x), "presentes" se refere aos itens vindos de espectadores — hoje, os comandos do chat. O motor ainda usa a origem interna `gift` para esses itens.

## Itens naturais e presentes

Cada item tem uma origem:
- `natural`: criado pelo jogo;
- `gift`: veio de um espectador.

Os presentes aparecem com um anel dourado tracejado. A geração natural segue as faixas abaixo (`spawnTiers`):

| Ocupação | Maçãs | Bombas |
|---|---|---|
| 0–25% | 40 | 8 |
| 25–50% | 25 | 5 |
| 50–75% | 15 | 3 |
| 75–90% | 8 | 1 |
| > 90% | até 3 | 0 |

Regras da geração:
- **Reposição gradual:** até 2 maçãs por passo e 1 bomba a cada 15 passos.
- **Bombas naturais expiram aos poucos:** a vida de cada uma é sorteada entre 120 e 300 passos.
- **Itens naturais nunca entram na fila:** a fila guarda só presentes, passa de uma partida para a próxima e não impede o fim de jogo.
- **Maçã acessível:** se nenhuma maçã estiver ao alcance da cobra, o jogo cria uma maçã num lugar alcançável.

## Configurações

| Parâmetro | Padrão | Onde |
|---|---|---|
| Intensidade da aleatoriedade | 0,35 | `SnakeAIOptions.randomness` |
| Frequência de curvas | 0,6 | `turnFrequency` |
| Intensidade dos zigue-zagues | 0,6 | `zigzagIntensity` |
| Preferência por espirais | 0,5 | `spiralPreference` |
| Prioridade de coleta | 0,75 | `applePriority` |
| Prioridade de exploração | 0,5 | `explorationPriority` |
| Limite de passos sem progresso | 1,5 × células | `noProgressLimit` |
| Sensibilidade da detecção de laços | 0,6 | `loopSensitivity` |
| Crescimento por maçã | 1 | `GameConfig.growthPerApple` |
| Redução por bomba | 3 | `GameConfig.bombShrink` |
| Comprimento mínimo | 3 | `GameConfig.minLength` |
| Pontos por maçã / por bomba | 125 / 125 | `GameConfig.scorePerApple` / `bombPenalty` |
| Duração da pontuação flutuante | 800 ms | `ui/uiConfig.ts` |
| Partida travada (derrota) | 4 × células passos sem comer | `GameConfig.stallLimitTicks` |
| Velocidade | 12 passos/s (1–120) | `SET_SPEED` |

A garantia de zero colisões vale para `growthPerApple = 1`. Com crescimento maior, a IA reserva espaço a mais para o crescimento futuro, mas não há prova formal.

## Fluxo da partida (v1.3)

Uma máquina de estados conduz tudo pelo mesmo relógio do motor (`update(dt)`), sem `setTimeout`. Assim não há temporizadores duplicados, e os contadores acumulados sobrevivem entre as rodadas.

```
READY ──► COUNTDOWN ──► PLAYING ──► VICTORY ─┐
(GET READY) (3,2,1,GO!)            DEFEAT ──┴─► RESULTS (8 s) ──► RESTARTING ──► READY …
```

- **VICTORY:**
  - conta a vitória e para o cronômetro da rodada;
  - o tabuleiro fica preenchido;
  - o fundo escurece suavemente, cai confete e toca o arpejo de vitória.
- **RESULTS:** mostra o painel ROUND COMPLETE com tempo, maçãs, bombas, os rankings "Participação no chat" e "Curtidas" (com fotos), a contagem de 8 s e o botão **Próxima rodada** (`SKIP_RESULTS`).
- **RESTARTING:** limpa o tabuleiro e cria uma cobra pequena. A distribuição natural pode formar pequenos grupos de maçãs.
- **READY e COUNTDOWN:** aparece GET READY e depois a contagem 3, 2, 1, GO!, com bipes suaves. A cobra só se move depois do GO!, e o cronômetro recomeça.
- **Pausa administrativa:** congela todos os estados e temporizadores.

Os rankings contam só participação gratuita (comandos do chat aceitos e curtidas), separados entre eventos reais e simulados. Sem eventos, o painel mostra que a IA jogou sozinha; nenhum participante é inventado. Os eventos aceitam `userId` e `avatarUrl`. Quando não há foto, o jogo gera um avatar local com as iniciais.

## Efeitos da bomba (v1.3)

Tudo acontece no mesmo evento `bombEaten`:
- a cobra fica **cinza metálico** na hora, por 600 ms, e volta ao dourado suavemente;
- **tremor** só do tabuleiro: 5 px, 200 ms, decaindo;
- **flash** branco de 22% de opacidade e 100 ms. Para reduzir o risco de fotossensibilidade, há no máximo 1 flash a cada 400 ms;
- **partículas** cinza, brancas e laranja;
- **explosão curta**, **-125** em vermelho e redução de comprimento.

Explosões seguidas não acumulam tremor nem flash, e o jogo não desacelera. Flashes e tremores podem ser desligados pelo botão **⚡** do cabeçalho. Intensidade, durações e volumes ficam em `src/ui/uiConfig.ts`.

## Fase final das maçãs (v1.3)

A partir de `endgameThreshold` (70%) existe no máximo `endgameMaxNaturalApples` (1) maçã **natural**:
- as maçãs naturais que já existiam são consumidas sem reposição;
- quando a última some, nasce outra imediatamente (`endgameRefillDelayTicks` = 0) numa célula livre e acessível, a no máximo `endgameSpawnMaxDistance` (6) passos da cabeça;
- se uma bomba derrubar a ocupação abaixo de 70%, a distribuição normal volta aos poucos (`endgameRestoreOnShrink`) e o limite reativa ao chegar de novo em 70%;
- maçãs de presentes e de eventos especiais nunca são limitadas nem removidas;
- a distribuição natural de bombas não muda.

> **Trocas medidas (100 partidas, sem presentes):** com a regra, a partida dura em média **≈ 43 min** a 12 passos/s, contra ≈ 8 min sem ela. A principal causa são as bombas naturais: a cobra não pode desviar delas e, com uma única maçã por vez, cada bomba consumida custa o equivalente a 3 maçãs. Com `endgameSpawnMaxDistance = 0` (maçã em qualquer célula acessível), parte das partidas fica oscilando em torno de 70–80% sem terminar. Por isso o padrão é 6.

## Eventos especiais (v1.3)

O `SpecialEventEngine` (`src/engine/specialEvents.ts`) tem um cronômetro **próprio de jogo ativo**:
- só conta no estado PLAYING e sem pausa;
- não zera entre rodadas;
- alterna os eventos a cada `specialIntervalMs` (240 s): 04:00 maçã dourada, 08:00 item gerador de bombas, 12:00 maçã dourada, e assim por diante.

| Evento | Ao consumir |
|---|---|
| `GOLDEN_APPLE` | cresce como uma maçã, toca a mordida, pontua `goldenAppleScore` e gera **5 maçãs vermelhas** (origem `special`), com animação dourada e "+5 🍎" |
| `SPECIAL_BOMB` | gera **6 bombas** (origem `special`), com som especial e "+6 💣". Sem penalidade direta por padrão (`specialBombDirectShrink`). As bombas geradas têm todos os efeitos das comuns |

Regras dos eventos:
- **Um item especial ativo por vez:** os demais eventos esperam numa fila. Sem espaço no tabuleiro, o evento fica pendente.
- **Item não consumido no fim da rodada:** volta como pendente na próxima, sem duplicar (`specialKeepPendingBetweenRounds`).
- **Itens gerados pelos eventos e ainda na fila:** não passam para a rodada seguinte, a não ser com `specialCarryQueuedItems`.
- **Ícones:** ficam em `src/render/specialIcons.ts` e podem ser trocados sem mexer na lógica.
- **IA:** trata os itens especiais como coletáveis, com prioridade `specialPriority`. Eles entram no planejamento sem quebrar o corredor seguro.
- **Botões de teste:** ✨🍎 e ✨💣 no painel de controles.

## Novos parâmetros (v1.3)

| Grupo | Parâmetros (padrão) |
|---|---|
| Fluxo | `readyMs` 1400, `countdownFrom` 3, `countdownStepMs` 800, `goMs` 600, `endHoldMs` 2500, `resultsMs` 8000, `restartingMs` 400, `showResultsOnDefeat` true |
| Distribuição | `appleClusterChance` 0,3, `appleClusterRadius` 2 |
| Fase final | `endgameAppleLimitEnabled` true, `endgameThreshold` 0,7, `endgameMaxNaturalApples` 1, `endgameRefillDelayTicks` 0, `endgameRestoreOnShrink` true, `endgameSpawnMaxDistance` 6 |
| Eventos | `specialEventsEnabled` true, `specialIntervalMs` 240000, `goldenAppleEnabled` true, `specialBombEnabled` true, `specialFirstKind` GOLDEN_APPLE, `goldenAppleSpawnCount` 5, `goldenAppleGrowth` 1, `goldenAppleScore` 250, `specialBombSpawnCount` 6, `specialBombDirectShrink` 0, `specialBombScore` 0, `specialKeepPendingBetweenRounds` true, `specialCarryQueuedItems` false, `specialSafeRadius` 2 |
| IA | `specialPriority` 0,8 |
| Efeitos (`uiConfig.effects`) | `intensity` 1, `tintHoldMs` 600, `tintFadeMs` 350, `shakeEnabled`, `shakePx` 5, `shakeMs` 200, `flashEnabled`, `flashAlpha` 0,22, `flashMs` 100, `flashMinIntervalMs` 400, `particleCount` 16, `confettiCount` 140 |
| Som (`uiConfig.soundVolumes`) | eat 1, impact 0,8, tick 0,45, go 0,55, victory 0,7, special 0,6 |

`restartDelayMs` foi substituído pelos tempos da máquina de estados.

## Redução gradual das maçãs naturais (v1.4)

A quantidade ideal de maçãs **naturais** segue uma curva interpolada (`naturalAppleCurve`), recalculada a cada passo:

| Ocupação | ≤ 25% | 40% | 50% | 55% | 60% | 65% | 68% | ≥ 70% |
|---|---|---|---|---|---|---|---|---|
| Maçãs naturais | 40 | 25 | 15 | 12 | 8 | 4 | 2 | 1 (`endgameMaxNaturalApples`) |

- **A redução vem só do controle da reposição.** Se houver mais maçãs que o ideal, a reposição para, a cobra come o excesso e nenhuma maçã é removida.
- **Fase final (`endgameThreshold`):** quando a última maçã natural é comida, outra nasce na hora.
- **Encolheu por bomba e ficou abaixo do limiar:** a reposição volta aos poucos, 1 maçã a cada `naturalRestoreIntervalTicks` (4) passos, sem rajadas.
- **Poucas maçãs** (meta ≤ `scarceAppleThreshold` = 8, e na fase final): cada maçã nasce numa célula livre e acessível, de preferência **à frente no trajeto da cobra**.
  - O motor pede essas células à IA por um método opcional, `SnakeBrain.preferredSpawnCells`, e continua independente dela.
  - Se a IA não informar nada, vale o fallback por distância (`scarceSpawnMaxDistance` = 6).
  - Sem isso, a maçã às vezes caía num vão atrás da cobra, e as bombas, que ela não pode evitar, ganhavam a disputa.
- **Não são afetados:** maçãs de presentes, maçã dourada, as 5 maçãs geradas por ela e todas as bombas.

Mais detalhes:
- **Antes da v1.4:** a meta caía em degraus (de 15 para 1 aos 70%) e o estoque era comido em poucos segundos, o que parecia um sumiço. A medição confirmou que nenhuma maçã era removida.
- **Desativar a fase final** (`endgameAppleLimitEnabled = false`) faz valer as faixas antigas acima do limiar.

## Movimento natural (v1.4)

- **Reta segura em espaço aberto:** a cobra segue em linha reta quando é seguro e não atrasa a coleta (`straightPreference` 0,7, mais forte no início e mais fraca no fim).
- **Curvas com objetivo:**
  - maçã a até `nearAppleRadius` (4) passos significa ir pelo caminho mais curto;
  - zigue-zagues e espirais valem quando o espaço é limitado, encostado em paredes ou no corpo.
- **Aleatoriedade sutil:** só desempata opções equivalentes.
- **Ciclo-guia com corredores mais retos** (`cycleStraightness` 0,6): as curvas forçadas pelo ciclo caíram de cerca de 43% para cerca de 28%.
- **Língua:** traço vermelho fosco com contorno escuro fino. Ultrapassa a cabeça cerca de 0,3 célula, com ponta bifurcada, e aparece a cada 1,4 a 4,2 s por 380 ms. Um teste de renderização confirma que ela é desenhada.

## Resultados (v1.4, 20x20, 100 partidas por cenário, relógio real `update(dt)`)

| Métrica | Padrão (natural + eventos especiais, sem presentes) | +30 🍎 e +3 💣 de presente a cada 150 passos |
|---|---|---|
| Vitórias | **100/100** | **100/100** |
| Colisões / travadas | **0 / 0** | **0 / 0** |
| Maçãs / bombas por partida | 608 / 71 | 497 / 33 |
| Duração média | 11.193 passos (≈ 15,5 min a 12 p/s) | 2.272 passos (≈ 3,2 min) |
| Maior tempo sem comer | 700 passos | 376 passos |
| Curvas / variedade / cobertura | 25,6% / 63,5% / 100% | 28,4% / 67,8% / 100% |

Comparação com a v1.3 (padrão): duração média de ≈ 43 min para ≈ 15,5 min; curvas de 47,6% para 25,6%.

## Prioridade às maçãs (v1.5)

**O que causava o problema (medido):** quando uma maçã estava colada na cabeça e a cobra não a comia, em 98% dos casos ela ficava num "vão" atrás da cobra. Esses vãos são células que o corredor seguro só libera depois que a cauda passa. As maçãs novas nasciam aleatoriamente também nesses vãos e ficavam de lado.

**A correção** (`spawnOnFuturePath`, ligado por padrão): as maçãs naturais continuam nascendo em posições aleatórias, mas só em células que a cobra ainda vai percorrer. O motor pede essas células ao cérebro por `preferredSpawnCells` e continua independente dele. A lógica de movimento não muda.

| 8 partidas, sem presentes | Antes | v1.5 |
|---|---|---|
| Maçãs deixadas de lado por partida | 773 | 323 |
| Passos por maçã | 18,6 | 15,9 |
| Duração média (12 p/s) | 16,1 min | 11,5 min |
| Curvas | 25,6% | 25,6% (inalterado) |

Também existe a opção `rerouteRadius`, **desligada**, que recalcula o corredor para alcançar uma maçã próxima que ficou atrás. Ela reduz ainda mais as maçãs deixadas de lado (≈ 133) e o tempo (≈ 10 min), mas os corredores recalculados criam curvas sem objetivo (≈ 53% de curvas).

Resultado com 100 partidas (v1.5, padrão, sem presentes): **100/100 vitórias**, 0 colisões, ≈ 11,0 min por partida, 26,5% de curvas.

`npm run apples` mede as maçãs deixadas de lado.

## Fase final mais rápida (v1.6)

**O que atrasava a rodada (medido):** 86% do tempo da partida era gasto acima de 70% de ocupação, com até 108 passos por maçã acima de 90%. A cobra comia cada maçã pelo caminho mais curto do corredor, mas as maçãs nasciam em média **107 passos à frente no corredor**, embora estivessem a ~13 casas da cabeça. Com pouco espaço à frente, a sugestão de posição (`preferredSpawnCells`) misturava as células à frente com os "vãos" atrás da cauda e sorteava entre todas. Uma maçã num vão obrigava a cobra a dar a volta inteira no corredor.

**A correção:** sempre que existe alguma célula livre à frente da cabeça no corredor, a maçã nasce ali (mesmo a 2–5 passos). Os vãos só são usados quando não há nenhuma. A lógica de movimento, o corredor seguro e a garantia contra colisões não mudam.

| 100 partidas, sem presentes | Antes (v1.5) | v1.6 |
|---|---|---|
| Vitórias / colisões | 100/100 / 0 | 100/100 / 0 |
| Duração média (12 p/s) | ≈ 11 min | **≈ 4,8 min** |
| Passos por maçã acima de 90% | 108 | 26 |
| Curvas | ≈ 31% | ≈ 28% |

Também foram medidos, sem ganho: ligar o `rerouteRadius` (mais curvas e partida mais longa), aumentar `nearAppleRadius` e `applePriority`.
