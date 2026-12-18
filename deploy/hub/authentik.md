# Sign in to Switchboard with Authentik (OIDC)

The hub can authenticate the browser UI against Authentik using the OpenID Connect
authorization code flow with PKCE, `state` and `nonce`. Node daemons are unaffected:
they keep using their per-node tokens.

The example values below assume:

| Thing | Value |
| --- | --- |
| Authentik | `https://auth.example.com` |
| Hub (LXC on pve) | `192.168.10.121:7777` |
| Public hub URL (Caddy) | `https://switchboard.example.com` |

## 1. Group

Admin interface → Directory → Groups → Create: `switchboard-users`. Add yourself
(and anyone else who may use the hub).

## 2. Provider

Admin interface → Applications → Providers → Create → **OAuth2/OpenID Provider**.

- Name: `Switchboard`
- Authorization flow: `default-provider-authorization-implicit-consent`
- Client type: **Confidential**
- Client ID: `switchboard`
- Client Secret: keep the generated one (or set your own). You need it in step 5.
- Redirect URIs/Origins: **Strict**, `https://switchboard.example.com/api/auth/oidc/callback`
- Signing Key: `authentik Self-signed Certificate` (or any RSA key). Without a
  signing key Authentik signs ID tokens with HS256, which this hub does not accept.
- Advanced protocol settings → Scopes: select `openid`, `email`, `profile` and a
  `groups` mapping (below).
- Advanced protocol settings → Issuer mode: **Each provider has a different issuer**
  (the default). The issuer is then `https://auth.example.com/application/o/<slug>/`
  with a trailing slash; `issuer` in `hub.toml` must match it exactly.

> **Grant types.** Providers created from a blueprint in Authentik 2026.8 default to
> an **empty** `grant_types` list, so every token request is rejected. The UI form
> pre-selects `authorization_code`, but if the hub logs `token exchange failed`
> after a blueprint import, open the provider and make sure *Authorization Code*
> is enabled (the blueprint below sets `grant_types: [authorization_code]` explicitly).

### `groups` claim

Authentik's default `profile` scope mapping already emits a `groups` array in many
versions. If your ID tokens lack it, create a mapping: Customization → Property
Mappings → Create → **Scope Mapping**:

- Name: `Switchboard: groups`
- Scope name: `groups`
- Expression:
  ```python
  return {"groups": [group.name for group in request.user.ak_groups.all()]}
  ```

and select it on the provider. The hub reads the `groups` claim (array of group
names) and requires one of `allowed_groups`.

## 3. Application

Applications → Applications → Create:

- Name `Switchboard`, Slug `switchboard`, Provider `Switchboard`
- Launch URL: `https://switchboard.example.com/`
- Policy / Group bindings: bind `switchboard-users` so only members can use it.
  (The hub also enforces `allowed_groups` itself.)

The provider's OpenID configuration is then at
`https://auth.example.com/application/o/switchboard/.well-known/openid-configuration`.

## 4. Caddy

```caddyfile
switchboard.example.com {
	reverse_proxy 192.168.10.121:7777
}
```

WebSockets (`/api/ws`, `/node`) work through Caddy's `reverse_proxy` without extra
configuration. Caddy sends `X-Forwarded-Proto`, which the hub honours only from
`trusted_proxies`; this is what makes the session cookie `Secure` and lets browser
`Origin` checks pass over HTTPS.

## 5. Hub config

Save the client secret (no trailing junk) on the hub, readable only by the service user:

```sh
umask 077 && printf '%s' 'THE-CLIENT-SECRET' > /etc/switchboard/oidc-secret
chown switchboard:switchboard /etc/switchboard/oidc-secret && chmod 0600 /etc/switchboard/oidc-secret
```

The hub refuses a secret file that is not a regular file with mode exactly `0600`.
It is re-read on every login, so rotating it needs no restart.

Add to `/etc/switchboard/hub.toml` (after the top-level keys):

```toml
[auth]
password_login = true                    # keep as break-glass; false hides it and /api/login returns 403
trusted_proxies = ["192.168.10.100/32"]      # Caddy's address as seen by the hub

[auth.oidc]
issuer = "https://auth.example.com/application/o/switchboard/"
client_id = "switchboard"
client_secret_file = "/etc/switchboard/oidc-secret"
redirect_url = "https://switchboard.example.com/api/auth/oidc/callback"
scopes = ["openid", "profile", "email", "groups"]
allowed_groups = ["switchboard-users"]   # any match; with allowed_emails empty too, any Authentik user may sign in
allowed_emails = []                      # alternative allowlist (case-insensitive)
label = "Sign in with Authentik"
```

Then `systemctl restart switchboard-hub`. The hub starts even if Authentik is down:
discovery runs on the first login attempt and is retried on each one (the login
endpoint answers 502 until it succeeds). `redirect_url` must be absolute and end with
`/api/auth/oidc/callback`.

Setting `password_login = false` requires `[auth.oidc]` (or `[auth.forward]`); make
sure OIDC login works first, since removing the password also removes your
break-glass path (you can always flip it back in `hub.toml`).

### How it behaves

- `GET /api/auth/config` (public) → `{"password": bool, "oidc": {"label": "..."} | null}`.
- `GET /api/auth/oidc/login?next=/path` redirects to Authentik. `next` must be a
  same-origin path; anything else becomes `/`.
- The state, nonce and PKCE verifier travel in a 10 minute `HttpOnly`,
  `SameSite=Lax` cookie (`switchboard_oidc`), HMAC-signed with a random key stored in
  the hub's `settings` table. The callback consumes it once.
- A successful callback creates the usual 30-day sliding UI session, now recording the
  subject, name, email and login method.
- `GET /api/me` → `{name,email,subject,method}` with `method` `password`, `oidc` or
  `forward`.
- Logout for an OIDC session also returns `end_session_url` (Authentik's
  `end-session` endpoint) for the UI to navigate to.

## Optional: Authentik proxy outpost in front of the hub

Instead of the OIDC flow you can put an Authentik **proxy provider** outpost in front
of the hub and let it assert the user via headers:

```toml
[auth.forward]
header = "X-authentik-username"   # defaults: X-authentik-username / -email / -name
trusted_proxies = ["192.168.10.100/32"]
```

The headers are honoured **only** for TCP peers in `trusted_proxies`
(`[auth] trusted_proxies` and `[auth.forward] trusted_proxies` are combined); from anyone
else they are ignored. Make sure the hub port is not reachable except through the proxy.
Node connections (`/node`) and `/dl/*` need to bypass the outpost.

## Blueprint

`authentik-blueprint.yaml` creates the group, `groups` scope mapping, provider (with
`grant_types` set), application and group binding. Place it in Authentik's blueprints
directory and set `SWITCHBOARD_OIDC_SECRET` in the Authentik server and worker
environment to the same value as the hub's secret file. Adjust the redirect URL if your
hostname differs.

## Troubleshooting

- **502 on `/api/auth/oidc/login`**: the hub cannot reach the issuer; check `issuer`
  (exact match including trailing slash) and DNS/TLS from the LXC.
- **`token exchange failed`**: wrong client secret, redirect URI mismatch, or empty
  grant types (see above). The hub log has the provider's error.
- **`invalid id_token`**: no signing key on the provider (HS256), wrong client ID, or
  clock skew.
- **403 `not allowed`**: the ID token has no matching group (`groups` claim missing or
  user not in `switchboard-users`).
- **Login loops back to the login page**: the browser dropped the session cookie;
  check `trusted_proxies` includes Caddy so the cookie is marked `Secure` and `Origin`
  checks pass.
