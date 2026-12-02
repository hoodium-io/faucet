#!/usr/bin/env bash
# ==============================================================================
# Hoodium faucet — devnet bring-up (interactive)
# ==============================================================================
# Runs the full sequence in the right order and stops on the first failure:
#
#   1. collect   — prompt for keys / policy (prefilled from .env when present)
#   2. preflight — validate key formats, refuse mainnet, verify chain ID 6592
#   3. compile   — hardhat build (needed by deploy + verify:abi)
#   4. verify:abi— proves the admin console's ABI matches the contract
#   5. deploy    — deploy FaucetVault, grant dispenser, apply policy
#   6. fund      — give the dispenser RUNE for gas
#   7. seed      — deposit inventory
#   8. status    — print live vault state
#
# Usage:
#   ./scripts/devnet-up.sh              # interactive
#   ./scripts/devnet-up.sh --yes        # accept every .env value without prompting
#
# Every prompt shows the current .env value (if any) and takes it when you press
# Enter, so re-running against an existing .env is a series of Enters.
# Private keys are read with echo OFF and are never written to disk by this script.
#
# PREREQUISITES this script does NOT do:
#   - Redis running (only the backend needs it)
#   - starting the backend/frontend
#
# Exit codes: 0 success, 1 preflight failure, otherwise the failing step's code.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACTS="$ROOT/contracts"
ENV_FILE="$ROOT/.env"

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }
info() { printf '  %s\n' "$1"; }
fail() { printf '\033[1;31mERROR:\033[0m %s\n' "$1" >&2; exit 1; }

ASSUME_YES="false"
for arg in "$@"; do
  case "$arg" in
    -y|--yes) ASSUME_YES="true" ;;
    -h|--help) sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown argument: $arg (try --help)" ;;
  esac
done

# ------------------------------------------------------------------ 1. collect
step "Configuration"

# Load existing values first so prompts can show them as defaults. `set -a` exports
# them, which is what the child scripts (hardhat, seed, deploy) rely on.
#
# Values already present in the ENVIRONMENT win over the file: a caller doing
# `HOODIUM_RPC_URL=... ./devnet-up.sh --yes` (or CI) must not be silently
# overridden by a stale `.env`. Snapshot them, source the file, then restore.
if [ -f "$ENV_FILE" ]; then
  _preset_rpc="${HOODIUM_RPC_URL:-}"

  # shellcheck disable=SC1090
  set -a; . "$ENV_FILE"; set +a

  # Restore any value that was explicitly provided by the caller.
  [ -n "$_preset_rpc" ] && HOODIUM_RPC_URL="$_preset_rpc"
  unset _preset_rpc

  info "loaded existing values from .env (press Enter to keep each)"
else
  info "no .env yet — values will be collected below"
fi

tty_in="false"
[ -t 0 ] && tty_in="true"

# Prompts a value, showing the current one as the default.
#   ask <VAR_NAME> <prompt> [secret|optional]
#
# "optional" values fall back to the built-in default below instead of failing, so
# a non-interactive run only demands the genuinely required inputs (keys).
ask() {
  local var="$1" prompt="$2" kind="${3:-}"
  local current="${!var:-}"
  local shown=""

  if [ -n "$current" ]; then
    if [ "$kind" = "secret" ]; then
      shown="[set, ${#current} chars]"
    else
      shown="[$current]"
    fi
  fi

  # Non-interactive (piped) or --yes: keep whatever we already have.
  if [ "$ASSUME_YES" = "true" ] || [ "$tty_in" = "false" ]; then
    if [ -z "$current" ] && [ "$kind" != "optional" ]; then
      fail "$var is required but there is no TTY to prompt"
    fi
    printf '  %-32s %s\n' "$prompt" "${shown:-[default]}"
    if [ -n "$current" ]; then export "$var"; fi
    # Explicit 0: a bare `return` would propagate the failed `[ -n ]` test and
    # `set -e` would abort the whole script on the first optional blank.
    return 0
  fi

  local answer=""
  if [ "$kind" = "secret" ]; then
    printf '  %s %s: ' "$prompt" "$shown" >&2
    IFS= read -rs answer || true
    printf '\n' >&2
  else
    printf '  %s %s: ' "$prompt" "$shown" >&2
    IFS= read -r answer || true
  fi

  if [ -z "$answer" ]; then
    if [ -z "$current" ] && [ "$kind" != "optional" ]; then
      fail "$var is required"
    fi
    answer="$current"
  fi

  if [ -n "$answer" ]; then export "$var=$answer"; fi
  return 0
}

export HOODIUM_RPC_URL="${HOODIUM_RPC_URL:-https://rpc.hoodium.dev}"

ask HOODIUM_RPC_URL              "RPC URL"
ask HOODIUM_DEVNET_PRIVATE_KEY   "Deployer key (funded)" secret
ask FAUCET_DISPENSER_PRIVATE_KEY "Dispenser key (separate)" secret
ask FAUCET_ADMIN_ADDRESS         "Vault admin [blank = deployer]" optional
ask FAUCET_NATIVE_DRIP           "RUNE drip per claim" optional
ask FAUCET_SEED_NATIVE_RUNE      "RUNE inventory to deposit" optional
ask FAUCET_DISPENSER_GAS_RUNE    "RUNE to fund the dispenser" optional
ask FAUCET_SEED_DEPLOY_MOCKS     "Deploy mock ERC-20s? (true/false)" optional

export FAUCET_NATIVE_DRIP="${FAUCET_NATIVE_DRIP:-1}"
export FAUCET_SEED_NATIVE_RUNE="${FAUCET_SEED_NATIVE_RUNE:-0}"
export FAUCET_DISPENSER_GAS_RUNE="${FAUCET_DISPENSER_GAS_RUNE:-10}"
export FAUCET_SEED_DEPLOY_MOCKS="${FAUCET_SEED_DEPLOY_MOCKS:-false}"

RPC="$HOODIUM_RPC_URL"

# Keep Hardhat's per-network variable in step with the resolved RPC. The Hardhat
# scripts read `HOODIUM_DEVNET_RPC_URL`, so without this a prompt/env override would
# apply to the preflight check but not to the deploy — they must agree.
export HOODIUM_DEVNET_RPC_URL="$RPC"

# ---------------------------------------------------------------- 2. preflight
step "Preflight"
printf '  rpc        : %s\n' "$RPC"

[ -n "${FAUCET_DISPENSER_PRIVATE_KEY:-}" ] || fail "FAUCET_DISPENSER_PRIVATE_KEY is empty"
[ -n "${HOODIUM_DEVNET_PRIVATE_KEY:-}" ]   || fail "HOODIUM_DEVNET_PRIVATE_KEY is empty"

# Format-check both keys. ethers accepts a comma-separated list for the deployer, so
# only the first entry is validated. A malformed key otherwise fails much later with
# an obscure ethers error, after gas has been considered.
key_ok() { [[ "$1" =~ ^(0x)?[0-9a-fA-F]{64}$ ]]; }

DEPLOY_KEY_FIRST="${HOODIUM_DEVNET_PRIVATE_KEY%%,*}"
DEPLOY_KEY_FIRST="$(echo "$DEPLOY_KEY_FIRST" | tr -d '[:space:]')"

key_ok "$FAUCET_DISPENSER_PRIVATE_KEY" \
  || fail "FAUCET_DISPENSER_PRIVATE_KEY is not a 32-byte hex key (64 hex chars, optional 0x)"
key_ok "$DEPLOY_KEY_FIRST" \
  || fail "HOODIUM_DEVNET_PRIVATE_KEY is not a 32-byte hex key (64 hex chars, optional 0x)"

# Refuse to reuse one key for both roles.
if [ "$FAUCET_DISPENSER_PRIVATE_KEY" = "$DEPLOY_KEY_FIRST" ]; then
  fail "the dispenser key must NOT be the deployer key (custody != signing)"
fi

CHAIN_ID="$(curl -s -m 10 -X POST -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' "$RPC" \
  | sed -n 's/.*"result":"\([^"]*\)".*/\1/p')" || true

[ -n "${CHAIN_ID:-}" ] || fail "no response from $RPC — is the node reachable?"

DEC=$((CHAIN_ID))
printf '  chain id   : %s (dec %s)\n' "$CHAIN_ID" "$DEC"

if [ "$DEC" -eq 6590 ]; then
  fail "RPC is Hoodium MAINNET (6590). A faucet must never dispense mainnet tokens."
fi
[ "$DEC" -eq 6592 ] || fail "expected devnet chain id 6592, got $DEC"

cd "$CONTRACTS"

# ------------------------------------------------------------------ 3. compile
step "Compile contracts"
npm run build

# --------------------------------------------------------------- 4. verify ABI
step "Verify admin-console ABI matches the artifact"
npm run verify:abi

# -------------------------------------------------------------------- 5. deploy
step "Deploy FaucetVault + grant dispenser + apply policy"
npm run deploy:devnet

DEPLOYMENT="$CONTRACTS/deployments/hoodiumDevnet.json"
[ -f "$DEPLOYMENT" ] || fail "deploy did not write $DEPLOYMENT"

VAULT="$(python3 -c "import json;print(json.load(open('$DEPLOYMENT'))['contracts']['FaucetVault'])")"
DISPENSER_ADDR="$(python3 -c "import json;d=json.load(open('$DEPLOYMENT'));print(d.get('dispenser') or '')")"
printf '  vault      : %s\n' "$VAULT"
printf '  dispenser  : %s\n' "${DISPENSER_ADDR:-<none>}"

# ------------------------------------------------------- 5b. fund the dispenser
# The dispenser signs every claim, so it needs RUNE for gas. It holds
# DISPENSER_ROLE but starts at a zero balance — without this the first claim fails
# with "insufficient funds", long after the deployment looked successful.
if [ -n "$DISPENSER_ADDR" ]; then
  step "Fund the dispenser with gas money"

  DISP_BAL="$(curl -s -m 5 -X POST -H 'Content-Type: application/json' \
    --data "{\"jsonrpc\":\"2.0\",\"method\":\"eth_getBalance\",\"params\":[\"$DISPENSER_ADDR\",\"latest\"],\"id\":1}" "$RPC" \
    | sed -n 's/.*"result":"\([^"]*\)".*/\1/p')"
  DISP_WEI=$((DISP_BAL))

  if [ "$DISP_WEI" -eq 0 ]; then
    TOPUP_RUNE="${FAUCET_DISPENSER_GAS_RUNE:-10}"
    printf '  balance    : 0 — sending %s RUNE from the deployer\n' "$TOPUP_RUNE"
    FAUCET_FUND_ADDRESS="$DISPENSER_ADDR" FAUCET_FUND_RUNE="$TOPUP_RUNE" \
      npx hardhat run scripts/fund-dispenser.ts --network hoodiumDevnet
  else
    printf '  balance    : %s wei (already funded, skipping)\n' "$DISP_WEI"
  fi
fi

# ---------------------------------------------------------------------- 6. seed
step "Seed inventory"

printf '  RUNE to deposit : %s\n' "${FAUCET_SEED_NATIVE_RUNE:-0}"
printf '  mock ERC-20s    : %s\n' "${FAUCET_SEED_DEPLOY_MOCKS:-false}"

if [ "${FAUCET_SEED_DEPLOY_MOCKS:-false}" != "true" ]; then
  printf '  (only native RUNE is seeded; the seed script is idempotent, so re-running\n'
  printf '   with mock ERC-20s enabled will not duplicate existing tokens)\n'
fi

# Idempotent: mock tokens already present in the deployment file are skipped.
npm run seed:devnet

# -------------------------------------------------------------------- 7. status
step "Live vault state"
npm run status:devnet

step "Done"
cat <<EOF

Next steps.

  1. Add this to .env (repo root) — the backend reads it at startup:
       FAUCET_VAULT_ADDRESS=$VAULT

  2. Start Redis (the backend refuses to run without it):
       docker run -d --name faucet-redis -p 6379:6379 redis:7-alpine

  3. Start the API and the UI. `dev` is hot-reload; `start` serves a built bundle
     (run the matching `build` first):
       cd backend  && npm run dev      # :3000
       cd frontend && npm run dev      # :3001  (proxies /api)

       production:
       cd backend  && npm run build && npm start
       cd frontend && npm run build && npm start

  4. Open the admin console:  http://localhost:3001/#/admin

EOF
