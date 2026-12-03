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
