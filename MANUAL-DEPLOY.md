# Manual Deploy

The steps `scripts/deploy.sh` automates, written out so you can run each one by hand
when you want to see or vary an individual stage.

## Contracts and first run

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

## RPC

Default is the **public devnet**: `https://rpc.hoodium.dev` (chain ID 6592,
`Hoodium/0.5.1`). Set `HOODIUM_RPC_URL` to retarget it.

For isolated contract work there is also `hoodiumDevnetLocal` (same chain ID,
`http://127.0.0.1:8545`), so a local node stays available without touching the
shared chain:

```bash
cd contracts && npx hardhat run scripts/deploy.ts --network hoodiumDevnetLocal
```

## Keeping the backend and frontend alive

Two options. Compose is the least work; systemd is what you use when the Compose
plugin isn't available on the host.

### Option 1 — Docker Compose (recommended)

```bash
docker compose up -d --build
docker compose ps
```

All three services carry `restart: unless-stopped`, so they come back after a
reboot or a crash. They stay *down* only if you stop them deliberately
(`docker compose stop`), which is what you want.

```bash
docker compose logs -f backend-api      # follow the API log
docker compose restart backend-api      # restart one service
docker compose down                     # stop all, keep the Redis volume
```

Note `docker compose down -v` deletes the Redis volume, which wipes the claim
audit log and every in-flight lock. Use plain `down` for routine deploys.

### Option 2 — systemd (no Compose needed)

The frontend is static, so nginx serves it — there is no frontend *process* to keep
alive. Only the backend needs a unit. Build once, then:

```bash
# Build the SPA (nginx serves frontend/dist; see nginx-setup.sh)
cd /opt/faucet/frontend && npm ci && npm run build

# Backend unit
sudo tee /etc/systemd/system/hoodium-faucet-api.service > /dev/null <<'UNIT'
[Unit]
Description=Hoodium Faucet API
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
User=faucet
WorkingDirectory=/opt/faucet/backend
EnvironmentFile=/opt/faucet/.env
ExecStart=/usr/bin/node dist/server.js
Restart=always
RestartSec=5
# Hardening: the API needs no privileges beyond writing its log stream.
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable --now hoodium-faucet-api
```

`npm run build` in `backend/` produces `dist/server.js`; the unit runs the compiled
output rather than a dev watcher, which is what you want in production.

**Check the node path first.** The unit hardcodes `/usr/bin/node`, which is correct for
a distro package but wrong if node came from nvm/asdf/Volta:

```bash
command -v node          # e.g. /usr/bin/node, or /home/faucet/.nvm/...
```

If it isn't `/usr/bin/node`, edit the `ExecStart` line to the real path. A unit file
that points at a missing binary fails with `status=203/EXEC`, and the service will
never start.

```bash
systemctl status hoodium-faucet-api
journalctl -u hoodium-faucet-api -f
sudo systemctl restart hoodium-faucet-api
```

**Redis** still needs to run. Either start the container with a restart policy:

```bash
docker run -d --name faucet-redis --restart unless-stopped \
  -p 127.0.0.1:6379:6379 -v faucet-redis-data:/data redis:7-alpine \
  redis-server --appendonly yes
```

or install it natively: `apt install redis-server && systemctl enable --now redis-server`.

### Then put TLS in front

```bash
sudo DOMAIN=faucet.hoodium.dev CERT_EMAIL=ops@hoodium.io bash scripts/nginx-setup.sh
```

nginx serves the SPA and proxies `/api/` to `127.0.0.1:3000`, so the browser sees a
single origin and CORS never comes into play.
