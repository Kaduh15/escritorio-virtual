# Escritório Virtual

Um escritório isométrico em pixel art que mostra, em tempo (quase) real, os agentes do
[OpenBot](https://openbot.run) trabalhando. Cada agente ganha uma mesa, caminha pelo
escritório, senta para trabalhar, vai ao lounge ou à copa quando fica ocioso, participa de
reuniões e levanta a mão quando precisa de você.

Feito do zero com **Node.js + TypeScript, React, Vite, Zustand e PixiJS 8**. Toda a arte é
procedural (desenhada em canvas offscreen, sem imagens externas). O app é **observador**:
apenas lê os dados do OpenBot em modo somente-leitura — nunca envia mensagens, nunca altera
o banco e não precisa de conta, chave ou login.

![Escritório Virtual com o time de demonstração: sete agentes na sala de reunião e um no plantão](docs/captura-demo.png)

> Este é um projeto independente e não é afiliado ao OpenBot.

**Página de apresentação:** https://kaduh15.github.io/escritorio-virtual/ (arquivos estáticos em
`public/site/`, publicados pelo workflow `.github/workflows/pages.yml`). Para pré-visualizar localmente:
`python3 -m http.server 4292 --directory public/site`.

## Como rodar

Requisitos: **Node.js 22.13+** (testado com Node 26 no Linux). O OpenBot é opcional — sem ele,
o modo **Demonstração** funciona em qualquer máquina.

```bash
npm install
npm run dev
# abra http://127.0.0.1:5173
```

`npm run dev` sobe a API local em `127.0.0.1:8787` e a interface Vite em `127.0.0.1:5173`
(com proxy de `/api`).

Para a versão de produção (um único processo servindo interface + API):

```bash
npm start        # compila e sobe em http://127.0.0.1:4173
```

Outros comandos:

| Comando | O que faz |
| --- | --- |
| `npm run dev:api` | Só a API (porta 8787) |
| `npm run dev:web` | Só o Vite (porta 5173) |
| `npm run serve` | Só o servidor de produção (requer `npm run build` antes) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Testes unitários (Vitest) |
| `npm run build` | Typecheck + build do front em `dist/` |
| `npm run build:server` | Empacota o servidor em `dist-server/server.mjs` (esbuild) |
| `npm run build:deploy` | `build` + `build:server` (usado no Dockerfile) |

### Variáveis de ambiente

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `OPENBOT_DB_PATH` | Linux `~/.config/OpenBot/openbot.db` · macOS `~/Library/Application Support/OpenBot/openbot.db` · Windows `%APPDATA%\OpenBot\openbot.db` | Caminho do banco SQLite do OpenBot (somente leitura) |
| `OPENBOT_AGENTS_DIR` | `~/OpenBot/Agents` (no Docker: `/openbot/Agents`) | Raiz dos workspaces dos agentes para medir tamanho e obter o nome; caminhos fora dela ou com symlink são ignorados |
| `OPENBOT_POLL_MS` | `1000` | Intervalo de leitura do banco do OpenBot |
| `OFFICE_SOURCE` | `auto` | Fonte padrão ao abrir: `openbot`, `demo` ou `auto` (OpenBot se o banco existir; senão, demonstração) |
| `PORT` | `8787` (dev) / `4173` (`--serve`) | Porta do servidor |
| `HOST` | `127.0.0.1` | Interface de rede (mantenha no loopback) |

Também é possível escolher a fonte pela URL (`?source=openbot` ou `?source=demo`) ou pelo
seletor no topo da barra lateral; a escolha fica salva no navegador.

## Deploy em VPS com Docker

O jeito recomendado de rodar o escritório numa VPS (inclusive ARM64): um container
com interface + servidor empacotados, publicado só em `127.0.0.1` e exposto com HTTPS pela
sua tailnet via Tailscale. Não precisa de Node/npm na VPS — só Docker.

```bash
# na VPS, dentro da pasta do projeto
cp .env.example .env        # ajuste OPENBOT_DATA_DIR se o OpenBot estiver em outro lugar
docker compose up -d --build
sudo tailscale serve --bg --https=8443 http://127.0.0.1:4173
# abra https://<nome-da-vps>.<sua-tailnet>.ts.net:8443/
```

Ou o script que faz tudo (cria `.env`, sobe o container, testa `/api/health` e configura o
Tailscale sem tocar em outras regras existentes):

```bash
./scripts/setup-vps.sh --data-dir /var/lib/openbot/.config/OpenBot
```

**Variáveis de deploy** (`.env`):

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `OPENBOT_DATA_DIR` | `/var/lib/openbot/.config/OpenBot` | Diretório do OpenBot nesta VPS que contém `openbot.db` (+ `-wal`/`-shm`). É o diretório inteiro que entra no container, não só o arquivo, por causa do WAL. Ex.: `/var/lib/openbot/.config/OpenBot` na instalação hosted/systemd; em instalações Docker do OpenBot, aponte para o volume correspondente. |
| `OPENBOT_AGENTS_HOST_DIR` | `/var/lib/openbot/OpenBot/Agents` | Diretório de workspaces dos agentes no host, montado **somente leitura** em `/openbot/Agents` para o painel mostrar nome e tamanho do workspace |
| `OFFICE_PORT` | `4173` | Porta publicada **somente em `127.0.0.1`** no host |
| `OFFICE_SOURCE` | `openbot` | Fonte padrão ao abrir (`openbot` ou `demo`) |
| `OPENBOT_POLL_MS` | `1000` | Intervalo de leitura do banco |

**Atualizar depois de adicionar funcionalidades:**

```bash
git pull
docker compose up -d --build
```

**Replicar em outra VPS:** instale Docker (e Tailscale, se for usar), copie/clone o projeto,
crie o `.env` com o `OPENBOT_DATA_DIR` daquela VPS e rode `docker compose up -d --build` +
`sudo tailscale serve --bg --https=8443 http://127.0.0.1:4173`. A imagem é construída nativa
na arquitetura da VPS (amd64 ou arm64).

**Detalhes e segurança do container:**

- O container roda como root **apenas** para conseguir ler o `openbot.db` (modo `600`, dono
  `openbot` na VPS). O filesystem do container é somente leitura (`read_only: true`, `/tmp` em
  tmpfs) e usa `no-new-privileges`. O código continua abrindo o SQLite com `readOnly: true` e
  nunca escreve no banco.
- A porta fica presa ao loopback do host; quem expõe é o Tailscale serve (HTTPS automático,
  restrito à sua tailnet) ou um proxy seu (Caddy/Nginx com autenticação, se quiser internet
  aberta).
- `docker compose logs -f escritorio` mostra os logs; `curl http://127.0.0.1:4173/api/health`
  mostra o estado e a fonte padrão.

Para gerar localmente o mesmo pacote do container (interface + `server.mjs` empacotado):
`npm run build:deploy` (saída em `dist/` e `dist-server/`).

## O que você vê

- **Escritório isométrico pixel art** com cinco ambientes: open space com **16 mesas em ilhas/pods**
  (mesas frente a frente e em L, corredores e orientações variadas) e vagas extras de pé para
  excedentes sem compartilhar PC; sala de reunião com paredes de vidro, lounge (sofá, poltrona,
  estante), copa (balcão, máquina de café, geladeira, banquetas) e recepção.
- **Agentes animados** com aparência determinística (pele, cabelo e camiseta derivados de
  `avatarSeed` + matiz): andam por pathfinding, sentam-se para digitar, levam café, participam
  de reuniões e mostram balões de status. Uma camada de ambiente dá vida ao escritório:
  digitação e micro-gestos no posto, pausas curtas, conversas entre ociosos e pequenos passeios
  à copa/lounge/recepção com retorno ao posto — sempre só visual, sem mudar o status real, e
  desligada em `prefers-reduced-motion`.
- **Monitores que mudam de estado**: código rolando quando trabalham, tela acesa quando
  disponíveis, tela cinza com barras de pausa quando aguardam você e tela apagada quando
  ausentes.
- **HUD flutuante**: barra lateral com agentes agrupados por estado, busca e filtros
  (todos/trabalhando/bloqueados/não lidas/ociosos), **Central de atenção** priorizada,
  **`Ctrl+K`** para pular direto a um agente, notificações opcionais do navegador (com contagem
  no título da aba), **Timeline** filtrável e **Copiar resumo**, além do cartão do agente
  selecionado com não lidas explícitas, workspace (nome + tamanho), thread, sessão, última
  atividade, tarefa atual, tempo no estado, provedor/modelo, fase, atividades recentes e botão
  **Seguir no escritório**. Tudo é **somente leitura** no OpenBot (sem enviar mensagens ou
  acordar agentes).
- **Personalizar**: painel no HUD para editar identidade, 4 temas, decoração, nomes das salas e
  apelidos/cores dos agentes, com salvar, exportar/importar JSON e restaurar padrão.
- **Estados vazios e de erro amigáveis**: sem agentes no OpenBot, banco ausente ou servidor
  fora do ar, com atalho para a demonstração e para tentar novamente.
- **Navegação**: arraste para mover, roda do mouse para zoom, duplo clique para reenquadrar,
  clique em um agente (no escritório ou na lista) para selecionar.

### Mapa de comportamento

O OpenBot informa uma **fase** (`phase`) e uma **atividade** (`activity`); o escritório traduz
isso em comportamento visual (`src/domain/behavior.ts`):

| Fase no OpenBot | Onde fica | Ação | Balão | Rótulo |
| --- | --- | --- | --- | --- |
| `working` | mesa | digitando | digitação (ou `…` se revisando mensagens) | Trabalhando |
| `blocked` | mesa | parado, esperando | `?` âmbar pulsante | Aguardando você |
| `ready` | mesa | lendo | — (ou `…` com não lidas) | Disponível |
| `idle` | lounge / copa (ou mesa se houver não lidas) | relaxando / café | `zzz` / xícara | Ocioso |
| `restarting` | lounge | relaxando | aviso | Reiniciando |
| `meeting` (demo) | sala de reunião | reunião | — | Em reunião |
| `stopped` | não aparece | — | — | Ausente |

## Fontes de dados

### OpenBot (ao vivo)

O servidor abre o banco SQLite local do OpenBot com `readOnly: true` (Node `node:sqlite`,
`busy_timeout` de conexão) e relê o elenco a cada segundo. Nenhuma escrita é feita; o app não
cria, altera nem apaga tabelas, e não envia credenciais, caminhos de workspace ou conteúdo
bruto de conversas ao navegador.

O schema do OpenBot **não é uma API pública**, então o leitor (`src/server/openbotReader.ts`)
detecta tabelas e colunas opcionais antes de usar e degrada com elegância quando algo muda:

- **Elenco**: `projection_agents` (`agent_id`, `thread_id`, `sort_order`, `agent_json`).
- **Fase** (mesma prioridade do OpenBot):
  1. `blocked` — existe linha não respondida em `agent_waits`;
  2. `restarting` — atividade `%restart%` recente em `projection_thread_activities`;
  3. `working` — turno ativo em `projection_threads` ou atividade (uso/turno/entrega) nos
     últimos 90 s;
  4. `ready` — sessão ativa e fresca (≤ 10 min) ou tráfego nos últimos 30 min;
  5. `idle` — existe sessão, mas sem evidência recente;
  6. `stopped` — nenhuma sessão.
- **Atividade**: maior peso entre `waiting` (100), `unread` (80), `responded` (60) e
  `working` (20). Não lidas são contadas comparando o ordinal das mensagens com o cursor em
  `projection_thread_reads` (o cursor é localizado pelo `member_id` real do usuário na thread,
  não pelo id do agente), contando apenas respostas visíveis do agente após o cursor e
  ignorando mensagens internas (`thought`, `commentary`, `system`, `tool`, etc.).
- **Tarefa e thread**: título mais recente em `projection_agent_threads` e título da thread
  principal em `projection_threads`.
- **Workspace**: nome da pasta + tamanho em disco medido com segurança dentro de
  `OPENBOT_AGENTS_DIR` (padrão `~/OpenBot/Agents`; sem seguir symlinks, com cache de 60 s).
  Apenas o nome da pasta (basename) e o total em bytes chegam à interface — nunca o caminho
  absoluto.
- **Campos extras**: `threadTitle`, `sessionState` e `lastActivityAt` (última evidência
  observada) acompanham o agente no snapshot.

Se o banco sumir, for substituído ou ficar ilegível, o elenco é limpo (os agentes não ficam
“fantasma”) e a interface mostra um aviso com opção de tentar de novo ou abrir a demonstração.

### Demonstração

Um time fictício de 8 agentes (Ana, Bruno, Carla, Diego, Elisa, Fábio, Gabi e Hugo) com um
expediente roteirizado de 56 ticks (~90 s com ticks de 1,6 s): trabalho, pedidos de aprovação,
pausas no lounge/copa, uma reunião com 7 participantes (começa ~22 s após conectar e dura
~22 s), mensagens novas e tarefas concluídas. Usa exatamente o mesmo contrato de dados da
fonte real.

## Arquitetura

```text
OpenBot (app desktop) ──escreve──▶ openbot.db (SQLite, WAL)
                                        │  leitura somente-leitura + polling 1 s
                                        ▼
                              servidor Node (src/server)
                              ├── openbotSource.ts  → normaliza e compara estados
                              ├── demoSource.ts     → expediente roteirizado
                              └── main.ts           → GET /api/sources, /api/health
                                                       GET /api/stream (SSE)
                                        │  ServerMessage (snapshot / agent / remove / event / error)
                                        ▼
                              navegador (src/client)
                              ├── store.ts (Zustand + EventSource)
                              ├── App.tsx + components/ (HUD em React)
                              └── office/ (PixiJS: cena isométrica, personagens, câmera)
```

Pastas principais:

```text
src/
  shared/types.ts          contrato entre servidor e navegador
  domain/behavior.ts       fase/atividade → comportamento visual (função pura)
  server/
    source.ts              base comum das fontes (elenco, eventos, assinantes)
    demoSource.ts          time fictício roteirizado
    openbotReader.ts       leitura tolerante do SQLite do OpenBot
    openbotSource.ts       polling + diffs + eventos ao vivo
    workspace.ts           medição segura do workspace
    main.ts                HTTP, SSE, arquivos estáticos (--serve)
  client/
    store.ts               estado global + conexão SSE
    App.tsx, components/   HUD (sidebar, cartão, ticker, estados, seletor)
    styles.css             tema visual
    office/
      layout.ts            planta em pods, móveis, vagas, overflow, A* (módulo puro)
      ambient.ts           agenda pura de vida/interação visual dos agentes
      visualConfig.ts      paletas de tema/decoração e helpers de diff da config
      pixel.ts             helpers de canvas/pixel art e caixas isométricas
      backdrop.ts          piso, tapetes, paredes, janelas, letreiros
      sprites.ts           móveis, monitores, plantas, balões, personagens, vidro
      OfficeScene.ts       cena Pixi: entidades, movimento, câmera, seleção, ambiente
      OfficeCanvas.tsx     componente React que monta a cena
tests/                     testes unitários (Vitest)
```

### API local

| Rota | Descrição |
| --- | --- |
| `GET /api/health` | `{ ok: true, sources, defaultSource, static }` |
| `GET /api/sources` | Fontes disponíveis, detalhe de cada uma e fonte padrão |
| `GET/HEAD/PUT /api/config` | Configuração de personalização (ler/gravar; ver seção abaixo) |
| `GET /api/stream?source=openbot\|demo` | SSE: primeiro `snapshot`; depois `agent`, `remove`, `event`, `error` |

No modo de desenvolvimento a API roda em `127.0.0.1:8787`; com `--serve` (produção), o mesmo
processo serve `dist/` e a API em `127.0.0.1:4173`.

### Personalização (API e persistência)

A personalização do escritório (identidade, tema, decoração, letreiros das salas e
apelidos/matiz dos agentes) é exposta pela API local e persistida em JSON:

- `GET /api/config` (e `HEAD`) — devolve `{ config }` já normalizado (padrões se o arquivo
  ainda não existir ou estiver inválido).
- `PUT /api/config` — recebe JSON (`Content-Type: application/json`, corpo de até **32 KB**),
  valida (versão `1`, enums e limites; veja `src/shared/officeConfig.ts`), grava de forma atômica
  e devolve `200 { config }`. Erros: `400` JSON inválido ou `{ error: 'Configuração inválida.', issues }`,
  `413` corpo grande demais, `415` Content-Type incorreto e `500` falha de gravação. Campos
  desconhecidos são descartados e campos ausentes usam os padrões.

O arquivo fica em `office-config.json` dentro do diretório definido por `OFFICE_CONFIG_DIR`
(padrão local: `data/office-config.json`, ignorado pelo git; no Docker Compose: `/config`,
volume nomeado `escritorio-config`). A interface é o painel **Personalizar** no HUD, com
salvar, exportar/importar JSON e restaurar padrão.

```bash
curl http://127.0.0.1:4173/api/config
curl -X PUT http://127.0.0.1:4173/api/config \
  -H 'Content-Type: application/json' \
  -d '{"appearance":{"theme":"dusk"},"identity":{"name":"Meu Escritório"}}'
```

## Privacidade e segurança

- **Somente leitura**: o banco do OpenBot é aberto com `readOnly: true` e nunca é criado,
  alterado ou apagado.
- **Só localhost por padrão**: o servidor escuta em `127.0.0.1`; não há autenticação porque não
  há exposição de rede por padrão. Se você mudar `HOST` para expor na rede, proteja com proxy
  reverso/autenticação.
- **Dados mínimos**: a interface recebe apenas nome, cargo, fase, atividade resumida, tarefa
  atual, contagem de não lidas, bytes do workspace, provedor/modelo, semente/matiz do avatar e
  timestamps. Caminhos de workspace, credenciais, tokens, prompts e conteúdo de conversas não
  saem do servidor.
- **Sanitização**: textos são normalizados (uma linha, limite de tamanho, sem caracteres de
  controle, bidirecionais ou de largura zero) e a semente do avatar é validada.
- **Mensagens do OpenBot**: o estado é derivado dos dados projetados, não de execução de
  comandos. O aplicativo não escreve no OpenBot nem controla agentes nesta versão.

## Testes

`npm test` roda a suíte Vitest (192 testes em 14 arquivos):

- `tests/behavior.test.ts` — mapeamento fase/atividade → comportamento visual, textos e formatação.
- `tests/openbotReader.test.ts` — leitura do SQLite do OpenBot em bancos de teste: fases, atividades,
  não lidas, linha corrompida, schema mínimo, sanitização de semente e remoção de caracteres de controle.
- `tests/openbotSource.test.ts` — diffs, eventos, banco ausente, inválido, removido ou substituído,
  e garantia de que o caminho do arquivo não vaza para a interface.
- `tests/demoSource.test.ts` — expediente roteirizado: estados iniciais, reunião sincronizada,
  eventos emitidos e ciclo fechado.
- `tests/layout.test.ts` — planta, assentos, pathfinding entre todos os pontos, vão de porta e
  bloqueio das paredes de vidro.

## Limitações conhecidas

- O estado `meeting` só é produzido pela fonte de demonstração; o leitor do OpenBot deriva as
  mesmas fases que o app do OpenBot expõe (`working`, `ready`, `blocked`, `restarting`, `idle`,
  `stopped`).
- O schema do banco do OpenBot pode mudar entre versões; o leitor foi feito para degradar, mas
  revisões futuras podem ser necessárias.
- A contagem de não lidas depende do cursor em `projection_thread_reads`; se o OpenBot mudar
  essa representação, o número pode ficar zerado até o leitor ser atualizado.
- O OpenBot não expõe eventos em tempo real para este app; a atualização é por polling do
  banco (1 s por padrão), então há um pequeno atraso entre a mudança real e a animação.
- Personagens além da capacidade de mesas (9) ou cadeiras da reunião (8) compartilham espaços
  de forma simples (ficam próximos), sem criar novos móveis.
- O modo ao vivo precisa que o OpenBot já tenha pelo menos um agente criado; caso contrário o
  escritório aparece vazio com um convite para ver a demonstração.
