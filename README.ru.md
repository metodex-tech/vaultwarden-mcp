# vaultwarden-mcp

[![CI](https://github.com/metodex-tech/vaultwarden-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/metodex-tech/vaultwarden-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](package.json)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%7C%20Streamable%20HTTP-6f42c1)](https://modelcontextprotocol.io)
[![Container](https://img.shields.io/badge/ghcr.io-vaultwarden--mcp-2496ED?logo=docker&logoColor=white)](https://github.com/metodex-tech/vaultwarden-mcp/pkgs/container/vaultwarden-mcp)

**Дайте ИИ-агентам пользоваться секретами из Vaultwarden / Bitwarden — не отдавая им сам сейф.**

`vaultwarden-mcp` — self-hosted сервер [Model Context Protocol](https://modelcontextprotocol.io), который подключает любой MCP-клиент (GitHub Copilot, Claude Desktop / Claude Code, Cursor, VS Code, Codex, коннекторы ChatGPT и Claude.ai…) к хранилищу Vaultwarden или Bitwarden через политику **«всё запрещено по умолчанию»**. Агент видит названия записей, читает только явно разрешённые поля и — главное — **может использовать секрет в HTTP-запросе, ни разу не увидев его значение**.

[English version](README.md)

---

## Содержание

- [Зачем](#зачем)
- [Возможности](#возможности)
- [Как это устроено](#как-это-устроено)
- [Быстрый старт](#быстрый-старт)
- [Подключение клиентов](#подключение-клиентов)
- [Инструменты](#инструменты)
- [Политика](#политика)
- [Настройка](#настройка)
- [Модель безопасности](#модель-безопасности)
- [Сравнение](#сравнение-с-bitwardenmcp-server)
- [Планы](#планы)
- [Участие](#участие) · [Уязвимости](#сообщить-об-уязвимости) · [Лицензия](#лицензия)

## Зачем

Агентам всё чаще нужны учётные данные: API-токен, пароль к базе для миграции, ключ для деплоя. Обычные варианты плохи: вставить секрет в чат (и он навсегда останется в истории) или дать агенту доступ ко всему сейфу (и одна prompt-инъекция отделяет вас от утечки всего).

`vaultwarden-mcp` стоит посередине:

- **По умолчанию ничего не читается.** Вы разрешаете отдельные поля отдельных записей.
- **Секретом можно пользоваться, не раскрывая его.** `use_secret` подставляет значение в исходящий HTTPS-запрос на заранее разрешённый URL и маскирует его в ответе. Модель видит только ответ API.
- **Человек может оставаться в контуре.** Любое чтение или использование может требовать подтверждения через MCP elicitation.
- **Всё журналируется** — без значений секретов.

## Возможности

| | |
|---|---|
| 🔒 **Запрет по умолчанию** | Allowlist по записи и полю; файл перечитывается при каждом вызове — изменения применяются сразу. |
| 🕶️ **`use_secret`** | Подстановка секрета в HTTP-запрос (URL, заголовок или тело) только к разрешённым префиксам URL и методам; ответ маскируется (в открытом виде, URL-encoded, base64, JSON-escaped). |
| ✋ **Подтверждение человеком** | `approval: "always"` для инструмента или конкретного секрета через MCP elicitation. Если клиент не умеет спрашивать — отказ. |
| ⏳ **Ограничения грантов** | `expiresAt` и `maxUses` для каждого гранта `use_secret`. |
| 🧾 **Аудит** | JSON-строки (инструмент, id записи, поле, origin/path, результат, пользователь) в stderr и при желании в файл — без значений. |
| 🔌 **Два транспорта** | stdio для локальных клиентов; Streamable HTTP для удалённых. |
| 🪪 **Аутентификация HTTP** | Статический bearer-токен или OAuth 2.1 через любой OIDC-провайдер (Authentik, Keycloak, Auth0, Entra ID…) с protected-resource metadata. |
| 👥 **Многопользовательский режим** | С OIDC у каждого пользователя свой сейф, сессия, политика и состояние Bitwarden CLI. *Экспериментально.* |
| 📦 **Легко запустить** | Из git-клона с Node.js, Docker-образ (Bitwarden CLI внутри), `docker compose` или forced command по SSH. |
| 🧰 **CLI для настройки** | `init` готовит каталог данных; `config <client>` печатает готовый конфиг клиента. |

## Как это устроено

```mermaid
flowchart LR
    subgraph Clients["MCP-клиенты"]
        A1["Copilot / Claude Code / Cursor<br/>(локально, stdio)"]
        A2["Коннекторы ChatGPT / Claude.ai<br/>(удалённо, HTTP + OAuth)"]
    end

    subgraph Server["vaultwarden-mcp"]
        T["Транспорт<br/>stdio · Streamable HTTP"]
        AU["Аутентификация<br/>bearer-токен · OIDC JWT"]
        P["Политика<br/>deny by default · подтверждение · TTL · лимит"]
        U["use_secret<br/>подстановка → запрос → маскирование"]
        L["Аудит<br/>(без значений)"]
    end

    IdP["OIDC-провайдер<br/>(например, Authentik)"]
    BW["Bitwarden CLI (bw)<br/>разблокированная сессия"]
    VW[("Vaultwarden /<br/>Bitwarden")]
    API["Разрешённый API<br/>https://api.example.com/v1/"]

    A1 --> T
    A2 --> T
    T --> AU --> P
    AU -. "проверка JWT (JWKS)" .-> IdP
    P --> BW --> VW
    P --> U --> API
    P --> L
    U --> L
```

Сервер работает через официальный [Bitwarden CLI](https://bitwarden.com/help/cli/) (`bw`) с заранее полученным ключом сессии. Мастер-пароль никогда не попадает в процесс сервера: вы один раз разблокируете сейф, сохраняете ключ сессии в файл (или systemd credential), а сервер читает его при каждом вызове.

## Быстрый старт

Нужно: аккаунт Vaultwarden или Bitwarden, [персональный API-ключ](https://bitwarden.com/help/personal-api-key/) (в Vaultwarden: *Settings → Security → Keys*), `git` и либо Node.js ≥ 20 + `bw` (`npm i -g @bitwarden/cli`), либо Docker.

> [!NOTE]
> **Пока не опубликовано.** npm-пакета и публичного образа в GHCR ещё нет, поэтому `npx vaultwarden-mcp` и `docker pull ghcr.io/...` не работают. Ставьте из исходников (ниже) или соберите образ локально. После публикации `node /path/to/vaultwarden-mcp/src/cli.js` превращается в `npx -y vaultwarden-mcp`, `--launch node` — в `--launch npx`, а `vaultwarden-mcp:local` — в `ghcr.io/metodex-tech/vaultwarden-mcp:latest`.

### Вариант A — локально из исходников (stdio)

```bash
git clone https://github.com/metodex-tech/vaultwarden-mcp && cd vaultwarden-mcp
npm ci --omit=dev
node src/cli.js init               # создаёт ~/.config/vaultwarden-mcp и печатает шаги для вашей ОС
```

`init` выводит точные команды для вашей ОС. В Linux/macOS по сути это:

```bash
export BITWARDENCLI_APPDATA_DIR=~/.config/vaultwarden-mcp/bw
bw config server https://vault.example.com
bw login --apikey
bw unlock --raw > ~/.config/vaultwarden-mcp/session && chmod 600 ~/.config/vaultwarden-mcp/session
```

В Windows PowerShell сохраняйте ключ так: `bw unlock --raw | Set-Content -NoNewline -Encoding ascii "$HOME\.config\vaultwarden-mcp\session"` (обычный `>` в PowerShell 5.1 пишет UTF-16; сервер понимает и это, но ASCII надёжнее).

Затем разрешите нужные поля в `~/.config/vaultwarden-mcp/policy.json` (см. [Политика](#политика) и [Где взять id записей](#где-взять-id-записей)) и получите конфиг для своего клиента:

```bash
node src/cli.js config claude-desktop --data-dir ~/.config/vaultwarden-mcp
```

Из клона `config` по умолчанию использует `--launch node`: клиент запускает `node /path/to/vaultwarden-mcp/src/cli.js serve`. Не перемещайте клон (или укажите `--repo DIR`). При желании `npm install -g .` добавит команду `vaultwarden-mcp` в `PATH`.

### Вариант B — локально через Docker (stdio)

Тот же каталог данных, но `bw` работает внутри образа — ставить ничего, кроме Docker и git, не нужно:

```bash
git clone https://github.com/metodex-tech/vaultwarden-mcp && cd vaultwarden-mcp
docker build -t vaultwarden-mcp:local .

docker run --rm -it -v ~/.config/vaultwarden-mcp:/data -e BITWARDENCLI_APPDATA_DIR=/data/bw \
  --entrypoint sh vaultwarden-mcp:local -c \
  'bw config server https://vault.example.com && bw login --apikey && bw unlock --raw > /data/session'

docker run --rm vaultwarden-mcp:local config cursor --launch docker --data-dir ~/.config/vaultwarden-mcp
```

Файл `~/.config/vaultwarden-mcp/policy.json` создайте сами (за основу возьмите [examples/policy.example.json](examples/policy.example.json)) или через `node src/cli.js init`, если есть Node.js. Сгенерированный конфиг запускает `docker run -i --rm ... vaultwarden-mcp:local`; другой тег — через `--image`.

### Вариант C — удалённый сервер по HTTP (docker compose)

Для коннекторов ChatGPT / Claude.ai или общего командного сервера:

```bash
git clone https://github.com/metodex-tech/vaultwarden-mcp && cd vaultwarden-mcp
cp .env.example .env               # выберите VW_AUTH=token или oidc, задайте VW_PUBLIC_URL
mkdir -p data && sudo chown 1000:1000 data
docker compose build               # собирает vaultwarden-mcp:local из этого клона
docker compose run --rm --entrypoint bw vaultwarden-mcp config server https://vault.example.com
docker compose run --rm --entrypoint bw vaultwarden-mcp login --apikey
docker compose run --rm --entrypoint sh vaultwarden-mcp -c 'bw unlock --raw > /data/session'
docker compose up -d
curl -s http://127.0.0.1:3000/healthz
```

Перед портом 3000 поставьте reverse proxy с TLS. Подробности, OIDC и многопользовательский режим: [docs/deployment.md](docs/deployment.md), [docs/oidc.md](docs/oidc.md).

> [!WARNING]
> **Режим OIDC / многопользовательский режим — экспериментальный.** Он покрыт unit-тестами, но ещё не проверен в боевом развёртывании. Проверенные на практике варианты: HTTP со статическим bearer-токеном и stdio (локально или через SSH).

### Вариант D — удалённый сервер по SSH (stdio)

HTTP вообще не открывается: клиент запускает `ssh`, а forced command в `authorized_keys` стартует сервер внутри постоянно работающего контейнера через `docker exec`. Это самый закрытый удалённый вариант, и он работает с любым stdio-клиентом. См. [docs/deployment.md#ssh-stdio](docs/deployment.md#ssh-stdio).

```bash
node src/cli.js config copilot --launch ssh --ssh-target mcp@vault-host.example.com
```

### Где взять id записей

Политика ссылается на записи по id. Три способа их узнать:

- Попросите агента вызвать **`list_item_metadata`** — он вернёт `id`, `name` и `type` всех записей (без значений); работает и со стартовой политикой «всё запрещено».
- Через Bitwarden CLI: `bw list items --search github --session "$(cat ~/.config/vaultwarden-mcp/session)" | jq -r '.[] | .id + "  " + .name'` (с `BITWARDENCLI_APPDATA_DIR`, как выше).
- Откройте запись в веб-интерфейсе сейфа: в URL есть `itemId=<id>`.

Новые записи появляются после очередного `bw sync`; сервер делает его сам (см. `VW_SYNC_INTERVAL`).

### Рецепт: дать агенту API-ключ, не раскрывая его

1. Сохраните ключ в записи сейфа, например как пароль login-записи, и узнайте её id.
2. Добавьте правило `use` (не `items`, чтобы `get_secret` оставался запрещён):

   ```json
   {
     "items": {},
     "use": {
       "<item-id>": {
         "password": {
           "http": { "allowedUrls": ["https://api.example.com/v1/"], "methods": ["GET"] },
           "approval": "never",
           "maxUses": 100,
           "expiresAt": "2026-12-31T23:59:59Z"
         }
       }
     }
   }
   ```

3. Скажите агенту: *«Вызови `use_secret` с id `<item-id>`, полем `password` и подставь `{{secret}}` туда, где нужен ключ»*, например `"headers": { "Authorization": "Bearer {{secret}}" }`. Агент получит ответ API с замаскированным ключом; прочитать ключ или отправить его куда-то ещё он не может. Задайте `VW_STATE_DIR`, чтобы `maxUses` переживал перезапуски.

Если хотите подтверждать каждый вызов, используйте `"approval": "always"` — но учтите замечание про автопилот в разделе [Политика](#политика).

## Подключение клиентов

`config <client>` (из клона — `node src/cli.js config ...`) печатает фрагмент конфига и подсказывает, куда его положить. Клиенты: `copilot`, `claude-desktop`, `claude-code`, `cursor`, `vscode`, `codex`, `generic`. Способы запуска: `--launch node|npx|docker|ssh|http` (`npx` — только после публикации npm-пакета).

В примерах ниже `/path/to/vaultwarden-mcp` — ваш клон; после публикации замените `node /path/to/vaultwarden-mcp/src/cli.js serve` на `npx -y vaultwarden-mcp serve`.

<details>
<summary><b>Claude Desktop / Cursor / Copilot CLI</b> (JSON <code>mcpServers</code>)</summary>

```json
{
  "mcpServers": {
    "vaultwarden": {
      "command": "node",
      "args": ["/path/to/vaultwarden-mcp/src/cli.js", "serve"],
      "env": {
        "VW_POLICY": "/home/you/.config/vaultwarden-mcp/policy.json",
        "VW_SESSION_FILE": "/home/you/.config/vaultwarden-mcp/session",
        "BITWARDENCLI_APPDATA_DIR": "/home/you/.config/vaultwarden-mcp/bw"
      }
    }
  }
}
```
Claude Desktop: `claude_desktop_config.json`; Cursor: `~/.cursor/mcp.json`; Copilot CLI: `~/.copilot/mcp-config.json`.
</details>

<details>
<summary><b>Claude Code</b></summary>

```bash
claude mcp add vaultwarden \
  -e VW_POLICY=$HOME/.config/vaultwarden-mcp/policy.json \
  -e VW_SESSION_FILE=$HOME/.config/vaultwarden-mcp/session \
  -e BITWARDENCLI_APPDATA_DIR=$HOME/.config/vaultwarden-mcp/bw \
  -- node /path/to/vaultwarden-mcp/src/cli.js serve
```
</details>

<details>
<summary><b>VS Code</b> (<code>.vscode/mcp.json</code>)</summary>

```json
{
  "servers": {
    "vaultwarden": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/vaultwarden-mcp/src/cli.js", "serve"],
      "env": { "VW_POLICY": "${userHome}/.config/vaultwarden-mcp/policy.json",
               "VW_SESSION_FILE": "${userHome}/.config/vaultwarden-mcp/session",
               "BITWARDENCLI_APPDATA_DIR": "${userHome}/.config/vaultwarden-mcp/bw" }
    }
  }
}
```
</details>

<details>
<summary><b>Удалённый HTTP-сервер</b> (любой клиент со Streamable HTTP)</summary>

```json
{
  "mcpServers": {
    "vaultwarden": {
      "type": "http",
      "url": "https://vault-mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer <VW_HTTP_TOKEN>" }
    }
  }
}
```
С OIDC (`--auth oauth`) заголовок не нужен: клиент находит сервер авторизации через `/.well-known/oauth-protected-resource` и проходит OAuth. Для **ChatGPT** и **Claude.ai** добавьте custom connector с URL `https://vault-mcp.example.com/mcp`. Клиенты, умеющие только stdio, могут использовать [`mcp-remote`](https://www.npmjs.com/package/mcp-remote).
</details>

## Инструменты

| Инструмент | Что получает модель | Ограничено |
|---|---|---|
| `vault_status` | Статус (`unlocked`, `locked`, `unauthenticated`) | — |
| `list_item_metadata` | `id`, `name`, `type` всех записей | — (без значений) |
| `get_secret(id, field)` | Значение одного разрешённого поля: `password`, `username`, `totp`, `notes`, `sshPrivateKey`, `sshPublicKey` или пользовательское поле `field:<имя>` | allowlist `items` + `approval.get_secret` |
| `use_secret(id, field, request)` | HTTP-ответ на запрос, где `{{secret}}` заменён значением — **с маскированием** | правило `use`: префиксы URL, методы, `expiresAt`, `maxUses`, подтверждение |

Пример вызова `use_secret` моделью:

```json
{
  "id": "6f0c…",
  "field": "password",
  "request": {
    "method": "GET",
    "url": "https://api.example.com/v1/me",
    "headers": { "Authorization": "Bearer {{secret}}" }
  }
}
```

Если секрет нужен только для вызова API — используйте `use_secret`, а не `get_secret`: значение не попадёт ни в контекст модели, ни в историю, ни в логи клиента.

## Политика

JSON-файл (по умолчанию `/policy/allowlist.json`, задаётся `VW_POLICY`). Нет файла — запрещено всё. Перечитывается при каждом вызове.

```json
{
  "approval": { "get_secret": "always", "use_secret": "never" },
  "items": {
    "2b1e0c9a-0000-4000-8000-000000000001": ["username", "password"]
  },
  "use": {
    "2b1e0c9a-0000-4000-8000-000000000002": {
      "password": {
        "http": {
          "allowedUrls": ["https://api.example.com/v1/"],
          "methods": ["GET", "POST"]
        },
        "maxUses": 50,
        "expiresAt": "2026-12-31T23:59:59Z",
        "approval": "always"
      }
    }
  }
}
```

- `items` — поля, которые можно прочитать через `get_secret`.
- `use` — поля, которые можно использовать через `use_secret`, независимо от `items` (секрет может быть доступен для использования, но не для чтения).
- `approval` — `"never"` или `"always"`; побеждает самая специфичная настройка (грант → инструмент → `VW_APPROVAL`). Неизвестное значение трактуется как `"always"`.

> [!IMPORTANT]
> Подтверждение идёт через MCP elicitation. В автопилотных/неинтерактивных режимах клиенты обычно сразу отменяют elicitation, поэтому там `approval: "always"` фактически означает «запрещено» (`approval_declined`). Для автономных агентов используйте `"never"` вместе с узкими `allowedUrls`, `maxUses` и `expiresAt`. Подробнее: [docs/policy.md](docs/policy.md#approval).

Полный справочник: [docs/policy.md](docs/policy.md) · Пример: [examples/policy.example.json](examples/policy.example.json).

## Настройка

Вся настройка — через переменные окружения (см. [.env.example](.env.example)).

| Переменная | По умолчанию | Описание |
|---|---|---|
| `VW_POLICY` (синоним `VW_ALLOWLIST`) | `/policy/allowlist.json` | Путь к файлу политики |
| `VW_SESSION_FILE` | `$CREDENTIALS_DIRECTORY/bw-session`, если есть | Файл с ключом сессии `bw` (или задайте `BW_SESSION`) |
| `BITWARDENCLI_APPDATA_DIR` | по умолчанию bw | Каталог состояния Bitwarden CLI |
| `BW_CLI_PATH` | `bw` | Путь к Bitwarden CLI |
| `VW_APPROVAL` | `never` | Режим подтверждения по умолчанию (`never` / `always`) |
| `VW_AUDIT_LOG` | — | Дополнительно дописывать аудит (он всегда пишется в stderr) в этот файл |
| `VW_STATE_DIR` | — | Хранить счётчики `maxUses` для `use_secret` в `use-counts.json` в этом каталоге (общие для всех процессов; в многопользовательском режиме — отдельно для каждого пользователя в `users/`). Без неё счётчики живут в памяти |
| `VW_SYNC_INTERVAL` | `300` | Секунды между автоматическими `bw sync` (при `list_item_metadata` и при промахе по id); `0` — отключить |
| `VW_TRANSPORT` | `stdio` | `http` — то же, что `serve --http` |
| `VW_HTTP_HOST` / `VW_HTTP_PORT` | `127.0.0.1` / `3000` | Адрес HTTP-сервера |
| `VW_PUBLIC_URL` | — | Внешний URL, например `https://vault-mcp.example.com` (обязателен для OIDC) |
| `VW_ALLOWED_HOSTS` | хост публичного URL + loopback | Allowlist заголовка `Host` (защита от DNS rebinding) |
| `VW_SESSION_IDLE_SECONDS` | `1800` | Время жизни неактивной MCP-сессии |
| `VW_AUTH` | определяется автоматически | `oidc`, `token` или `none` (`none` — только на loopback) |
| `VW_HTTP_TOKEN` / `VW_HTTP_TOKEN_FILE` | — | Статический bearer-токен (≥ 24 символов) |
| `VW_OIDC_ISSUER` / `VW_OIDC_AUDIENCE` | — | Issuer OIDC и ожидаемый `aud` |
| `VW_OIDC_REQUIRED_SCOPES` | — | Scopes через запятую, обязательные для каждого токена |
| `VW_USERS_DIR` | — | Включает многопользовательский режим: подкаталог на каждого пользователя |
| `VW_ALLOWED_USERS` | все аутентифицированные | Allowlist `sub`, email или username через запятую |

## Модель безопасности

**Что защищаем:** содержимое сейфа — от ИИ-агента, который любопытен, ошибается или подвергся prompt-инъекции, и от всех, кто доберётся до HTTP-эндпоинта.

| Угроза | Защита |
|---|---|
| Prompt-инъекция просит агента выгрузить секреты | Запрет по умолчанию; только разрешённые поля; предпочтение `use_secret`; опциональное подтверждение каждого запроса. |
| Агент отправляет секрет на сервер злоумышленника | Префиксы URL в `use_secret` сравниваются по точному origin и границе сегмента пути (никаких `example.com.evil.net` и `user@host`); только HTTPS; редиректы не выполняются; секрет не может изменить адрес назначения. |
| API возвращает секрет в ответе | Тело ответа, status text и `Location` маскируются в открытом, URL-encoded, base64/base64url и JSON-escaped виде. |
| Неконтролируемое использование | `maxUses`, `expiresAt`, подтверждение; каждый вызов в аудите. |
| Секрет утекает в логи | В аудит пишутся id, поля, origin/path и результат — никогда значения или URL с query string. Ошибки исходящих запросов заменяются общими сообщениями. |
| Доступ к сети без аутентификации | HTTP-сервер не запускается без аутентификации на не-loopback адресе; токен сравнивается за постоянное время; JWT проверяется по JWKS (issuer, audience, срок, scopes); allowlist заголовка Host. |
| Один пользователь читает сейф другого | Отдельные каталоги (сессия, политика, состояние bw); MCP-сессия привязана к создавшему её пользователю. |
| Кража ключа сессии | Храните его в файле `0600` или systemd credential; сервер никогда не видит мастер-пароль. `bw lock` мгновенно отзывает доступ. |

**Вне рамок / ограничения** — обязательно прочтите:

- Поле, разрешённое для `get_secret`, **раскрывается** модели и провайдеру клиента. По возможности используйте `use_secret`.
- Разрешённым API всё равно можно злоупотребить в его пределах (например, `POST` на разрешённый эндпоинт). Ограничивайте префиксы URL и методы максимально узко.
- Маскирование не ловит любые преобразования (хеши, частичное эхо, шифрование).
- Без `VW_STATE_DIR` счётчики `maxUses` хранятся в памяти и сбрасываются при перезапуске процесса (в режиме SSH-stdio — при каждом подключении). Задайте `VW_STATE_DIR`, чтобы сохранять их.
- Тот, кто контролирует хост с сервером и ключом сессии, контролирует и разрешённые секреты.
- Подтверждение зависит от честной реализации elicitation в MCP-клиенте.

О том, как сообщить об уязвимости, — в [SECURITY.md](SECURITY.md).

## Сравнение с `@bitwarden/mcp-server`

| | `vaultwarden-mcp` | [`@bitwarden/mcp-server`](https://github.com/bitwarden/mcp-server) |
|---|---|---|
| Цель | Дать агентам безопасно *использовать* конкретные секреты | Дать агентам *управлять* сейфом (CRUD, администрирование организаций) |
| Доступ по умолчанию | Запрещено всё, allowlist на уровне полей | Весь сейф разблокированного аккаунта |
| Использование секрета без раскрытия | ✅ `use_secret` | ❌ |
| Подтверждение каждого запроса | ✅ elicitation | ❌ |
| TTL / лимит использования гранта | ✅ | ❌ |
| Удалённый HTTP с OAuth / многопользовательский режим | ✅ | только stdio |
| Запись в сейф | ❌ (намеренно) | ✅ |

Они дополняют друг друга: сервер Bitwarden — для администрирования сейфа, этот — для агентов, которым нужно только пользоваться секретами.

## Планы

- [ ] Подтверждение через Telegram / webhook (для клиентов без elicitation)
- [ ] `use_secret` для локальных команд (подстановка в env разрешённой команды)
- [x] Постоянные счётчики использований (`VW_STATE_DIR`)
- [ ] Другие способы разблокировки: Bitwarden Secrets Manager, ключ сессии, запечатанный в TPM
- [ ] Публикация в npm, GHCR и MCP Registry (release-workflow и `server.json` готовы; пока ставьте из исходников)

## Разработка

```bash
npm ci
npm run lint
npm test                       # node --test, использует mock bw (fixtures/mock-bw.js)
BW_CLI_PATH=fixtures/mock-bw.js npm run smoke
```

## Участие

PR приветствуются — см. [CONTRIBUTING.md](CONTRIBUTING.md) (на английском). Изменения, расширяющие то, что видит агент, должны сопровождаться тестами и описанием влияния на модель угроз.

## Сообщить об уязвимости

Не открывайте публичные issue по проблемам безопасности — см. [SECURITY.md](SECURITY.md).

## Лицензия

[MIT](LICENSE) © metodex-tech. Проект не связан с Bitwarden, Inc. и проектом Vaultwarden.
