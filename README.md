# Vaultwarden MCP bridge (proof of concept)

Локальный stdio MCP-сервер предоставляет только `vault_status` и `list_item_metadata`. Второй инструмент возвращает только `id`, `name` и `type`; значения паролей, заметок, полей, вложений и других секретов MCP-клиенту не передаются. Сервер не выполняет запись в хранилище.

## Требования и запуск

- Node.js 20 или новее.
- Bitwarden CLI настроен на нужный сервер Vaultwarden. На этой машине CLI установлен через `npx`; его текущий JavaScript entrypoint находится в npm-кэше.
- Вход и разблокировка выполняются вручную в терминале. Не передавайте мастер-пароль MCP-серверу и не сохраняйте пароль или `BW_SESSION` в MCP-конфигурации.

В этой папке:

```powershell
npm.cmd install
npm.cmd test
```

## Подключение к GitHub Copilot app

1. В Copilot app откройте **Customize → MCP → Add a custom server** и выберите **STDIO**.
2. Команда сервера: `node` с аргументом `C:\Users\Whiplash\Documents\Metodex\Projects\vaultwarden-mcp-poc\src\server.js` (если форма принимает одну командную строку: `node "C:\Users\Whiplash\Documents\Metodex\Projects\vaultwarden-mcp-poc\src\server.js"`).
3. В Environment Variables задайте только путь к CLI:

   ```json
   {
     "BW_CLI_PATH": "C:\\Users\\Whiplash\\AppData\\Local\\npm-cache\\_npx\\0b73e6bfa415e1e5\\node_modules\\@bitwarden\\cli\\build\\bw.js"
   }
   ```

   Это проверенный путь текущей установки `@bitwarden/cli` 2026.11.1; если npm-кэш изменится, найдите `node_modules\\@bitwarden\\cli\\build\\bw.js` в `%LOCALAPPDATA%\\npm-cache\\_npx` и замените путь.
4. В поле Tools оставьте только `vault_status` и `list_item_metadata`, затем сохраните сервер.

Документация GitHub указывает этот путь в приложении: **Customize → MCP → Add a custom server**. Установленный сервер появится в **Customize → Installed**. Глобальные настройки не менялись автоматически.

`vault_status` можно проверить после подключения и без разблокированного хранилища. Для `list_item_metadata` Bitwarden CLI требует `BW_SESSION`. Эта переменная должна быть доступна дочернему процессу MCP, однако её нельзя вставлять в MCP-настройки или отправлять в чат. До появления подтвержденного безопасного способа временно передать её Copilot app, проверяйте чтение реальных метаданных локальным smoke-клиентом ниже; реальный вызов списка из Copilot app пока заблокирован.

## Локальная проверка

`npm.cmd test` проверяет сервер с заглушкой CLI и не требует учетных данных. Для безопасного реального smoke-теста (после того как пользователь сам завершит вход в отдельном терминале):

```powershell
$bw = "$env:LOCALAPPDATA\npm-cache\_npx\0b73e6bfa415e1e5\node_modules\@bitwarden\cli\build\bw.js"
$env:BW_CLI_PATH = $bw
$status = node $bw status | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw "Bitwarden CLI status failed." }
if ($status.status -eq "unauthenticated") {
  Remove-Item Env:\BW_CLI_PATH
  throw "Bitwarden CLI is unauthenticated; stop here."
}
try {
  $env:BW_SESSION = (node $bw unlock --raw).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $env:BW_SESSION) { throw "Bitwarden CLI unlock failed." }
  node .\scripts\mcp-smoke.js list_item_metadata
  if ($LASTEXITCODE -ne 0) { throw "MCP smoke test failed." }
}
finally {
  node $bw lock
  Remove-Item Env:\BW_SESSION -ErrorAction SilentlyContinue
  Remove-Item Env:\BW_CLI_PATH -ErrorAction SilentlyContinue
}
```

`BW_CLI_PATH` указывает на JS entrypoint в npx-кэше и наследуется smoke-клиентом вместе с `BW_SESSION`; без него он попробует найти глобальный `bw`. `status` должен показывать авторизованное состояние — если он возвращает `unauthenticated`, остановитесь: метаданные проверить нельзя. `unlock --raw` запросит разблокировку в этом терминале; результат сохраняется только во временной переменной процесса и не печатается. Smoke-клиент выводит только разрешенные метаданные. Блок `finally` блокирует CLI и удаляет обе переменные после теста.

Аргументы CLI запускаются без shell-интерпретации, его stderr не журналируется. Официальные инструкции: [настройка MCP в GitHub Copilot app](https://docs.github.com/en/copilot/how-tos/github-copilot-app/customize-github-copilot-app#configuring-mcp-servers) и [Bitwarden CLI](https://bitwarden.com/help/cli/).
