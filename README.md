# Hoodium Faucet

A faucet for **Hoodium Network** chains — **Devnet** and **Testnet only**.

> **Test tokens only.** Nothing here has financial value. Devnet is reset
> periodically.
>
> **Mainnet is deliberately not supported.** A faucet hands out tokens that are
> worth nothing by design; on mainnet those tokens are real money, so a mainnet
> faucet would be a funds leak rather than a feature. The backend rejects
> `HOODIUM_NETWORK=mainnet` at startup, and both the deploy script and the chain
> check refuse an RPC reporting chain ID `6590`.

## Architecture — a deposit vault, not a minting faucet

The faucet **does not mint**. It is the standard "custody vault + authorised
dispense" pattern:

```
                    ┌──────────────────────────┐
  treasurer ───────▶│      FaucetVault.sol     │◀───── dispenser (backend)
  deposit()         │  single custody point    │       dispense()
                    │                          │
                    │  • drip size             │──────▶ recipient wallet
                    │  • per-recipient cooldown│        (plain ERC-20/native
                    │  • cross-token cooldown  │         transfer — never a mint)
                    │  • rolling 24h cap       │
                    │  • inventory check       │
                    └──────────────────────────┘
```

Why this shape matters:

| Concern | Where it lives |
|---|---|
| Who holds the tokens | The **vault contract**, not the backend |
| Who can move them out | Only an account with `DISPENSER_ROLE` |
| How much per claim | On-chain policy (`dripAmount`), never chosen by the server |
| Rate limits | Enforced **on-chain** *and* off-chain (Redis/CAPTCHA) |

**Users never interact with token contracts, and nothing is minted at claim
time.** The backend's hot key can only move inventory that already exists, and
only within the caps — so a stolen backend key cannot mint, cannot withdraw
custody, and cannot exceed the daily cap.

Two layers of enforcement, deliberately:

| Layer | Enforces | Defeated by |
|---|---|---|
| **On-chain** (vault) | drip, cooldowns, 24h cap, inventory | Nothing short of admin access |
| **Off-chain** (API) | CAPTCHA, per-IP budget, Redis cooldowns | Compromised backend (but caps still hold) |

The on-chain limits are authoritative. Redis is a fast rejection cache, never the
only defence.

## Repository layout

```
faucet/
├── contracts/                  Hardhat project
│   ├── contracts/
│   │   ├── FaucetVault.sol     ← the custody vault (core)
│   │   └── MockERC20.sol       ← devnet inventory provisioning only
│   ├── scripts/
│   │   ├── deploy.ts           deploy + verify chain ID + write deployments/
│   │   ├── seed-devnet.ts      fund the vault (native + mock ERC-20s)
│   │   ├── add-token.ts        accept an EXISTING ERC-20 (e.g. HOODI)
│   │   ├── grant-dispenser.ts  grant DISPENSER_ROLE to the backend key
│   │   ├── fund-dispenser.ts   give the dispenser RUNE for gas
│   │   ├── inspect-vault.ts    print live vault state
│   │   ├── verify-abi.ts       diff hand-written ABI vs compiled artifact
│   │   └── lib/{config,fees}.ts  policy table + gas-floor overrides
│   └── test/FaucetVault.test.ts
├── scripts/
│   ├── deploy.sh               interactive deploy → fund → seed → status
│   ├── local-redis.sh          local Redis start/stop/status/reset
│   └── derive-address.mjs      verify a private key matches an address
├── backend/                    Express + ethers v6 + Redis
│   └── src/
│       ├── config.ts           env validation + Hoodium network table
│       ├── services/vault.ts   all chain interaction
│       ├── services/claim.ts   the claim pipeline
│       ├── services/captcha.ts Turnstile / reCAPTCHA
│       ├── lib/rate-limiter.ts Redis cooldowns
│       └── lib/tx-queue.ts     nonce-safe serialisation
├── frontend/                   Vite + React 19 + Tailwind
│   └── src/
│       ├── components/         public claim flow
│       ├── admin/              ← vault admin console (#/admin)
│       │   ├── AdminPage.tsx       page shell + hash route target
│       │   ├── useAdmin.ts         wallet + chain state, tx lifecycle
│       │   ├── WalletPanel.tsx     connect, roles, wrong-network switch
│       │   ├── PolicyPanel.tsx     drip/cooldown/cap editor
│       │   ├── InventoryPanel.tsx  deposit / withdraw
│       │   ├── DepositTokenForm.tsx ERC-20 deposit (dropdown + manual)
│       │   └── ControlsPanel.tsx   pause, cooldown, roles, rescue, funding
│       └── lib/
│           ├── vaultAbi.ts     hand-written ABI (verified by verify:abi)
│           ├── adminVault.ts   typed vault + ERC-20 wrappers
│           └── wallet.ts       EIP-1193 connect / chain switch
├── docker-compose.yml          redis + api + nginx (production model)
├── .env.example                local dev template
└── .env.production             VPS template (copy to .env on the server)
```

## Hoodium network parameters

Verified against the chain repo (`docs/networks.md`, `utils/utils.go`).

| Network | Cosmos chain-id | EVM chain ID | Gas token | Faucet? |
|---|---|---|---|---|
| Devnet | `rune_6592-1` | **6592** | RUNE (18 dp) | ✅ active target |
| Testnet | `rune_6591-1` | 6591 | RUNE (18 dp) | ✅ pre-wired |
| ~~Mainnet~~ | ~~`rune_6590-1`~~ | ~~6590~~ | ~~RUNE~~ | ❌ **not supported** |

| Service | URL |
|---|---|
| Public RPC (EVM JSON-RPC) | **`https://rpc.hoodium.dev`** |
| Block explorer | **`https://blockdium.io`** |

Devnet exposes standard Ethereum JSON-RPC. RUNE and HOODI are **native precompiles**
on Hoodium (not deployed contracts) — which is exactly why the faucet holds inventory
in a vault and transfers it, rather than trying to mint.

Mainnet is omitted because the premise of a faucet — freely distributable tokens —
only holds where the tokens have no value.

## Prerequisites (fresh machine)

Nothing here is installed for you. On a brand-new local computer, install these first —
`deploy.sh` and `local-redis.sh` assume they exist and only check for them.

| Tool | Version | Needed for |
|---|---|---|
| **Node.js** | **≥ 24** (developed on v24.20.0) | backend, frontend, Hardhat |
| **Docker** | any current release | local Redis only — **not** needed on the VPS |
| Git | any | cloning |

Node.js and npm are **not** covered here; install them however you normally do. The
version above is the floor this project is developed and tested against.

### Docker (local Redis only)

**You do not need Docker on the VPS** — `docker compose` runs the whole stack there.
Docker is needed **only** for `./scripts/local-redis.sh`, which the backend requires.

```bash
# Debian / Ubuntu
sudo apt-get update && sudo apt-get install -y docker.io
sudo systemctl enable --now docker

# Run docker without sudo (needed by local-redis.sh)
sudo usermod -aG docker "$USER"
newgrp docker        # or log out and back in

docker --version     # verify
```

## Quick start (devnet)

**One command, interactive.** It prompts for each input (prefilled from `.env`, so
Enter keeps the current value), then compiles, verifies the ABI, deploys, funds the
dispenser, seeds inventory and prints live state:

```bash
cp .env.example .env && chmod 600 .env   # holds private keys
./scripts/deploy.sh
```

Non-interactive variant for CI, using whatever `.env` already contains:

```bash
./scripts/deploy.sh --yes
```

### Then run the app

`shell` holds the terminal open, so run it in its own window and the dev servers in
another:

```bash
# terminal 1 — Redis; closing this window stops it
./scripts/local-redis.sh shell

# terminal 2 — the app
cd backend  && npm install && npm run dev    # API  :3000
cd frontend && npm install && npm run dev    # UI   :3001  (proxies /api)
```

Open **http://localhost:3001** for the faucet and **/&#8203;#/admin** for the console.
`dev` is hot-reload, which is what you want while developing.

### Verify at any point

```bash
cd contracts && npm run status:devnet          # inventory, policy, pause state
curl -s localhost:3000/api/faucet/health | jq  # chain, role, gas, redis
```

### Manual equivalent

`deploy.sh` wraps these; run them by hand if you want each step explicit:

```bash
# 1. Contracts
cd contracts && npm install && npm test
npm run deploy:devnet                                  # writes deployments/hoodiumDevnet.json
FAUCET_DISPENSER_ADDRESS=0x... npm run grant-dispenser:devnet
FAUCET_SEED_NATIVE_RUNE=1000 npm run seed:devnet

# 2. Run
cd ../backend  && npm run dev
cd ../frontend && npm run dev
```

### RPC

Default is the **public devnet**: `https://rpc.hoodium.dev` (chain ID 6592,
`Hoodium/0.5.1`). Set `HOODIUM_RPC_URL` to retarget it.

For isolated contract work there is also `hoodiumDevnetLocal` (same chain ID,
`http://127.0.0.1:8545`), so a local node stays available without touching the
shared chain:

```bash
cd contracts && npx hardhat run scripts/deploy.ts --network hoodiumDevnetLocal
```

### Getting the two keys

`.env` needs **two different private keys**. They must not be the same key.

#### A. `FAUCET_DISPENSER_PRIVATE_KEY` — generate a fresh one

You will never see this key again in an exportable form, so save it somewhere safe
first, then paste it into `.env`:

```bash
cd backend && node -e '
  const { Wallet } = require("ethers");
  const w = Wallet.createRandom();
  console.log("address    :", w.address);
  console.log("privateKey :", w.privateKey);
'
```

Write the **address** down too — you need it to grant `DISPENSER_ROLE`, and it is
what `/api/faucet/health` reports.

#### B. `HOODIUM_DEVNET_PRIVATE_KEY` — a **funded** account

This key pays gas to deploy the vault and to seed inventory. On this devnet the
genesis premine account is:

```
EVM   : 0x7660eef3116bb288a9c8e800fa4f8947362aa668
bech32: rune1weswauc3dweg32wgaqq05nufgumz4fng6udeqc
balance: ~7,996,988,894 RUNE
```

Its key lives in your `runed` keyring (name: **`runed`**). Export it:

```bash
runed keys export runed \
  --keyring-backend file \
  --home ~/.runed \
  --unarmored-hex --unsafe
```

You will be prompted for the keyring passphrase **and** asked to confirm the
unsafe export. Paste the resulting 64-hex string into `.env`.

> `runed keys export` needs a real terminal — it cannot be scripted with a
> password on stdin, so run it yourself.

#### C. Confirm the key matches the funded address *before* deploying

```bash
node scripts/derive-address.mjs          # prompts, input hidden
```

Compare the printed address with `0x7660eef3…`. **If it does not match, stop** —
a wrong key means a faucet that cannot pay gas, and the error only appears later as
"insufficient funds" during a claim.

### Redis — required, but local-only on purpose

The claim pipeline stores cooldowns and per-IP allowances in Redis. Without it every
claim fails closed (`Stream isn't writeable and enableOfflineQueue options is false`),
and the backend's startup preflight refuses to start:

```
redis : UNREACHABLE — every claim will fail closed
```

**`./scripts/local-redis.sh` manages it, and the container has `--restart no`.** A dev
machine should not hold a 24/7 container for a service you only need while testing,
so it runs only when you ask:

```bash
./scripts/local-redis.sh shell     # FOREGROUND: stops when you close the terminal
./scripts/local-redis.sh start     # detached: keeps running after the shell exits
./scripts/local-redis.sh stop      # frees memory, keeps data
./scripts/local-redis.sh status    # state, policy, appendonly, key count
./scripts/local-redis.sh reset     # delete container + volume (clears cooldowns)
```

**`shell` is the recommended local mode.** `start` detaches from the terminal (Docker
daemon owns the process), so Redis keeps running after you close the window. `shell` ties
the container's lifetime to the terminal: Ctrl-C or closing the window stops it. Both
create the container only once, and both keep data in the `--appendonly` volume.

### What these scripts assume (they are not installers)

| Script | Installs Docker? | Installs Redis? | Touches Redis at all? |
|---|---|---|---|
| `scripts/deploy.sh` | ❌ no | ❌ no | ❌ **no** — chain work only |
| `scripts/local-redis.sh` | ❌ no (checks and tells you) | ✅ creates the container | ✅ yes |

So Docker is a **manual prerequisite** — see
[Prerequisites (fresh machine)](#prerequisites-fresh-machine) above. If it is missing,
`local-redis.sh` says so explicitly rather than failing with `docker: command not found`.

Data lives in the named volume `faucet-redis-data` with **`--appendonly yes`**, so
cooldowns survive `stop`/`start` — important, because losing them for even 60s lets a
wallet claim twice. `reset` is the deliberate way to wipe them.

**Production is different**: `docker-compose.yml` runs Redis with a named volume *and*
a restart policy, which is the correct model for a long-lived server. The
local-only rule applies to this helper script, not to deployment.

> `docker compose` is provided, but the plugin is not installed on every machine.
> `./scripts/local-redis.sh` is the dependency-free alternative for local work.


### Key separation — do not skip this

Three distinct keys, three distinct jobs:

| Key | Role | Held by | Can do |
|---|---|---|---|
| **Admin / treasury** | `DEFAULT_ADMIN_ROLE`, `TREASURER_ROLE`, `PAUSER_ROLE` | Multisig or cold wallet | Change policy, deposit, withdraw, pause |
| **Deployer** | deploy only | Deploy EOA | Deploy the vault |
| **Dispenser** | `DISPENSER_ROLE` | Backend hot wallet | `dispense()` within policy — nothing else |

Generate the dispenser key separately and never reuse the deployer key:

```bash
node -e "const{Wallet}=require('ethers');const w=Wallet.createRandom();
console.log('address:',w.address);console.log('key:',w.privateKey)"
```

The dispenser is deliberately **not** granted any role in the constructor, so
custody and signing stay separate from the first block.

## Claim flow

`POST /api/faucet/claim` with `{ walletAddress, tokenSymbol, captchaToken? }`.

The pipeline runs the cheapest, most decisive checks first:

1. **Validate** the address and resolve the token (no I/O).
2. **CAPTCHA** — rejected before touching Redis or the chain.
3. **On-chain pre-checks** — paused? token enabled? inventory? cooldown?
4. **Redis wallet lock** — `SET NX`, so concurrent duplicates cannot both pass.
5. **Per-IP budget** — a sliding window per network.
6. **`vault.dispense(token, recipient, 0)`** — the only step that spends gas.

If step 6 fails, the Redis reservation is **released**, so a transient RPC error
does not lock the user out for 24 hours.

`amount` is always `0`, which tells the contract to use its own `dripAmount`. The
server never picks an amount, keeping payout size out of the trust boundary.

### Nonce safety

Every claim is signed by one key, so concurrent requests would race on the nonce.
`lib/tx-queue.ts` serialises them strictly FIFO. At faucet throughput this is both
simplest and correct, and it eliminates the `nonce too low` /
`replacement transaction underpriced` class of bugs entirely.

## Admin console — managing the vault without a block explorer

Blockdium (blockdium.io) is the Hoodium explorer, but it does not yet offer contract
verification or read/write interaction — so the console handles vault operations.
Open **`/#/admin`** (there is a link in the public footer).

It reads live chain state and can do everything an operator needs:

| Panel | Actions | Role required |
|---|---|---|
| Overview | Vault address, network, unique recipients | none (read-only) |
| Operator wallet | Connect, detect wrong network, one-click chain switch, show held roles | none |
| Controls | Pause / resume dispensing, cross-token cooldown | `PAUSER_ROLE` / admin |
| Token policy | Drip, max dispense, cooldown, daily cap, enable/disable, add token | `DEFAULT_ADMIN_ROLE` |
| Inventory | Deposit RUNE, deposit ERC-20 (approve + deposit), withdraw | `TREASURER_ROLE` |
| Access control | Grant / revoke any role | `DEFAULT_ADMIN_ROLE` |
| Rescue | Recover a token that was never accepted | `DEFAULT_ADMIN_ROLE` |

### Security model of the console

- **It holds no keys.** Every write is signed by your browser wallet
  (MetaMask/Rabby/Frame). The page's own code has no signing ability, so the
  console's existence adds no attack surface — deleting it would not change the
  vault's security.
- **Roles are read for your address up front**, so actions you cannot perform are
  disabled rather than failing in the wallet.
- **The vault address comes from the API** (`/api/faucet/tokens`), so the console
  cannot be pointed at a different vault than the one the backend serves.
- **Wrong-network is a first-class state**, with a one-click switch that also
  *adds* Hoodium to the wallet when unknown (the normal case).

### The ABI is hand-written — and verified

The console cannot fetch an ABI from anywhere, so `frontend/src/lib/vaultAbi.ts`
carries it as source. That is only safe if it provably matches the contract, so:

```bash
cd contracts && npm run verify:abi
```

compares the two as canonical signatures (exactly what ethers uses for dispatch)
and exits non-zero on any drift. **Run it after every contract change.** It
requires `hardhat compile` first, since it reads the artifact.

The frontend therefore needs `npm install` (it now depends on `ethers`) before the
console will build.

## Gas — the two-tier floor (read before touching fees)

Hoodium enforces **two** minimum gas prices (`x/feemarket` params, from the chain's
`app/ante/evm/deployment_fee.go`):

| Transaction kind | Floor |
|---|---|
| Regular (transfer, contract call) | `2.5e12` arune/gas |
| Contract deployment (empty `to`) | `5e12` arune/gas |

Two consequences that have already caused failed deploys and a hung claim:

**1. The floor is checked against the *effective* price, not the fee cap.**

```
effective = min(maxFeePerGas, baseFee + maxPriorityFeePerGas)
```

The devnet base fee is `2e10`, so a small tip (EIP-1559 default ~1 gwei) gives
`min(maxFee, 2e10 + 1e9) ≈ 2.1e10` — far below the floor, and the transaction is
rejected **no matter how high `maxFeePerGas` is**. The chain's own ante comment says
exactly this: *"the users must increase the GasTipCap (priority fee)"*.

**So the tip carries the floor.** `contracts/scripts/lib/fees.ts` does it for you:

```ts
maxPriorityFeePerGas = floor          // 5e12 deploy, 2.5e12 regular
maxFeePerGas         = floor + baseFee
```

Applied to every deployment (`deploy.ts`, `seed-devnet.ts`) and mirrored in the
backend's `dispense()` via `MIN_REGULAR_GAS_PRICE`.

**2. `eth_gasPrice` reports the *regular* floor.** Hardhat/ethers auto-fill `2.5e12`
for everything, so a deployment is always 2× short. That is why deployments **must**
pass explicit overrides — omitting them fails with:

```
contract deployment requires a gas price of at least 5000000000000,
got 2500000000000
```

### Supply is at its cap — and that is fine

`arune` supply sits exactly at `runetoken.MaxSupply` (10,000,000,000 RUNE) from
genesis, because the whole supply is emitted up front (9B premine + 1B reward reserve).
An earlier EVM bug turned every transfer into a mint, so transfers failed once supply
reached the cap; that is **fixed** in `x/evm/keeper/statedb.go` (`CommitAccounts`
settles the net balance change, so ordinary transfers create no coins). No faucet-side
workaround is needed or wanted — raising `MaxSupply` would mask a bug rather than fix it.

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/faucet/tokens` | Network metadata, accepted tokens, live policy + inventory |
| `POST` | `/api/faucet/claim` | Request a dispense |
| `GET` | `/api/faucet/status?walletAddress=&token=` | Cooldown state for the countdown |
| `GET` | `/api/faucet/health` | Chain ID, RPC, dispenser role, pause, gas, Redis |

Error responses are uniform:

```json
{ "error": { "code": "COOLDOWN_ACTIVE",
             "message": "This wallet has already claimed RUNE.",
             "retryAfterSeconds": 82193 } }
```

| Status | Codes |
|---|---|
| 400 | `VALIDATION_FAILED`, `INVALID_ADDRESS`, `TOKEN_NOT_ACCEPTED` |
| 403 | `CAPTCHA_FAILED` |
| 429 | `COOLDOWN_ACTIVE`, `IP_LIMIT_REACHED`, `DAILY_CAP_REACHED` |
| 503 | `PAUSED`, `TOKEN_DISABLED`, `OUT_OF_INVENTORY`, `DISPENSER_NO_GAS` |
| 500 | `WRONG_CHAIN`, `DISPENSER_UNAUTHORISED` |

`retryAfterSeconds` is also sent as the standard `Retry-After` header.

## Switching to testnet

No code changes — the network table is data:

1. Set `HOODIUM_NETWORK=testnet` and `HOODIUM_TESTNET_RPC_URL` in `.env`.
2. `cd contracts && npm run deploy:testnet` (instead of `deploy:devnet`).
3. Re-seed, re-grant the dispenser, restart the backend.

The deploy script **verifies the RPC chain ID** against the network name and
refuses to run on a mismatch, so a wrong `.env` cannot deploy a faucet to the
wrong chain.

## Deploying to a VPS

The faucet runs as a **standalone stack**. Its only tie to the explorer is the
`blockdium.io` link in the UI, which is just a URL.

The VPS needs three outbound reachable things and one inbound:

| | Value |
|---|---|
| Outbound: chain RPC | `https://rpc.hoodium.dev` (already the default) |
| Outbound: explorer | `https://blockdium.io` (links only) |
| Internal: Redis | `redis-cache:6379` on the compose network |
| Inbound: HTTP/HTTPS | just the frontend container (`:8080` → nginx) |

### Step 0 — install Docker + Compose (do this once)

A fresh VPS usually has **neither**. Docker Engine and the Compose plugin are separate
packages, and a Compose *binary* is not the same as the plugin.

```bash
# Debian / Ubuntu
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2
sudo systemctl enable --now docker

# Add yourself to the docker group so `docker` works without sudo
sudo usermod -aG docker "$USER"
newgrp docker        # or log out and back in

# Verify BOTH parts — the plugin is the one that is often missing
docker --version
docker compose version
```

If `docker compose version` fails with `unknown command: docker compose`, the plugin is
missing. Either install `docker-compose-plugin` (Docker's own repo) or use the
standalone `docker-compose` binary and run `docker-compose …` instead.

> ⚠️ Docker's convenience script (`get.docker.com`) is fine, but prefer your distro's
> packages where available — they get security updates through `apt`.

### Steps

```bash
# 1. Clone and configure (on the VPS)
git clone https://github.com/hoodium-io/faucet && cd faucet
cp .env.production .env && chmod 600 .env
#    then fill in: FAUCET_VAULT_ADDRESS, FAUCET_DISPENSER_PRIVATE_KEY,
#    CAPTCHA_SECRET_KEY, CAPTCHA_SITE_KEY, CORS_ORIGINS (real domain)

# 2. Bring the stack up (`-d` = detached, stays running after you disconnect)
docker compose up -d --build

# 3. Confirm all three services are healthy
docker compose ps

# 4. Put TLS in front (nginx/caddy on the host, or a Cloudflare tunnel)
```

### What `docker compose up -d` creates

All three services start together, and Redis is created for you — **no separate Redis
step, and no `scripts/local-redis.sh` on the server.**

| Service | Container name | Restart policy | Persistence |
|---|---|---|---|
| Redis | `hoodium-faucet-redis-cache-1` | `unless-stopped` | named volume `hoodium-faucet_redis-data` |
| API | `hoodium-faucet-backend-api-1` | `unless-stopped` | — |
| Frontend | `hoodium-faucet-frontend-1` | `unless-stopped` | — |

The `hoodium-faucet` prefix comes from `name:` at the top of `docker-compose.yml`. It is
pinned deliberately: without it, compose derives the project name from the **directory**
name, so cloning into `faucet-prod/` instead of `faucet/` would create a *different*
volume and silently start with empty cooldowns.

So Redis **is** always alive on the VPS, by design — that is the opposite of the local
rule, where `scripts/local-redis.sh` deliberately runs it only on demand. `unless-stopped`
means: start at boot, restart after a crash, but stay down if you `docker compose stop`.

⚠️ **Name collision caveat.** The compose container is `hoodium-faucet-redis-cache-1`,
**not** `faucet-redis`. The latter is what `scripts/local-redis.sh` creates locally, and it
publishes host port `6379` — whereas the compose service is **internal only** (no
`ports:` entry), reachable solely by the API container over `faucet-net`. So on the VPS
there is no port `6379` exposed to the host at all, which is the correct posture.

### Managing it afterwards

```bash
docker compose ps                 # status of all three
docker compose logs -f backend-api
docker compose restart backend-api
docker compose down               # stop + remove containers (volume survives)
docker compose down -v            # ALSO deletes the Redis volume (clears cooldowns)
```

**`.env.production` is the VPS template.** It differs from `.env.example` in ways that
matter, and every difference is why the file exists:

| Setting | `.env.example` (local) | `.env.production` (VPS) |
|---|---|---|
| `CORS_ORIGINS` | `http://localhost:3001` | the real `https://` origin |
| `CAPTCHA_PROVIDER` | `none` | **`turnstile`** — startup fails until keys are set |
| `FAUCET_SEED_*` | seeding values | absent — the server does not seed |
| Deploy keys | present | **absent by design** — the VPS cannot deploy |
| `NODE_ENV` | development | `production` (baked into the image) |

Both files are documentation-only templates. Nothing reads `.env.production` at
runtime: `cp .env.production .env` is the step that makes it live, because the backend
loads `.env` and compose reads `.env` from the compose directory.

### What differs from local development

| | Local dev | VPS |
|---|---|---|
| Redis | `./scripts/local-redis.sh`, `--restart no`, stops with the session | compose service, restart policy, named volume |
| Frontend | Vite dev server `:3001` | nginx container `:8080` (+ TLS in front) |
| `CORS_ORIGINS` | `http://localhost:3001` | **the real public origin** |
| CAPTCHA | `none` is acceptable | **must be enabled** |
| Contract deploy | `./scripts/deploy.sh` | same script, run once (admin key never lives on the server) |

⚠️ **Do not put the admin/treasurer key on the VPS.** Only the *dispenser* key belongs
there — it can only `dispense()` within the on-chain policy. Policy changes are made
from your own machine via the admin console, which signs with your wallet.

⚠️ The compose file binds the API to `127.0.0.1:3000`, so only nginx on the same host
can reach it. Keep it that way; do not publish `3000` to the internet.

## Security notes

- **This app runs no node, so node-level RPC hardening is not its concern.** The faucet
  is a plain client: it speaks to a remote RPC over HTTPS and holds only the dispenser
  key. The `personal` JSON-RPC namespace warning (node-side, unauthenticated signing)
  applies to whoever operates the *node* — documented in the chain repo's
  `docs/evm/evm-wallets.md` and `docs/validator.md`, not here.
- The one node-facing fact that *does* matter here: the faucet needs an RPC that serves
  the standard `eth_*` methods. It never calls `personal_*`, `debug_*`, `txpool_*` or
  `miner_*`, so a correctly locked-down public RPC is exactly what it expects.
- `.env` is gitignored. If a key is ever committed, rotate it and revoke the role.
- `contracts/deployments/` is gitignored by default because it records live
  admin/dispenser addresses. Remove that rule if you want them public.
- Set a real CAPTCHA provider (`turnstile` or `recaptcha`) before exposing the
  faucet publicly. `CAPTCHA_PROVIDER=none` is for local devnet only.
- Pause rather than redeploy in an incident: `vault.pause()` stops dispensing
  instantly while still allowing inventory top-ups.

## Known limitations

- **Blockdium (blockdium.io) does not offer contract verification or read/write
  interaction yet** — its own roadmap defers source/ABI UI behind a capability flag.
  So claims and tx hashes link to Blockdium, but the vault is still managed through the
  admin console. `etherscan.customChains` is left empty deliberately rather than
  pointed at endpoints that would 404.
- No automated backend integration tests yet; the contract suite is the
  authoritative coverage.
- The vault's `rescue()` cannot recover an *accepted* token — by design, that
  path is `withdraw()`, so accounting stays honest.
- `MockERC20` is for provisioning inventory on a devnet that has no real ERC-20.
  On testnet with real assets, skip it and deposit the real token instead.


