# From scratch: no vault, no account

[Русская версия](getting-started-from-scratch.ru.md) · [Back to README](../README.md)

This guide is for you if you have never used Bitwarden or Vaultwarden. At the end you will have an account, one test item and a personal API key, and you can continue with the [Quick start](../README.md#quick-start). It takes about 15 minutes with Bitwarden cloud; self-hosting takes longer.

## 1. Choose a server

vaultwarden-mcp does not talk to the server directly. Every vault operation goes through the official Bitwarden CLI (`bw status`, `bw sync`, `bw list items`, `bw get item`), so any server that `bw` supports works the same way.

| Option | Cost | You need | Server URL for `bw config server` |
|---|---|---|---|
| **Bitwarden cloud, US** | Free plan is enough | A browser | `https://vault.bitwarden.com` (also the `bw` default) |
| **Bitwarden cloud, EU** | Free plan is enough | A browser | `https://vault.bitwarden.eu` |
| **Your own Vaultwarden** | Free, your hardware | A server with Docker, a domain name, HTTPS | Your address, e.g. `https://vault.example.com` |

Not sure? Take Bitwarden cloud. US and EU are separate: an account exists only in the region where you created it, so remember which one you picked.

### Self-hosting Vaultwarden (optional)

[Vaultwarden](https://github.com/dani-garcia/vaultwarden) is an unofficial, lightweight Bitwarden-compatible server. Follow its [wiki](https://github.com/dani-garcia/vaultwarden/wiki); the minimal start is one container:

```bash
docker run -d --name vaultwarden --restart unless-stopped \
  -v /vw-data/:/data/ -p 127.0.0.1:8080:80 \
  vaultwarden/server:latest
```

**HTTPS is mandatory.** The web vault encrypts in the browser using the Web Crypto API, which browsers enable only on secure (HTTPS) pages; over plain HTTP you can't create an account. Put a reverse proxy with a certificate in front of the container — see the wiki pages [Enabling HTTPS](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-HTTPS) and [Proxy examples](https://github.com/dani-garcia/vaultwarden/wiki/Proxy-examples) (Caddy gets certificates automatically). Also read the wiki on [disabling new signups](https://github.com/dani-garcia/vaultwarden/wiki/Disable-registration-of-new-users) once your account exists, and on backups.

## 2. Create the account

> **What "web vault" means.** It's your server's website, opened in a regular browser at its address: `https://vault.bitwarden.com`, `https://vault.bitwarden.eu` or your Vaultwarden address (e.g. `https://vault.example.com`). Everything below happens there. The Bitwarden browser extension and the desktop/mobile apps are different programs and don't have these pages (in particular, the API key).

1. Open the web vault: [vault.bitwarden.com](https://vault.bitwarden.com), [vault.bitwarden.eu](https://vault.bitwarden.eu) or your Vaultwarden address.
2. Choose **Create account**, enter your email and name, confirm the email if asked.
3. Set the **master password**. It encrypts the whole vault and **cannot be recovered** — if you forget it, the data is gone. Use a long passphrase and write it down somewhere safe offline.
4. Log in and turn on **two-step login**: *Settings → Security → Two-step login*. An authenticator app is the best fit for the CLI (see [caveats](#caveats)).

## 3. Add a test item

In the web vault choose **New → Login** (or **New item**) and create, for example:

- Name: `MCP test`
- Username: `demo`
- Password: any dummy value, e.g. `not-a-real-password`

You will use it to check that the agent sees the item's metadata but not its value until you allow it in the policy.

## 4. Get the personal API key

The key is available **only in the web vault**, the site you created the account on (`https://vault.bitwarden.com`, `https://vault.bitwarden.eu` or your Vaultwarden address) opened in a browser. The browser extension and the desktop/mobile apps don't show it: "Account security" in the extension is a different page.

1. Log in to the web vault and open *Settings → Security* in the left menu, then the ***Keys*** tab (the last tab at the top, after *Two-step login* and *Devices*).
2. Click ***View API key***. The site asks you to confirm it's you: enter your **master password**. If you log in to the web vault with SSO, you still need the master password — the one you set to decrypt the vault (accounts with no master password at all get an email code instead).
3. You see *Client ID* — `client_id` like `user.xxxxxxxx-xxxx-…` — and *Client secret* — `client_secret`, a long random string. Keep the window open or copy them somewhere safe: `bw login --apikey` will ask for both.

The API key replaces email + password + two-step code **only for logging in** the CLI. To decrypt the vault (`bw unlock`) you still need the master password. Treat the key like a password; you can rotate it on the same page (*Rotate API key*), which logs out existing CLI sessions.

## 5. Continue with the Quick start

Go to the [Quick start](../README.md#quick-start). In step 4 use the server URL from the table above:

```bash
bw config server https://vault.bitwarden.eu     # or https://vault.bitwarden.com, or your Vaultwarden
bw status                                       # "serverUrl" must be the server you chose
bw login --apikey                               # paste client_id and client_secret
```

On Windows use the PowerShell variant from the Quick start (`bw.cmd`). Run everything in **one terminal window**, after setting `BITWARDENCLI_APPDATA_DIR`. If `bw status` shows a different server, see [Troubleshooting](../README.md#troubleshooting).

## Caveats

- **Region.** A bitwarden.com (US) account doesn't exist on bitwarden.eu and vice versa. `bw` with `"serverUrl": null` means US cloud.
- **Prefer `bw login --apikey`.** Email + password login from the CLI may hit an extra check ("Your authentication request appears to be coming from a bot") that asks for the API key's `client_secret` anyway, and the CLI supports only authenticator-app, email and YubiKey OTP two-step methods — FIDO2/passkeys and Duo need the API key. See Bitwarden's [CLI authentication challenges](https://bitwarden.com/help/cli-auth-challenges/).
- **Master password required.** Accounts without a master password (joined an organization with *trusted devices* / SSO only) can't unlock the vault in the CLI, so they can't be used with this server. Organizations using Key Connector are not tested.
- **SSO organizations.** If your organization requires SSO, `bw login --apikey` still works for the CLI; `bw login --sso` is the alternative.
- **`totp` field.** `get_secret`/`use_secret` with `field: "totp"` return the stored TOTP *seed*, not a current code. Storing a seed works on any plan.
- **Cloud and privacy.** With Bitwarden cloud, the vault is stored encrypted on Bitwarden's servers, exactly as with their own apps; vaultwarden-mcp reaches the vault only through `bw`.
