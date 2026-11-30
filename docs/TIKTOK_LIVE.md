# Integração TikTok LIVE (Fase 2 e 2b — TikFinity)

> **Interações gratuitas (diretrizes do TikTok).** Na primeira transmissão real, o TikTok suspendeu os presentes e restringiu a LIVE nas recomendações por 10 minutos por *solicitação artificial de presentes*. Desde então os presentes **não alteram o jogo por padrão**: os comandos gratuitos do chat (`!maçã`, `!bomba`) geram itens, com as mesmas regras para todos. Existe uma chave opcional, **desligada por padrão**, para presentes voltarem a gerar itens — ligue por sua conta e risco. Veja [Interações](#interações-regras-atuais) e [Presentes (opcional)](#presentes-opcional).

## Situação do acesso à plataforma

| Opção | Situação |
|---|---|
| **TikFinity** (Fase 2b, recomendado) | Aplicativo desktop de terceiros que se conecta à sua LIVE e publica os eventos numa API WebSocket **local** (`ws://localhost:21213/`, [documentação](https://tikfinity.zerody.one/tiktok/dapi)). O Snake só lê esse WebSocket: nenhuma biblioteca extra, nenhuma credencial no Snake. Exige o TikFinity Desktop aberto **no mesmo computador**. |
| **API oficial do TikTok** para eventos de LIVE (presentes, curtidas, comentários) | Até onde foi possível verificar, não há uma API pública aberta a desenvolvedores em geral; o acesso existe em programas restritos a parceiros. **Confirme no TikTok for Developers antes de transmitir.** |
| **`tiktok-live-connector`** (npm, v2.5.0) | **Não oficial.** Lê o protocolo interno de LIVE e usa um serviço de assinatura de terceiros (dependência `tiktok-live-api-sdk`). Licença **AGPL-3.0-only**: se o software for distribuído ou oferecido como serviço, o código combinado precisa ser aberto. Pode conflitar com os Termos do TikTok (coleta automatizada) e parar de funcionar a qualquer mudança da plataforma. |

Por isso a biblioteca **não é instalada** pelo projeto. A integração foi feita com um provedor plugável:

- `LIVE_PROVIDER=none` (padrão): o jogo funciona no modo simulação.
- `LIVE_PROVIDER=tikfinity`: lê os eventos do TikFinity Desktop (veja [Conectar pelo TikFinity](#conectar-pelo-tikfinity)).
- `LIVE_PROVIDER=connector`: ativa o adaptador opcional. Instale a biblioteca à parte, por sua conta e risco: `npm install tiktok-live-connector`.
- Quando houver acesso oficial, basta criar outro provedor (implementando `server/providers/LiveProvider.ts`); o resto não muda.

O sistema nunca pede senha do TikTok, não usa cookies de sessão e não tenta contornar autenticação. Usa apenas o @username público da transmissão.

## Arquitetura

```
TikTok LIVE ──(provedor)──► server/ (Node, local)
                              TikTokLiveService: estados, reconexão, saúde,
                                                 deduplicação por eventId
                              InteractionSettingsStore: configurações dos comandos do chat (JSON)
                              REST /api/* (token)   WebSocket /live (somente leitura)
                                         │
                         Vite (proxy /api e /live)
                                         ▼
src/ (jogo, navegador)
  WebSocketLiveSource: 1 socket, reconexão progressiva, ping/pong, validação
  LiveController: modos SIMULAÇÃO × TIKTOK LIVE, histórico, rankings, destaques
  ChatCommandProcessor: !maçã/!bomba → ADD_APPLES/ADD_BOMBS (idempotência, intervalo
                        por espectador, limite global, mensagens antigas)
  GameEngine: os itens pedidos pelo chat entram pela fila já existente (origem "gift" no motor)
```

- **Falhas não param o jogo:** se o servidor, o provedor ou a rede falharem, a partida continua autônoma; só deixam de chegar os comandos do chat.
- **Inteligência da cobra intocada:** a IA não sabe de onde vieram os itens.

## Configuração

1. Copie `.env.example` para `.env` e defina `ADMIN_TOKEN` (no mínimo 12 caracteres).
2. Abra dois terminais:
   - `npm run server` (backend, em `127.0.0.1:8787`);
   - `npm run dev` (jogo, em `http://localhost:5173`).
3. No jogo, abra ⚙ **Config.** e cole o token em "Token do servidor".

| Variável | Padrão | Uso |
|---|---|---|
| `ADMIN_TOKEN` | gerado a cada execução e exibido no console | protege as rotas administrativas |
| `SNAKE_SERVER_HOST` / `SNAKE_SERVER_PORT` | `127.0.0.1` / `8787` | servidor só local por padrão |
| `ALLOWED_ORIGINS` | `http://localhost:5173,…` | origens aceitas (bloqueia chamadas vindas de outros sites) |
| `LIVE_PROVIDER` | `none` | provedor inicial: `none`, `tikfinity` ou `connector` (pode ser trocado no painel) |
| `TIKFINITY_URL` | `ws://localhost:21213/` | endereço do WebSocket do TikFinity (só `ws://`/`wss://` em localhost) |
| `TIKTOK_SIGN_API_KEY` | vazio | chave do serviço de assinatura, se o conector exigir |
| `INTERACTIONS_FILE` | `server/data/interactions.local.json` | configurações das interações do chat (fora do git) |

## Conectar pelo TikFinity

### Passo a passo

1. **TikFinity Desktop:** instale e abra o aplicativo neste computador (o mesmo em que roda o Snake). Dentro dele, conecte sua conta TikTok e inicie/aguarde a LIVE — o login é feito no próprio TikFinity; o Snake nunca pede senha.
2. **Snake:** em dois terminais, na pasta do projeto:
   - `npm run server` → deve mostrar `token administrativo carregado do .env (não exibido)`;
   - `npm run dev` → abra `http://localhost:5173`.
3. **Token:** abra o arquivo `.env` (só no seu computador), copie o valor de `ADMIN_TOKEN` e cole em ⚙ **Config. → Token do servidor**. O token fica apenas na sessão da aba.
4. **Provedor:** em **Provedor**, clique em **TikFinity**. O modo muda para **TIKTOK LIVE**. Se o TikFinity usa outra porta, edite **WebSocket do TikFinity** e clique em **Aplicar**.
5. **Conectar:** na aba **TikTok LIVE**, clique em **Conectar** (não há campo de @username: vale a conta conectada no TikFinity). Confira os dois status, que são independentes:
   - **Conexão com o TikFinity:** Conectado / Reconectando / Erro — diz se o Snake alcança o aplicativo;
   - **Transmissão TikTok:** "Sem dados da transmissão ainda" → "Recebendo eventos da transmissão" quando chega o primeiro evento confirmado (volta a "Sem dados…" após 3 min sem eventos confirmados) → "Transmissão encerrada".
6. **Interações:** na aba **Interações**, confira se os comandos do chat estão ativos e as quantidades (padrão: 3 🍎 / 3 💣, 1 comando a cada 30 s por espectador, até 5 comandos a cada 10 s no total). Clique em **Salvar** se mudar algo. Os contadores mostram comandos recebidos, aplicados e ignorados por motivo.
7. **Transmitir:** rode `npm run janela` (janela exclusiva 9:16, já no modo TIKTOK LIVE) e adicione-a como **Captura de janela** no TikTok LIVE Studio. Limites de resolução e alternativas em [TRANSMISSAO.md](TRANSMISSAO.md).

Se aparecer **"TikFinity não encontrado em ws://localhost:21213/ — abra o TikFinity Desktop neste computador."**, o aplicativo está fechado ou em outra porta. O Snake continua tentando sozinho (2, 4, 8… s) e o jogo segue normalmente.

### Formato e normalização

O TikFinity envia `{"event": "<tipo>", "data": {…}}`, com `data` no formato do TikTok-Live-Connector. O provedor (`server/providers/TikFinityProvider.ts`) converte para o protocolo interno, sem inventar campos:

| Evento TikFinity | Interno | Campos usados |
|---|---|---|
| `gift` | `gift` | `giftId`, `giftName`, `repeatCount` (acumulado), `repeatEnd`, `giftType` (1 = combo), `groupId`, `diamondCount`, `giftPictureUrl` |
| `like` | `like` | `likeCount`, `totalLikeCount` |
| `chat` | `chat` | `comment` |
| `follow` / `share` / `subscribe` | idem | — |
| `roomUser` | `viewers` | `viewerCount` |

Em todos: `userId`, `uniqueId`, `nickname`, `profilePictureUrl`, `msgId`, `createTime` (segundos → ms). Campo ausente fica ausente (ex.: sem `diamondCount`, o valor do presente fica vazio).

### Eventos de teste (origem não confirmada)

A documentação do TikFinity não informa como distinguir um evento de teste de um real. Por isso:

- um evento só é **REAL** quando traz `msgId`, `createTime` e `userId` (marcadores de mensagem da transmissão);
- sem eles, é marcado como **origem não confirmada**: nunca entra como REAL, nunca conta no ranking real;
- por padrão esses eventos são **apenas registrados** no histórico ("origem não confirmada (teste?); ignorado");
- para ensaiar com os testes do TikFinity, marque **"Aplicar eventos de origem não confirmada (ex.: testes do TikFinity) como SIMULADOS"** — eles geram itens identificados como SIMULADO.

> Um teste do TikFinity que imite todos os marcadores seria indistinguível de um evento real; nesse caso, não deixe testes ligados durante a transmissão.

### Garantias mantidas

- **Idempotência:** `eventId = tf:<tipo>:<msgId>`; mensagens repetidas são descartadas no servidor e no jogo.
- **Presentes:** normalizados e registrados no histórico como "sem efeito no jogo"; não geram itens, destaques nem ranking.
- **Queda/fechamento do TikFinity:** reconexão com espera progressiva; o silêncio (LIVE parada) não força reconexão.
- **Separação real × simulado:** no modo TIKTOK LIVE só eventos REAL aplicam itens e entram no ranking.
- **Mensagens antigas:** comandos com horário anterior à conexão (reenvio na reconexão) são ignorados.

## Conectar uma conta (conector não oficial)

1. Configure o provedor, conforme as seções acima.
2. Na aba **TikTok LIVE**:
   - informe o `@username` e clique em **Testar conexão**;
   - se o teste passar, clique em **Conectar**.
3. Estados possíveis:
   - Desconectado;
   - Conectando;
   - Aguardando transmissão (o perfil não está ao vivo; verifica de novo a cada 30 s);
   - Conectado;
   - Reconectando (espera de 2, 4, 8… até 60 s, no máximo 8 tentativas);
   - Transmissão encerrada;
   - Erro.
4. Mude o modo para **TIKTOK LIVE**. No modo SIMULAÇÃO, os eventos reais são registrados como ignorados.
5. Na aba **Interações**, confira as configurações dos comandos do chat.
6. Para capturar no TikTok LIVE Studio, use `npm run janela` (janela exclusiva 9:16) ou **Modo live** (esconde os controles). Veja [TRANSMISSAO.md](TRANSMISSAO.md).

## Interações (regras atuais)

O jogo é entretenimento autônomo: a cobra joga sozinha e a partida nunca depende de espectadores, comentários, curtidas, presentes ou do TikFinity. A participação é gratuita e igual para todos.

| Evento | Ação no jogo |
|---|---|
| Comentário `!maçã` (aceita `!maça`, `!maca`, maiúsculas; pode ter texto depois) | +3 maçãs |
| Comentário `!bomba` | +3 bombas |
| Outro comentário | só registrado no histórico |
| Presente | com a chave desligada (padrão): só registrado no histórico ("sem efeito no jogo"); ligada: veja [Presentes (opcional)](#presentes-opcional) |
| Novo seguidor | agradecimento discreto no rodapé ("obrigado por seguir! 💛"), sem recompensa |
| Curtidas | apenas contadas (ranking "Curtidas"), sem metas |
| Compartilhamento / assinatura | só registrados |

Regras dos comandos (`src/integration/ChatCommandProcessor.ts`):

- **Intervalo por espectador:** 1 comando a cada 30 s (pelo `userId`). Tentativas antes disso são ignoradas e não renovam o intervalo.
- **Limite de comandos simultâneos:** no máximo 5 comandos (somando todos) a cada 10 s; o excedente é ignorado.
- **Duplicados:** o mesmo `eventId` nunca é processado duas vezes (no servidor e no jogo).
- **Mensagens antigas:** anteriores ao início da conexão (com 5 s de tolerância) são ignoradas.
- Tudo configurável na aba **Interações** (ativar/desativar, quantidades, intervalo, limite e janela), salvo em `INTERACTIONS_FILE`.

Na tela:

- **Cabeçalho:** só o título. A legenda e a linha de instruções foram retiradas da tela a pedido; divulgue os comandos gratuitos (`!maçã`, `!bomba`) fora do jogo, por exemplo num comentário fixado da LIVE.
- **Rodapé:** destaque de quem usou um comando, agradecimentos a novos seguidores e os últimos comandos.
- **Resultados da rodada:** rankings "Participação no chat" (comandos aceitos) e "Curtidas". Não há ranking de presentes, "maior apoiador" ou valores.

### Presentes (opcional)

Chave **⚙ Config. → Interações → "Presentes geram itens"** (salva no servidor; **desligada por padrão**). Ligada:

| Presente | Efeito por unidade |
|---|---|
| Rosa | +3 🍎 |
| Rosa Vermelha | +30 🍎 |
| Dinossauro | +30 💣 |
| Rosquinha | +90 🍎 |
| Capivara | +90 💣 |
| Coração de Diamante | +300 🍎 |

- **Onde ajustar:** `src/integration/giftRewards.ts` (`GIFT_REWARDS`: nomes aceitos, ids, ação, quantidade, ícone provisório e ordem na tela; `GIFT_PACING`: fila).
- **Reconhecimento:** pelo nome, sem acento e sem maiúsculas (ex.: `Rose`/`Rosa`, `Doughnut`/`Rosquinha`). Nenhum id foi inventado. Se um presente não for reconhecido, a aba **Eventos** mostra `presente não configurado: "<nome>" (id <id>)`; copie o nome ou o id para `giftRewards.ts`.
- **Combos:** 10 rosas = 30 maçãs; só a diferença do acumulado vira itens, e duplicados e fins de combo repetidos não duplicam.
- **Fila de inserção:** os itens entram aos poucos (3 a cada 250 ms) e só com a partida em andamento. Também esperam enquanto houver 60 maçãs ou 12 bombas no tabuleiro, para 300 maçãs ou 90 bombas não travarem o jogo. O contador `⏳ fila` mostra o que falta. Desligar a chave esvazia a fila.
- **Na tela:** a linha dos 6 presentes acima do tabuleiro (ícone oficial recebido pelo TikFinity, guardado no navegador; emoji até lá) e o destaque "enviou N× presente".
- Os comandos do chat continuam iguais e independentes da chave.

### Testar com o TikFinity numa transmissão real

1. Abra o TikFinity Desktop, conecte a conta e inicie a LIVE (pode ser com poucos espectadores).
2. `npm run server` e `npm run dev`; em ⚙ **Config.**: token, provedor **TikFinity**, **Conectar**. A aba **TikTok LIVE** deve mostrar "Conectado" e, após o primeiro evento, "Recebendo eventos da transmissão".
3. Abra a janela de transmissão (`npm run janela`, ou a fonte Navegador do OBS com `http://localhost:5173/?live=1&modo=tiktok`).
4. De outra conta (celular), comente na LIVE:
   - `!maçã` → +3 🍎 no tabuleiro e destaque no rodapé;
   - `!bomba` logo em seguida → **ignorado** (intervalo de 30 s); depois de 30 s → +3 💣;
   - um comentário comum → nada acontece no jogo;
   - siga o perfil → "obrigado por seguir!".
5. Na aba **Eventos** (Esc na janela de transmissão mostra os controles), confira cada linha REAL: `comando … +3 maçãs`, `… ignorado: aguarde o intervalo (N s)`, `seguidor … agradecimento exibido`.
6. Se alguém enviar um presente, ele deve aparecer só no histórico como "sem efeito no jogo", sem item nem destaque.
7. Feche e reabra o TikFinity durante a LIVE: o status passa por "Reconectando" e volta a "Conectado"; comandos antigos não são reaplicados.

## Segurança e privacidade## Segurança e privacidade

- **Credenciais:** ficam só no backend, em variáveis de ambiente. O frontend guarda o token apenas na sessão da aba.
- **Proteção das rotas:** token comparado em tempo constante, checagem de origem e limite de 64 KB no corpo das requisições.
- **WebSocket:** somente leitura; aceita apenas `ping`.
- **Dados recebidos:**
  - todo evento é validado;
  - nomes e comentários são sanitizados (sem caracteres de controle ou de direção de texto, com tamanho limitado) e exibidos apenas como texto;
  - imagens só via `https`;
  - nenhum conteúdo de espectador é executado.
- **Privacidade:** só o necessário é usado (id, @username, nome de exibição e foto). Nada de espectadores é gravado em disco: o histórico e os rankings ficam em memória.

## Custos e limites

- **Custos:** o projeto em si não tem custo. O conector não oficial pode depender de um serviço de assinatura de terceiros, que tem limites de uso e eventualmente plano pago (consulte o provedor).
- **Presentes:** não têm efeito no jogo nem aparecem na tela; o valor informado pelo provedor não é usado em nada.
- **Regras da plataforma:** respeite as regras do TikTok sobre automação, presentes e transmissões. Não use nenhum mecanismo para contornar a moderação.

## Validações que dependem de uma transmissão real

Os testes automatizados usam um provedor simulado e um servidor WebSocket local que imita o TikFinity. **A integração real não está validada** até receber eventos de uma transmissão efetiva. Falta validar numa LIVE real:

**TikFinity**
1. Se os eventos reais trazem `msgId`, `createTime` e `userId` (senão seriam tratados como origem não confirmada) e se os testes do TikFinity chegam sem eles.
2. Se os comentários reais chegam com `comment` íntegro (acentos de "!maçã", emojis) e com `userId` estável por espectador (base do intervalo de 30 s).
3. Se `createTime` chega em segundos ou milissegundos (os dois são aceitos).
4. A frequência de `roomUser` e a reconexão quando o TikFinity é fechado/reaberto durante a LIVE.

**Conector**
1. O formato real dos eventos do conector: campos de presente, combo (`giftType`, `repeatEnd`, `groupId`), foto e `msgId`.
3. Se os eventos históricos são de fato descartados com `processInitialData: false`.
4. A reconexão diante de quedas reais e o fim de transmissão.
5. A contagem de espectadores (`roomUser`) e se as curtidas são atribuídas corretamente a cada espectador.
6. A latência entre o comentário e o item aparecer no tabuleiro.
