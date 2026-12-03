import { z } from "zod";

/**
 * Environment schema.
 *
 * Everything the process needs is validated at startup so a misconfigured
 * deployment fails immediately and loudly, instead of at the first claim.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  // Interface the HTTP server binds to. Loopback by default so a local dev run is
  // not reachable from the LAN; set 0.0.0.0 only when something in front of it
  // needs to connect, such as the Docker network or a reverse proxy.
  HOST: z.string().min(1).default("127.0.0.1"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  /** Comma-separated list of allowed browser origins. */
  CORS_ORIGINS: z.string().default("http://localhost:3001"),

  // --- Hoodium chain ---
  /**
   * Network key: selects chain ID + display metadata.
   *
   * `mainnet` is intentionally NOT a valid value. A faucet distributes tokens
   * with no value; on mainnet those tokens are real money. Rejecting it at
   * schema level means the process refuses to start rather than serving claims
   * against a chain where every claim is a funds leak.
   */
  HOODIUM_NETWORK: z.enum(["devnet", "testnet"]).default("devnet"),
  /** EVM JSON-RPC endpoint. Defaults to the public devnet RPC. */
  HOODIUM_RPC_URL: z.string().url().default("https://rpc.hoodium.dev"),

  // --- Vault ---
  /** Deployed FaucetVault address. */
  FAUCET_VAULT_ADDRESS: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte hex address"),
  /** Hot key holding DISPENSER_ROLE. Never a custody key. */
  FAUCET_DISPENSER_PRIVATE_KEY: z
    .string()
    .regex(/^(0x)?[0-9a-fA-F]{64}$/, "must be a 32-byte hex private key"),

  // --- Redis ---
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),

  // --- Anti-abuse ---
  /**
   * Short per-wallet lock, in seconds.
   *
   * This is NOT the claim cooldown — that lives on-chain in `tokenConfig` and is
   * the single source of truth. This only stops a double-submit from spending gas
   * and racing the same wallet twice while the first transaction is still in
   * flight. It must stay well under the on-chain cooldown so it never masks a
   * shorter cooldown that was configured on the contract.
   */
  CLAIM_LOCK_SECONDS: z.coerce.number().int().nonnegative().default(60),
  /** Max claims per IP per window. */
  IP_MAX_CLAIMS: z.coerce.number().int().positive().default(5),
  /** IP rate-limit window in seconds. */
  IP_WINDOW_SECONDS: z.coerce.number().int().positive().default(86_400),

  // --- CAPTCHA (optional; ENABLED only when a secret is present) ---
  CAPTCHA_PROVIDER: z.enum(["none", "turnstile", "recaptcha"]).default("none"),
  CAPTCHA_SECRET_KEY: z.string().optional(),
  /** Public site key. Safe to expose to browsers; required by the frontend. */
  CAPTCHA_SITE_KEY: z.string().optional(),

  // --- Gas ---
  /** Priority fee in gwei used as a FLOOR; the chain minimum usually dominates. */
  GAS_PRIORITY_FEE_GWEI: z.coerce.number().nonnegative().default(1),
  /**
   * Chain minimum gas price for a REGULAR transaction, in arune per gas.
   *
   * Hoodium's two-tier model (`app/ante/evm/deployment_fee.go`) — these are
   * `x/feemarket` params and governance-adjustable, so they are configurable here
   * rather than hardcoded. Defaults match the live devnet.
   *
   * The floor must be expressed in the EIP-1559 *priority tip*: the ante handler
   * checks `min(maxFeePerGas, baseFee + maxPriorityFeePerGas)`, so a low tip
   * cannot be compensated by a high max fee.
   */
  MIN_REGULAR_GAS_PRICE: z.coerce.number().int().nonnegative().default(2_500_000_000_000),
  /** Optional hard gas limit per dispense; 0 means "estimate". */
  GAS_LIMIT: z.coerce.number().int().nonnegative().default(0),
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * Chain metadata for the Hoodium networks a faucet may serve.
 *
 * Verified against `hoodium/docs/networks.md` and `hoodium/utils/utils.go`:
 * the Cosmos chain-id is `rune_<evmChainId>` with a `-1` revision suffix, and
 * the EVM chain ID is the bare number. RUNE is the 18-decimal gas token.
 *
 * Mainnet (6590) is absent by design — see the note on `HOODIUM_NETWORK`.
 */
export interface NetworkMeta {
  key: "devnet" | "testnet";
  chainId: number;
  cosmosChainId: string;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  /** Block explorer base URL (Blockdium), or null when none is configured. */
  explorerUrl: string | null;
}

export const NETWORKS: Record<NetworkMeta["key"], NetworkMeta> = {
  devnet: {
    key: "devnet",
    chainId: 6592,
    cosmosChainId: "rune_6592-1",
    name: "Hoodium Devnet",
    nativeCurrency: { name: "RUNE", symbol: "RUNE", decimals: 18 },
    // Blockdium — the Hoodium explorer. Route shapes (verified against the
    // frontend's router): /txs/:hash, /blocks/:height, /addresses/:addr.
    explorerUrl: "https://blockdium.io",
  },
  testnet: {
    key: "testnet",
    chainId: 6591,
    cosmosChainId: "rune_6591-1",
    name: "Hoodium Testnet",
    nativeCurrency: { name: "RUNE", symbol: "RUNE", decimals: 18 },
    explorerUrl: "https://blockdium.io",
  },
};

/**
 * Hoodium mainnet EIP-155 chain ID.
 *
 * Present only so the running process can refuse it: even with a valid devnet
 * config, an RPC URL pointed at mainnet must be rejected before the dispenser
 * key is ever used. This is the last line of defence against a `.env` typo
 * turning the faucet into a mainnet money leak.
 */
export const MAINNET_CHAIN_ID = 6590;

/** Fully-resolved, validated application config. */
export interface AppConfig {
  env: Env["NODE_ENV"];
  port: number;
  /** Interface the HTTP server binds to. */
  host: string;
  logLevel: Env["LOG_LEVEL"];
  corsOrigins: string[];
  network: NetworkMeta;
  rpcUrl: string;
  vaultAddress: string;
  dispenserPrivateKey: string;
  redisUrl: string;
  cooldowns: { lockSeconds: number; ipMaxClaims: number; ipWindowSeconds: number };
  captcha: { provider: Env["CAPTCHA_PROVIDER"]; secretKey: string | null; siteKey: string | null };
  gas: { priorityFeeGwei: number; minRegularGasPrice: bigint; gasLimit: number };
}

/**
 * Parses and validates process env.
 * @throws when a required value is missing or malformed.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  const e = parsed.data;

  if (e.CAPTCHA_PROVIDER !== "none" && !e.CAPTCHA_SECRET_KEY) {
    throw new Error(
      `CAPTCHA_PROVIDER=${e.CAPTCHA_PROVIDER} requires CAPTCHA_SECRET_KEY to be set.`,
    );
  }

  // The site key is public, but the widget cannot render without it. Failing at
  // startup is far better than a silently broken claim button.
  if (e.CAPTCHA_PROVIDER !== "none" && !e.CAPTCHA_SITE_KEY) {
    throw new Error(
      `CAPTCHA_PROVIDER=${e.CAPTCHA_PROVIDER} requires CAPTCHA_SITE_KEY to be set (the public key).`,
    );
  }

  return {
    env: e.NODE_ENV,
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    corsOrigins: e.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean),
    network: NETWORKS[e.HOODIUM_NETWORK],
    rpcUrl: e.HOODIUM_RPC_URL,
    vaultAddress: e.FAUCET_VAULT_ADDRESS,
    dispenserPrivateKey: e.FAUCET_DISPENSER_PRIVATE_KEY,
    redisUrl: e.REDIS_URL,
    cooldowns: {
      lockSeconds: e.CLAIM_LOCK_SECONDS,
      ipMaxClaims: e.IP_MAX_CLAIMS,
      ipWindowSeconds: e.IP_WINDOW_SECONDS,
    },
    captcha: {
      provider: e.CAPTCHA_PROVIDER,
      secretKey: e.CAPTCHA_SECRET_KEY ?? null,
      siteKey: e.CAPTCHA_SITE_KEY ?? null,
    },
    gas: {
      priorityFeeGwei: e.GAS_PRIORITY_FEE_GWEI,
      minRegularGasPrice: BigInt(e.MIN_REGULAR_GAS_PRICE),
      gasLimit: e.GAS_LIMIT,
    },
  };
}
