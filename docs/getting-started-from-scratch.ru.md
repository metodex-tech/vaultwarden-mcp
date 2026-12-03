# С нуля: нет ни сейфа, ни аккаунта

[English version](getting-started-from-scratch.md) · [Назад к README](../README.ru.md)

Это руководство для тех, кто никогда не пользовался Bitwarden или Vaultwarden. В конце у вас будут аккаунт, одна тестовая запись и персональный API-ключ, и можно будет переходить к [быстрому старту](../README.ru.md#быстрый-старт). С облаком Bitwarden это около 15 минут; свой сервер — дольше.

## 1. Выберите сервер

vaultwarden-mcp не обращается к серверу напрямую. Все операции с сейфом идут через официальный Bitwarden CLI (`bw status`, `bw sync`, `bw list items`, `bw get item`), поэтому любой сервер, который поддерживает `bw`, работает одинаково.

| Вариант | Стоимость | Что нужно | Адрес для `bw config server` |
|---|---|---|---|
| **Облако Bitwarden, США** | Бесплатного тарифа достаточно | Браузер | `https://vault.bitwarden.com` (он же адрес `bw` по умолчанию) |
| **Облако Bitwarden, ЕС** | Бесплатного тарифа достаточно | Браузер | `https://vault.bitwarden.eu` |
| **Свой Vaultwarden** | Бесплатно, своё железо | Сервер с Docker, доменное имя, HTTPS | Ваш адрес, например `https://vault.example.com` |

Не уверены — берите облако Bitwarden. США и ЕС разделены: аккаунт существует только в том регионе, где его создали, так что запомните, какой выбрали.

### Свой Vaultwarden (необязательно)

[Vaultwarden](https://github.com/dani-garcia/vaultwarden) — неофициальный лёгкий сервер, совместимый с Bitwarden. Следуйте его [вики](https://github.com/dani-garcia/vaultwarden/wiki); минимальный запуск — один контейнер:

```bash
docker run -d --name vaultwarden --restart unless-stopped \
  -v /vw-data/:/data/ -p 127.0.0.1:8080:80 \
  vaultwarden/server:latest
```

**HTTPS обязателен.** Веб-сейф шифрует данные в браузере через Web Crypto API, а браузеры включают его только на защищённых (HTTPS) страницах; по обычному HTTP аккаунт не создать. Поставьте перед контейнером обратный прокси с сертификатом — см. страницы вики [Enabling HTTPS](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-HTTPS) и [Proxy examples](https://github.com/dani-garcia/vaultwarden/wiki/Proxy-examples) (Caddy получает сертификаты автоматически). Когда аккаунт создан, прочитайте в вики про [отключение регистрации](https://github.com/dani-garcia/vaultwarden/wiki/Disable-registration-of-new-users) и про резервные копии.

## 2. Создайте аккаунт

1. Откройте веб-сейф: [vault.bitwarden.com](https://vault.bitwarden.com), [vault.bitwarden.eu](https://vault.bitwarden.eu) или адрес вашего Vaultwarden.
2. Выберите **Create account**, введите email и имя, подтвердите email, если попросят.
3. Задайте **мастер-пароль**. Им шифруется весь сейф, и **восстановить его нельзя** — забудете, данные пропадут. Используйте длинную парольную фразу и запишите её в надёжное место офлайн.
4. Войдите и включите **двухэтапный вход**: *Settings → Security → Two-step login*. Для CLI лучше всего подходит приложение-аутентификатор (см. [оговорки](#оговорки)).

## 3. Добавьте тестовую запись

В веб-сейфе выберите **New → Login** (или **New item**) и создайте, например:

- Name: `MCP test`
- Username: `demo`
- Password: любое ненастоящее значение, например `not-a-real-password`

На ней вы проверите, что агент видит метаданные записи, но не её значение, пока вы не разрешите его в политике.

## 4. Получите персональный API-ключ

1. *Settings → Security → Keys → **View API key*** (веб-сейф спросит мастер-пароль).
2. Вы увидите `client_id` (вида `user.xxxxxxxx-…`) и `client_secret`. Не закрывайте окно или сохраните их в надёжном месте: `bw login --apikey` спросит оба значения.

API-ключ заменяет email + пароль + код двухэтапного входа **только при входе** в CLI. Чтобы расшифровать сейф (`bw unlock`), всё равно нужен мастер-пароль. Обращайтесь с ключом как с паролем; на той же странице его можно сменить (*Rotate API key*) — при этом существующие сессии CLI разлогинятся.

## 5. Переходите к быстрому старту

Откройте [быстрый старт](../README.ru.md#быстрый-старт). В шаге 4 используйте адрес сервера из таблицы выше:

```bash
bw config server https://vault.bitwarden.eu     # или https://vault.bitwarden.com, или ваш Vaultwarden
bw status                                       # "serverUrl" должен быть выбранным сервером
bw login --apikey                               # вставьте client_id и client_secret
```

В Windows используйте вариант для PowerShell из быстрого старта (`bw.cmd`). Выполняйте всё в **одном окне терминала** после того, как задали `BITWARDENCLI_APPDATA_DIR`. Если `bw status` показывает другой сервер, см. [Частые проблемы](../README.ru.md#частые-проблемы).

## Оговорки

- **Регион.** Аккаунта с bitwarden.com (США) нет на bitwarden.eu, и наоборот. `"serverUrl": null` в `bw status` означает облако США.
- **Лучше `bw login --apikey`.** Вход по email и паролю из CLI может наткнуться на дополнительную проверку («Your authentication request appears to be coming from a bot»), которая всё равно попросит `client_secret` API-ключа, а из методов двухэтапного входа CLI поддерживает только приложение-аутентификатор, email и YubiKey OTP — для FIDO2/passkey и Duo нужен API-ключ. См. [CLI authentication challenges](https://bitwarden.com/help/cli-auth-challenges/) у Bitwarden.
- **Нужен мастер-пароль.** Аккаунты без мастер-пароля (вступившие в организацию с *trusted devices* / только SSO) не могут разблокировать сейф в CLI и с этим сервером не работают. Организации с Key Connector не проверялись.
- **Организации с SSO.** Если организация требует SSO, `bw login --apikey` для CLI всё равно работает; альтернатива — `bw login --sso`.
- **Поле `totp`.** `get_secret`/`use_secret` с `field: "totp"` возвращают сохранённый *секрет* TOTP, а не текущий код. Хранить секрет можно на любом тарифе.
- **Облако и приватность.** В облаке Bitwarden сейф хранится зашифрованным на серверах Bitwarden — так же, как при работе с их приложениями; vaultwarden-mcp обращается к сейфу только через `bw`.
