# Integração TikTok LIVE (Fase 2)

## Situação do acesso à plataforma

| Opção | Situação |
|---|---|
| **API oficial do TikTok** para eventos de LIVE (presentes, curtidas, comentários) | Até onde foi possível verificar, não há uma API pública aberta a desenvolvedores em geral; o acesso existe em programas restritos a parceiros. **Confirme no TikTok for Developers antes de transmitir.** |
| **`tiktok-live-connector`** (npm, v2.5.0) | **Não oficial.** Lê o protocolo interno de LIVE e usa um serviço de assinatura de terceiros (dependência `tiktok-live-api-sdk`). Licença **AGPL-3.0-only**: se o software for distribuído ou oferecido como serviço, o código combinado precisa ser aberto. Pode conflitar com os Termos do TikTok (coleta automatizada) e parar de funcionar a qualquer mudança da plataforma. |

Por isso a biblioteca **não é instalada** pelo projeto. A integração foi feita com um provedor plugável:

- `LIVE_PROVIDER=none` (padrão): o jogo funciona no modo simulação.
- `LIVE_PROVIDER=connector`: ativa o adaptador opcional. Instale a biblioteca à parte, por sua conta e risco: `npm install tiktok-live-connector`.
- Quando houver acesso oficial, basta criar outro provedor (implementando `server/providers/LiveProvider.ts`); o resto não muda.

O sistema nunca pede senha do TikTok, não usa cookies de sessão e não tenta contornar autenticação. Usa apenas o @username público da transmissão.

## Arquitetura

```
TikTok LIVE ──(provedor)──► server/ (Node, local)
                              TikTokLiveService: estados, reconexão, saúde,
                                                 deduplicação por eventId
                              GiftMappingStore:  cadastro de presentes (JSON)
                              REST /api/* (token)   WebSocket /live (somente leitura)
                                         │
                         Vite (proxy /api e /live)
                                         ▼
src/ (jogo, navegador)
  WebSocketLiveSource: 1 socket, reconexão progressiva, ping/pong, validação
  LiveController: modos SIMULAÇÃO × TIKTOK LIVE, histórico, rankings, destaques
  GiftEventProcessor: idempotência, combos, mapeamento → ADD_APPLES/ADD_BOMBS
  GameEngine: os presentes entram pela fila de itens já existente (origem GIFT)
```

- **Falhas não param o jogo:** se o servidor, o provedor ou a rede falharem, a partida continua autônoma; só deixam de chegar presentes.
- **Inteligência da cobra intocada:** a IA não sabe quantos presentes chegaram, nem o valor deles.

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
| `LIVE_PROVIDER` | `none` | `none` ou `connector` |
| `TIKTOK_SIGN_API_KEY` | vazio | chave do serviço de assinatura, se o conector exigir |
| `GIFT_MAPPING_FILE` | `server/data/gift-mapping.local.json` | cadastro de presentes (fora do git) |

## Conectar uma conta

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
5. Na aba **Presentes**:
   - clique em **Atualizar catálogo** para carregar os presentes reais da sala;
   - vincule cada referência a um presente do catálogo, revise e ative;
   - clique em **Salvar**.
6. Para capturar no OBS ou no TikTok LIVE Studio, use **📺 Modo live** (que esconde os controles) ou abra `http://localhost:5173/?live=1`, como captura de janela ou fonte de navegador.

## Presentes

- A tabela inicial (Rosa 3🍎, Rosa vermelha 30🍎, Dinossauro 30💣, Donut 90🍎, Capivara 90💣, Presente especial 300🍎) está cadastrada **sem identificadores**: nenhum ID foi inventado.
- Ao atualizar o catálogo, o sistema sugere vínculos por nome exato, por exemplo "Rose" ou "Donut". A sugestão fica **inativa** até você revisar e ativar.
- Só é possível vincular IDs que existem no catálogo da sala.
- Presentes não mapeados ou inativos aparecem no histórico e **não geram itens**.
- **Combos (streaks):** o provedor reenvia a quantidade acumulada. O processador gera só a diferença em relação à última quantidade vista. O fim do combo, as repetições e as reconexões não duplicam nada. Também existe o modo `streakMode: 'onEnd'`, em que os itens só são gerados no fim do combo.
- **Eventos históricos:** o conector é configurado para não processar os dados iniciais (`processInitialData: false`). Além disso, eventos anteriores ao início da sessão são ignorados.

## Segurança e privacidade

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
- **Valores dos presentes:** chegam na unidade informada pelo provedor (diamantes); eles não são convertidos em dinheiro.
- **Imagens dos presentes:** vêm do CDN do TikTok. Confirme se você tem permissão para exibi-las na sua transmissão.
- **Regras da plataforma:** respeite as regras do TikTok sobre automação, presentes e transmissões.

## Validações que dependem de uma transmissão real

Os testes automatizados usam um provedor simulado. Ainda falta validar numa LIVE real:

1. O formato real dos eventos do conector: campos de presente, combo (`giftType`, `repeatEnd`, `groupId`), foto e `msgId`.
2. O catálogo real (`fetchAvailableGifts`): IDs, nomes, imagens e valores.
3. Se os eventos históricos são de fato descartados com `processInitialData: false`.
4. A reconexão diante de quedas reais e o fim de transmissão.
5. A contagem de espectadores (`roomUser`) e se as curtidas são atribuídas corretamente a cada espectador.
6. A latência entre o presente e o item aparecer no tabuleiro.
