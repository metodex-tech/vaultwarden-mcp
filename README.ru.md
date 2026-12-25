# <img src="docs/assets/logo.png" alt="" width="48" align="center"> vaultwarden-mcp

[![npm](https://img.shields.io/npm/v/@metodex/vaultwarden-mcp?logo=npm)](https://www.npmjs.com/package/@metodex/vaultwarden-mcp)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-io.github.metodex--tech%2Fvaultwarden--mcp-6f42c1)](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.metodex-tech/vaultwarden-mcp)
[![CI](https://github.com/metodex-tech/vaultwarden-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/metodex-tech/vaultwarden-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](package.json)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%7C%20Streamable%20HTTP-6f42c1)](https://modelcontextprotocol.io)

**Дайте ИИ-агентам пользоваться секретами из Vaultwarden / Bitwarden — не отдавая им сам сейф.**

Self-hosted [MCP](https://modelcontextprotocol.io)-сервер для тех, кто хочет, чтобы ИИ-агент (GitHub Copilot, Claude, Cursor, VS Code, Codex…) работал с учётными данными из Vaultwarden или Bitwarden. По умолчанию ничего не читается: вы разрешаете отдельные поля, а через `use_secret` агент может **вызвать API с секретом, которого он не видит**. Плюс подтверждение каждого запроса, лимиты использований и аудит без значений.

```mermaid
flowchart LR
    A["ИИ-агент"] -- "use_secret(id, field, request)" --> M["vaultwarden-mcp<br/>политика · подтверждение · аудит"]
    M -- "bw get" --> B["Bitwarden CLI"] --> V[("Vaultwarden /<br/>Bitwarden")]
    M -- "запрос с секретом" --> API["Разрешённый API"]
    API -- "ответ" --> M
    M -- "ответ, секрет замаскирован" --> A
```

[English version](README.md)

- [Быстрый старт](#быстрый-старт) · [С нуля: сейфа ещё нет](#с-нуля-сейфа-ещё-нет)
- [Другие способы запуска](#другие-способы-запуска)
- [Рецепт: один API-ключ, который агент не увидит](#рецепт-один-api-ключ-который-агент-не-увидит)
- [Инструменты](#инструменты) · [Политика](#политика)
- [Частые проблемы](#частые-проблемы)
- [Документация](#документация)

## Быстрый старт

Локальная установка из исходников, для одного человека на одном компьютере. Около 10 минут.

> [!NOTE]
> **Удобнее через npm?** Пакет опубликован в npm как [`@metodex/vaultwarden-mcp`](https://www.npmjs.com/package/@metodex/vaultwarden-mcp): `npm install -g @metodex/vaultwarden-mcp` (Windows: `npm.cmd`), затем `vaultwarden-mcp init` вместо `node src/cli.js init` в шагах 3–7 — или без установки: `npx -y @metodex/vaultwarden-mcp init`. Шаги ниже ставят из исходников. Docker-образ **пока не публичный**: соберите его локально ([Другие способы запуска](#другие-способы-запуска)).

**Нужно:** аккаунт Vaultwarden или Bitwarden и его [персональный API-ключ](https://bitwarden.com/help/personal-api-key/) (он есть только в **веб-сейфе** — это сайт вашего сервера, открытый в браузере, например `https://vault.example.com` или `https://vault.bitwarden.com`; в расширении браузера и в приложениях его нет. Путь: *Настройки → Безопасность → вкладка «Ключи» → «Показать API-ключ»*, подробнее — в шаге 4), а также `git` и [Node.js](https://nodejs.org) ≥ 20. **Аккаунта ещё нет?** Начните с раздела [С нуля](#с-нуля-сейфа-ещё-нет).

> **Windows:** выполняйте Windows-команды ниже в **PowerShell** (Windows PowerShell 5.1 или PowerShell 7) — в них используются `$env:`, `$HOME` и `Set-Content`, которые **не работают в cmd.exe**; про Git Bash см. [Частые проблемы](#частые-проблемы). По умолчанию в PowerShell выполнение сценариев отключено (ExecutionPolicy `Restricted`), поэтому голые `npm`, `npx` и установленный через npm `bw` падают с ошибкой *«Невозможно загрузить файл npm.ps1, так как выполнение сценариев отключено в этой системе»*. Пишите `npm.cmd`, `npx.cmd` и `bw.cmd` (как в Windows-командах ниже) или один раз разрешите локальные сценарии: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

**1. Установите Bitwarden CLI**

Linux / macOS:

```bash
npm install -g @bitwarden/cli
bw --version
```

Windows (PowerShell, не cmd.exe):

```powershell
npm.cmd install -g @bitwarden/cli
bw.cmd --version
```

✅ Печатает версию, например `2025.x.x`.

**2. Скачайте сервер**

```bash
git clone https://github.com/metodex-tech/vaultwarden-mcp
cd vaultwarden-mcp
npm ci --omit=dev        # Windows PowerShell: npm.cmd ci --omit=dev
```

✅ В конце `added … packages`. Не удаляйте папку: клиент будет запускать сервер из неё.

**3. Создайте каталог данных**

```bash
node src/cli.js init
```

✅ `✓ Wrote starter policy (deny-all): …/.config/vaultwarden-mcp/policy.json`, а дальше — следующие шаги с **точными командами для вашей ОС**. Каталог данных — `~/.config/vaultwarden-mcp` (Windows: `%USERPROFILE%\.config\vaultwarden-mcp`).

**4. Войдите и разблокируйте** (команды, которые напечатал `init`; здесь — для каталога по умолчанию)

> [!IMPORTANT]
> Выполняйте всё это в **одном окне терминала**. Первая строка задаёт `BITWARDENCLI_APPDATA_DIR` только для этого окна; в новом окне `bw` возьмёт профиль по умолчанию, а он смотрит на bitwarden.com.

Linux / macOS:

```bash
export BITWARDENCLI_APPDATA_DIR=~/.config/vaultwarden-mcp/bw
bw config server https://vault.example.com      # ваш сервер, см. ниже
bw status                                       # проверьте "serverUrl"
bw login --apikey                               # client_id + client_secret
bw unlock --raw > ~/.config/vaultwarden-mcp/session && chmod 600 ~/.config/vaultwarden-mcp/session
```

Windows (PowerShell, не cmd.exe):

```powershell
$env:BITWARDENCLI_APPDATA_DIR = "$HOME\.config\vaultwarden-mcp\bw"
bw.cmd config server https://vault.example.com  # ваш сервер, см. ниже
bw.cmd status                                   # проверьте "serverUrl"
bw.cmd login --apikey                           # client_id + client_secret
bw.cmd unlock --raw | Set-Content -NoNewline -Encoding ascii "$HOME\.config\vaultwarden-mcp\session"
```

Адрес сервера: адрес вашего Vaultwarden или `https://vault.bitwarden.com` / `https://vault.bitwarden.eu` для облака Bitwarden (США / ЕС).

API-ключ (`client_id` + `client_secret`) показывается **только в веб-сейфе**: откройте адрес вашего сервера в браузере. В расширении браузера и в приложениях для компьютера и телефона его нет. Путь: *Настройки → Безопасность → вкладка **«Ключи»** → «Показать API-ключ»* (в английском интерфейсе *Settings → Security → Keys → View API key*). Сайт попросит мастер-пароль (при входе через SSO — тоже). Вы увидите `client_id` вида `user.xxxxxxxx-…` и `client_secret` — длинную случайную строку; `bw login --apikey` спросит оба.

✅ `bw status` показывает `"serverUrl":"https://vault.example.com"` — ваш сервер. Если там `null`, а вы не в облаке Bitwarden US, значит в этом окне не задана `BITWARDENCLI_APPDATA_DIR`: выполните первую строку ещё раз. `bw login` пишет `You are logged in!`; `bw unlock` спрашивает мастер-пароль и ничего не печатает. В файле `session` теперь ключ сессии — мастер-пароль сервер не видит никогда.

**5. Подключите ИИ-клиент**

```bash
node src/cli.js config claude-desktop --data-dir ~/.config/vaultwarden-mcp
```

Вместо `claude-desktop` — `copilot`, `claude-code`, `cursor`, `vscode` или `codex` (в Windows: `--data-dir "$HOME\.config\vaultwarden-mcp"`).

✅ Печатает JSON-фрагмент и файл, куда его вставить. Вставьте и **перезапустите клиент**. Другие клиенты и форматы: [docs/clients.md](docs/clients.md).

**6. Проверьте**

Попросите агента: *«Вызови инструмент `vault_status` сервера vaultwarden»*.

✅ Ответ `{"status":"unlocked"}`. Если нет — см. [Частые проблемы](#частые-проблемы).

**7. Разрешите первый секрет**

Политика запрещает всё: агент видит названия записей, но не значения. Попросите его вызвать **`list_item_metadata`**, чтобы получить id записей (или откройте запись в веб-интерфейсе: в URL есть `itemId=<id>`), и добавьте правило в `policy.json` — для начала подойдёт [рецепт ниже](#рецепт-один-api-ключ-который-агент-не-увидит). Изменения применяются сразу, без перезапуска.

## С нуля: сейфа ещё нет

Нужен Bitwarden-совместимый сервер и аккаунт на нём. Два варианта:

- **Облако Bitwarden** (бесплатного тарифа достаточно): создайте аккаунт на [vault.bitwarden.com](https://vault.bitwarden.com) или [vault.bitwarden.eu](https://vault.bitwarden.eu). Ничего поднимать не нужно; сервер работает с ним через официальный `bw` CLI.
- **Свой Vaultwarden**: один Docker-контейнер, но он обязательно должен быть доступен по **HTTPS**.

Дальше: создайте аккаунт и мастер-пароль, включите двухэтапный вход, добавьте тестовую запись, скопируйте персональный API-ключ (веб-сейф в браузере: *Настройки → Безопасность → Ключи → Показать API-ключ*) и переходите к [быстрому старту](#быстрый-старт). Пошагово и с оговорками: [docs/getting-started-from-scratch.ru.md](docs/getting-started-from-scratch.ru.md).

## Другие способы запуска

| Вариант | Когда | Инструкция |
|---|---|---|
| Локально, Docker | Не хотите ставить Node.js / `bw` на машину | [docs/deployment.md#local-docker](docs/deployment.md#local-docker) |
| Удалённо, через SSH (stdio) | Доступ к сейфу живёт на сервере, HTTP не открывается | [docs/deployment.md#ssh-stdio](docs/deployment.md#ssh-stdio) |
| Удалённо, HTTP + bearer-токен | Общий сервер, клиенты со Streamable HTTP | [docs/deployment.md#http-with-docker-compose](docs/deployment.md#http-with-docker-compose) |
| Удалённо, HTTP + OIDC, несколько пользователей | Коннекторы ChatGPT / Claude.ai, команда. **Экспериментально:** покрыто unit-тестами, в боевом развёртывании не проверено | [docs/oidc.md](docs/oidc.md) |

Поставили из npm, а не из исходников? Используйте `--launch npx` (`npx -y @metodex/vaultwarden-mcp serve`) вместо `node /путь/к/vaultwarden-mcp/src/cli.js`. Когда образ станет публичным, `vaultwarden-mcp:local` можно будет заменить на `ghcr.io/metodex-tech/vaultwarden-mcp:latest`.

## Рецепт: один API-ключ, который агент не увидит

1. Положите ключ в запись сейфа, например паролем login-записи, и узнайте её id.
2. Добавьте правило `use` в `policy.json` (не `items` — тогда `get_secret` остаётся запрещён):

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

3. Скажите агенту: *«Вызови `use_secret` с id `<item-id>`, полем `password` и подставь `{{secret}}` туда, где нужен ключ»*, например `"headers": { "Authorization": "Bearer {{secret}}" }`. Агент получит ответ API с замаскированным ключом; прочитать ключ или отправить его куда-то ещё он не может.

Задайте `VW_STATE_DIR`, чтобы `maxUses` переживал перезапуски. Для подтверждения каждого вызова — `"approval": "always"`, но см. замечание про autopilot в разделе [Политика](#политика).

## Инструменты

| Инструмент | Что получает агент | Ограничено |
|---|---|---|
| `vault_status` | `unlocked`, `locked` или `unauthenticated` | — |
| `list_item_metadata` | `id`, `name`, `type` всех записей | — (без значений) |
| `describe_item_access(id, field)` | Проверка разрешений без чтения значения | Текущая политика |
| `get_secret(id, field)` | Значение одного разрешённого поля (`password`, `username`, `totp`, `notes`, `sshPrivateKey`, `sshPublicKey`, `field:<имя>`) | `items` + подтверждение |
| `use_secret(id, field, request)` | Ответ HTTP-запроса с подставленным `{{secret}}` — замаскированный | `use`: URL, методы, `expiresAt`, `maxUses`, подтверждение |

Предпочитайте `use_secret`: значение не попадает ни в контекст модели, ни в историю чата, ни в логи клиента.

## Политика

JSON-файл (`policy.json` в каталоге данных, путь задаёт `VW_POLICY`), перечитывается при каждом вызове. Нет файла — запрещено всё.

- `items` — поля, которые можно прочитать через `get_secret` (раскрываются модели).
- `use` — поля для `use_secret` (не читаются), привязаны к префиксам URL и методам, с необязательными `maxUses` / `expiresAt`.
- `approval` — `"never"` или `"always"`, для инструмента или отдельного правила.

> [!IMPORTANT]
> Подтверждение — это форма MCP elicitation: выберите **Approve once** и нажмите Accept. В autopilot / неинтерактивных режимах клиенты **автоматически отменяют** такие формы, поэтому `approval: "always"` означает, что все вызовы будут отклонены. Для автономных агентов используйте `"never"` с узкими `allowedUrls`, `maxUses` и `expiresAt`.

Полное описание: [docs/policy.md](docs/policy.md) · Пример: [examples/policy.example.json](examples/policy.example.json).

## Частые проблемы

| Симптом | Что делать |
|---|---|
| `Невозможно загрузить файл npm.ps1, так как выполнение сценариев отключено в этой системе` (Windows) | Политика выполнения PowerShell по умолчанию блокирует `.ps1`-обёртки npm (`npm`, `npx`, установленный через npm `bw`). Пишите `npm.cmd`, `npx.cmd`, `bw.cmd` или один раз выполните `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. MCP-клиенты запускают сервер напрямую, на конфиги клиентов это не влияет. |
| `"$env:BITWARDENCLI_APPDATA_DIR" не является внутренней или внешней командой…`, `"Set-Content" не является…` (Windows) | Вы в **cmd.exe**, а Windows-команды написаны для PowerShell. Откройте PowerShell или перепишите: `set BITWARDENCLI_APPDATA_DIR=%USERPROFILE%\.config\vaultwarden-mcp\bw`, `bw unlock --raw > "%USERPROFILE%\.config\vaultwarden-mcp\session"` (cmd пишет обычный ASCII, это нормально). |
| `Лексема "&&" не является допустимым разделителем операторов` / не работают переносы с `\` (Windows) | В Windows PowerShell 5.1 нет `&&` (в PowerShell 7 есть) — используйте `;` или отдельные строки. Перенос строки: `\` в bash, `` ` `` в PowerShell, `^` в cmd — не вставляйте многострочные bash-команды в PowerShell. `chmod` в Windows нет, пропустите его. |
| Файлы, записанные через `>` в PowerShell 5.1 | `>` / `Out-File` пишут UTF-16 с BOM (PowerShell 7 — UTF-8). Сервер читает `session` и `policy.json` в UTF-16 и UTF-8 с BOM, но другие инструменты могут их не прочитать — лучше `Set-Content -Encoding ascii` или редактор. |
| Git Bash в Windows | Команды для Linux/macOS работают, но `~` — это `/c/Users/you`, а конфигам клиентов нужны Windows-пути: передайте в `config` `--data-dir "$(cygpath -w ~/.config/vaultwarden-mcp)"` и пишите в JSON `C:\\Users\\you\\…`. `chmod 600` на NTFS ни на что не влияет. Проверенный путь — PowerShell. |
| Не могу найти «Показать API-ключ» (*View API key*) | Скорее всего, вы ищете в расширении браузера или в приложении для компьютера. Ключ есть только в **веб-сейфе**: откройте адрес вашего сервера в браузере, затем *Настройки → Безопасность → Ключи* (последняя вкладка) → *Показать API-ключ*. |
| `bw login` → `SSO sign-in is required` | Сначала `bw status`: если `serverUrl` — не ваш сервер, `bw` обращается к другому (см. следующую строку). Если ваш — аккаунт состоит в организации, где обязателен SSO: войдите по API-ключу (`bw login --apikey` работает и в этом случае) или через `bw login --sso`. |
| `You are not logged in` сразу после входа, или `bw status` показывает `"serverUrl": null` | В **этом** окне терминала не задана `BITWARDENCLI_APPDATA_DIR`, и `bw` использует профиль по умолчанию (bitwarden.com). Задайте её снова в том же окне (шаг 4, первая строка), проверьте `bw status`, затем войдите и разблокируйте в этом же окне. |
| `vault_status` → `locked` | Файла сессии нет, он пустой или устарел. Повторите строку `bw unlock` из шага 4; файл перечитывается при каждом вызове, перезапуск не нужен. |
| `vault_status` → `unauthenticated` | `bw` не залогинен для этого каталога. Проверьте, что `BITWARDENCLI_APPDATA_DIR` в конфиге клиента указывает на `<каталог данных>/bw`, и повторите шаг 4. |
| `Decryption failed` / `cli_failed` при чтении | Ключ сессии не соответствует локальному состоянию `bw` (разблокировали с другим `BITWARDENCLI_APPDATA_DIR` или после смены пароля / ключа). Разблокируйте заново с правильным каталогом; если не помогло — `bw logout` и снова шаг 4. |
| `not_allowed` | Записи/поля нет в политике. Проверьте id и имя поля (пользовательские поля — `field:<имя>`). |
| Новая запись сейфа не находится | Сервер сам делает `bw sync` (`VW_SYNC_INTERVAL`, по умолчанию 300 с); подождите или выполните `bw sync` вручную. |
| `approval_declined`, хотя никто не спрашивал | Клиент в autopilot / неинтерактивном режиме и автоматически отменяет подтверждения. Используйте `approval: "never"` с узкими лимитами или интерактивный режим. |
| `approval_unavailable` | Клиент не поддерживает elicitation. Варианты те же. |
| Инструменты пропали после перезапуска / пересоздания контейнера | stdio-соединение клиента разорвано. Перезапустите клиент или переподключите MCP-сервер. |
| `the port is already in use` | HTTP-порт занят другим процессом. Остановите его или задайте `VW_HTTP_PORT`. |
| Клиент не может запустить сервер | Выполните `command` + `args` из конфига клиента в терминале: сервер должен запуститься и молча ждать. `bw` должен быть в `PATH` клиента (или задайте `BW_CLI_PATH`). В Windows установленный через npm `bw.cmd` находится автоматически; `BW_CLI_PATH` может указывать на `bw.exe` или на `…\node_modules\@bitwarden\cli\build\bw.js`. |

## Документация

Документация на английском.

| | |
|---|---|
| [docs/getting-started-from-scratch.ru.md](docs/getting-started-from-scratch.ru.md) | Сейфа ещё нет: облако Bitwarden или Vaultwarden, аккаунт, API-ключ |
| [docs/clients.md](docs/clients.md) | Конфиги для всех клиентов, режимы запуска |
| [docs/deployment.md](docs/deployment.md) | Docker, SSH, HTTP, reverse proxy, systemd, усиление защиты |
| [docs/policy.md](docs/policy.md) | Политика, подтверждения, лимиты |
| [docs/configuration.md](docs/configuration.md) | Все переменные окружения и команды CLI |
| [docs/security-model.md](docs/security-model.md) | Модель угроз, ограничения, сравнение с `@bitwarden/mcp-server` |
| [docs/oidc.md](docs/oidc.md) | OAuth через OIDC, несколько пользователей (экспериментально) |
| [CHANGELOG.md](CHANGELOG.md) | История изменений |

## Планы

- [ ] Подтверждение через Telegram / webhook (для клиентов без elicitation)
- [ ] `use_secret` для локальных команд (подстановка в env разрешённой команды)
- [x] Постоянные счётчики использований (`VW_STATE_DIR`)
- [ ] Другие способы разблокировки: Bitwarden Secrets Manager, ключ сессии в TPM
- [x] Публикация в npm и MCP Registry (0.3.1)
- [ ] Публичный образ в GHCR (до этого — локальная сборка образа)

## Разработка

```bash
npm ci
npm run lint
npm test                       # node --test, с mock bw (fixtures/mock-bw.js)
BW_CLI_PATH=fixtures/mock-bw.js npm run smoke
```

В Windows PowerShell пишите `npm.cmd` вместо `npm` (см. [Частые проблемы](#частые-проблемы)).

PR приветствуются — см. [CONTRIBUTING.md](CONTRIBUTING.md). Изменения, расширяющие то, что видит агент, — только с тестами и заметкой о модели угроз. Об уязвимостях сообщайте приватно, см. [SECURITY.md](SECURITY.md).

## Лицензия

[MIT](LICENSE) © metodex-tech. Не связан с Bitwarden, Inc. и проектом Vaultwarden.

[Руководство по безопасной работе помощников с ключницей](docs/operator-workflow.md)
