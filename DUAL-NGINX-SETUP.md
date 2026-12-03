# Dual nginx setup — faucet on the RPC VPS

How to run the faucet on a VPS that already serves `rpc.hoodium.dev` through its own
nginx: no second public IP, no second TLS terminator, and no change to the existing RPC
vhost.

`scripts/nginx-setup.sh` is built for a **dedicated** VPS. It installs nginx, deletes
`/etc/nginx/sites-enabled/default`, and assumes it owns ports 80/443. On a shared box
that `rm` can take the RPC site down if the RPC vhost lives in `default`. **Do not run
it here.** It stays correct for a future standalone deployment — this file is the manual
route instead.

## Topology

```
client ──▶ :443 faucet vhost ──▶ 127.0.0.1:8080  frontend container (nginx)
   │                                    └──▶ /api/ ──▶ backend-api:3000 ──▶ RPC
   └──▶ :443 rpc vhost     ──▶ 127.0.0.1:8545  node            (unchanged)
```

One IPv4, two `server_name`s. nginx separates them by `Host` (HTTP) and SNI (TLS), and
each domain gets its own certificate. There is no port or certificate conflict.

Two proxies now sit between the internet and the API: the host nginx and the frontend
container's nginx. That is the only non-obvious consequence, and it is handled in step 3.

## 0. Pre-flight

```bash
nginx -v
ls -l /etc/nginx/sites-enabled/
ss -lntp | grep -E ':(80|443|8080|3000|8545)\b'
```

- If the RPC site is symlinked as `default`, note it and never edit that file.
- If `:8080` is already taken, pick a different `FRONTEND_PORT` in step 1.
- `:3000` and `:8545` must stay loopback-only.

## 1. Bind the frontend to loopback

`docker-compose.yml`, `frontend` service:

```yaml
    ports:
      # Host nginx terminates TLS and proxies here. Publishing on 0.0.0.0 would
      # expose the container's nginx directly and skip the host vhost.
      - "127.0.0.1:${FRONTEND_PORT:-8080}:80"
```

## 2. `.env` on the VPS

```bash
# Browser origin. Same-origin requests still send an Origin header on POST, so
# this must be the real https origin or every claim is rejected by CORS.
CORS_ORIGINS=https://faucet.hoodium.dev

# Keep the default unless 8080 is taken on this box.
FRONTEND_PORT=8080
```

`HOST`, `PORT` and `TRUST_PROXY` in `.env` are **inert under compose**: those three are
hardcoded in `docker-compose.yml` and override the file. `HOST=127.0.0.1` there is
correct for a non-compose run and does nothing for the container.

`.env.production` still carries `TRUST_PROXY=1`. Under compose that line is dead weight,
and it reads as if `1` were the intended value — which under this topology is exactly the
wrong one. Either delete it from `.env.production` or change it to `2` so the file stops
contradicting `docker-compose.yml`.

## 3. `TRUST_PROXY` must be 2

The per-IP claim budget reads `req.ip` (`routes/faucet.ts` → `clientIp()`), and
`req.ip` is derived from `X-Forwarded-For` using the configured hop count.

For a request from `203.0.113.9`:

| Layer | State |
|---|---|
| host nginx | sets `X-Forwarded-For: 203.0.113.9` |
| frontend nginx | appends its peer → `203.0.113.9, 172.17.0.1` |
| API socket peer | the frontend container (`172.18.0.x`) |

Express walks outward from the socket and stops at the first untrusted hop:

| `TRUST_PROXY` | `req.ip` | Effect |
|---|---|---|
| `1` | `172.17.0.1` (host nginx) | **every visitor shares one budget** |
| `2` | `203.0.113.9` (client) | correct |

Checked with the installed `express@4.22.3` / `proxy-addr@2.0.8` and the hop function
Express builds for a numeric setting: `1` → proxy address, `2` → client address.

`docker-compose.yml` pins the value, so edit it there:

```yaml
      # Two proxies sit in front of this process: the host nginx and the frontend
      # container's nginx. A lower count collapses every visitor onto the proxy
      # address, which turns the per-IP budget into a global one.
      TRUST_PROXY: "2"
```

### Verifying it (recommended)

`IP_MAX_CLAIMS` *is* interpolated from `.env`, so the check needs no code change.
Set it to `1`, recreate, and use two fresh wallet addresses:

```bash
# .env
IP_MAX_CLAIMS=1
```
```bash
docker compose up -d backend-api
```

1. Claim with wallet **A** from your normal connection → succeeds.
2. Claim with wallet **B** from the *same* connection → `IP_LIMIT_REACHED` (the budget
   is per source IP, and that IP is spent).
3. Claim with wallet **B** from a **different** network (phone hotspot) → succeeds.

Step 3 is the discriminating one. If the hop count is wrong, all traffic resolves to the
proxy address and step 3 also returns `IP_LIMIT_REACHED`.

Two practical notes on that test:

- The IP budget is step 5 of the claim pipeline; CAPTCHA is step 2. With
  `CAPTCHA_PROVIDER=turnstile` a plain `curl` fails at CAPTCHA and never reaches the IP
  check, so run this test in a browser on each network.
- Use two **different** wallet addresses. The 24h cooldown is on-chain and evaluated
  before the IP budget, so reusing one address just returns `COOLDOWN_ACTIVE`.

## 4. Point the backend at the local node

The node on this box listens on `127.0.0.1:8545` only (`app.toml`, `[json-rpc] address`).
A container cannot reach that address, so there are three choices.

### R1 — keep the public URL (default, no risk)

```
HOODIUM_RPC_URL=https://rpc.hoodium.dev
```

The faucet's traffic leaves via the public edge and comes back to the same machine. It
works and needs nothing. It costs a WAN round trip per `eth_*` call and makes the faucet
dependent on that edge being up.

### R2 — internal URL over the Docker bridge (recommended, with one caveat)

Keep the node bound to loopback. Publish a **host-side** nginx listener on the Docker
bridge address only, so containers reach the node without the RPC becoming public.

First find the address Docker gives containers for the host:

```bash
docker exec hoodium-faucet-backend-api-1 getent hosts host.docker.internal
```

That prints the host IP as the container sees it (usually `172.17.0.1`). Use **that exact
address** in the listener below — it can differ if `docker0` was renumbered.

`/etc/nginx/sites-available/rpc-internal`:

```nginx
# Internal-only listener: the host bridge address, never 0.0.0.0. The faucet API
# container uses this to reach the local node without a public round trip.
server {
    listen 172.17.0.1:8545;
    server_name _;

    allow 172.16.0.0/12;
    allow 192.168.0.0/16;
    allow 10.0.0.0/8;
    deny all;

    location / {
        proxy_pass http://127.0.0.1:8545;
        proxy_http_version 1.1;
        proxy_set_header Host      $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 60s;
    }
}
```

```bash
sudo ln -sf /etc/nginx/sites-available/rpc-internal /etc/nginx/sites-enabled/rpc-internal
sudo nginx -t && sudo systemctl reload nginx
docker exec hoodium-faucet-backend-api-1 \
  curl -s -X POST -H 'content-type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' \
  http://host.docker.internal:8545
```

Expected: `{"jsonrpc":"2.0","id":1,"result":"0x19c0"}` (`0x19c0` = 6592). Then:

```
HOODIUM_RPC_URL=http://host.docker.internal:8545
```

The `extra_hosts` mapping in `docker-compose.yml` already provides that hostname.

⚠️ **The caveat — read before choosing R2.** `HOODIUM_RPC_URL` is not only used
server-side. `GET /api/faucet/tokens` returns it as `network.rpcUrl`
(`backend/src/routes/faucet.ts`), and the admin console feeds that value straight into
`wallet_addEthereumChain` (`frontend/src/admin/useAdmin.ts` → `frontend/src/lib/wallet.ts`).
With R2, the console would ask the operator's wallet to add a chain whose RPC URL is
`http://host.docker.internal:8545` — unreachable from a browser, so the wallet is
configured with a dead endpoint and the switch fails.

| Surface | Effect under R2 |
|---|---|
| Public claim page | unaffected — claims go through the API |
| `#/admin` → "switch network" | adds/switches to a dead RPC → fails |
| Anyone reading `/api/faucet/tokens` | sees an internal hostname, useless to them |

So pick one:

1. **Stay on R1** and accept the round trip — correct if the admin console is used from
   a laptop.
2. **Use R2 and configure the chain in your wallet manually** (chain ID 6592, RUNE, 18
   decimals, public RPC) before opening `#/admin`, so the console never needs to add it.
3. **Add a separate `PUBLIC_RPC_URL`** for the UI, defaulting to the public endpoint.
   That is a code change in `routes/faucet.ts` + `config.ts`, deliberately not made here —
   say the word and it can be written.

Side note seen while checking this: `frontend/src/components/Faq.tsx` tells users the RPC
URL is "shown in this page's header", but `Header.tsx` renders chain ID, currency and
vault only. That FAQ line is stale regardless of which option you pick.

### R3 — bind the node to 0.0.0.0 (not recommended)

Widening `address = "0.0.0.0:8545"` exposes a JSON-RPC surface that can submit
transactions (`api = "eth,net,web3,rune"`). If you go this way, deny by default and allow
only the bridge subnet:

```bash
sudo ufw deny 8545/tcp
```

R2 reaches the same result with the exposure scoped to a bridge IP, which is why it is
preferred.

## 5. Certificates — without touching the RPC vhost

Use the **webroot** authenticator. `certbot --nginx` edits the matched `server` block, and
on a shared box you do not want a tool deciding which one that is.

```bash
sudo mkdir -p /var/www/certbot
```

`/etc/nginx/sites-available/faucet.hoodium.dev` (HTTP only, for now):

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name faucet.hoodium.dev;

    # Served before anything else, so renewal never depends on the app being up.
    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}
```

```bash
sudo ln -sf /etc/nginx/sites-available/faucet.hoodium.dev \
            /etc/nginx/sites-enabled/faucet.hoodium.dev
sudo nginx -t && sudo systemctl reload nginx

# Dry run first — this is the step that proves DNS and port 80 are correct.
sudo certbot certonly --webroot -w /var/www/certbot \
  -d faucet.hoodium.dev --dry-run --agree-tos -m ops@hoodium.io

sudo certbot certonly --webroot -w /var/www/certbot \
  -d faucet.hoodium.dev --non-interactive --agree-tos -m ops@hoodium.io \
  --deploy-hook 'systemctl reload nginx'
```

Each domain gets its own certificate and its own `live/` directory; SNI selects the right
one per connection. The RPC certificate is never read or rewritten.

## 6. The faucet vhost

Replace the HTTP-only file with the full version:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name faucet.hoodium.dev;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name faucet.hoodium.dev;

    ssl_certificate     /etc/letsencrypt/live/faucet.hoodium.dev/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/faucet.hoodium.dev/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    # The API rejects bodies over 16kb and a claim is a few hundred bytes; this is a
    # ceiling, not a target.
    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        # Seeds the chain the API walks to recover the client IP; the frontend
        # container appends its own peer to this value.
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # A claim signs and broadcasts, so allow more than the default.
        proxy_read_timeout 90s;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

> `listen ... http2` is the portable spelling and works on every nginx in current distro
> repos (Debian 12 = 1.22, Ubuntu 24.04 = 1.24). The separate `http2 on;` directive needs
> nginx ≥ 1.25.1 and would fail `nginx -t` on those systems. nginx ≥ 1.25.1 still accepts
> this form, with a deprecation warning.

## 7. Bring the stack up

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=30 backend-api
```

Expected in the log: preflight lines for chain ID, `DISPENSER_ROLE` held, gas balance and
Redis reachable. Any `[preflight]` failure means claims will fail — fix it before pointing
users at the domain.

## 8. Verify

```bash
# 1. Container serving, loopback only
ss -lntp | grep ':8080'

# 2. Host nginx reaches it
curl -s http://127.0.0.1:8080/api/faucet/health

# 3. Public path, through TLS
curl -s https://faucet.hoodium.dev/api/faucet/health

# 4. The RPC site still works and keeps its own certificate
curl -sI https://rpc.hoodium.dev | head -1
openssl s_client -connect rpc.hoodium.dev:443 -servername rpc.hoodium.dev </dev/null 2>/dev/null \
  | openssl x509 -noout -subject

# 5. Only 80/443 reachable from outside
sudo ss -lntp | grep -E ':(3000|8080|8545)\b'
```

Step 5 should show those three on `127.0.0.1` (or a bridge address for the R2 listener),
never `0.0.0.0`.

Then the functional check: open `https://faucet.hoodium.dev`, claim once, confirm the
balance lands. A first-claim `IP_LIMIT_REACHED` means the hop count in step 3 is still
wrong.

## 9. Renewal and operations

```bash
systemctl list-timers | grep certbot
sudo certbot renew --dry-run
```

Renewal reuses the stored webroot and the `--deploy-hook`, so it reloads nginx without
editing any vhost. Routine restarts:

```bash
docker compose restart backend-api
docker compose down        # keeps the Redis volume
docker compose down -v     # deletes it: wipes cooldowns and the claim log
```

## 10. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `502 Bad Gateway` on the faucet domain | container down, or wrong `FRONTEND_PORT` | `docker compose ps`, `curl 127.0.0.1:8080/api/faucet/health` |
| Faucet domain serves the RPC site | `server_name` typo, or an earlier block is `default_server` on `:443` | `nginx -T \| grep -n 'server_name\|default_server'` |
| RPC site unreachable after the change | its vhost was `sites-enabled/default` and got shadowed or removed | restore the symlink, check `nginx -T` |
| Every browser claim → CORS error | `CORS_ORIGINS` is not the exact origin | must be `https://faucet.hoodium.dev`, no trailing slash |
| First claim → `IP_LIMIT_REACHED` | `TRUST_PROXY` too low (`1`) | set `2` in `docker-compose.yml`, recreate |
| Admin console "add chain" fails | R2 internal RPC URL reached the wallet | see the R2 caveat |
| `certbot` fails on the faucet domain | DNS not pointing here, or port 80 blocked | `getent hosts faucet.hoodium.dev`, `ufw status` |
| Claims fail on pause/inventory | on-chain state, not nginx | `curl -s .../api/faucet/health` |

## What this leaves alone

- `scripts/nginx-setup.sh` — untouched, still the right tool for a dedicated VPS.
- `README.md` — untouched.
- The RPC vhost and its certificate — never edited.
- `backend-api` on `127.0.0.1:3000`, and Redis with no host port — unchanged.

## Security posture

- Only the dispenser key belongs on this box. Policy changes are signed from a wallet via
  `#/admin`, never from the server.
- `:3000`, `:8080` and (under R2) `:8545` stay off the public interface.
- `TRUST_PROXY=2` is a correctness setting, not a security one — but a wrong value turns
  the per-IP budget into a single shared bucket, which is a denial of service on claims.
- The preflight checks the dispenser's gas balance; keep it funded.
