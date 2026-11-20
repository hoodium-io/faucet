import { useState } from "react";
import { parseUnits, formatUnits, isAddress } from "ethers";
import type { AdminState } from "./useAdmin";
import { Field } from "./parts";
import { formatAmount } from "@/lib/format";

/** Parses a decimal amount, returning null on bad input. */
function safeParseUnits(value: string, decimals: number): bigint | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  try {
    const parsed = parseUnits(trimmed, decimals);
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Deposit ERC-20 inventory.
 *
 * Defaults to a DROPDOWN of tokens already registered on the vault, because that
 * is the common case: register a token's policy first (Token policy panel), then
 * fund it here. Re-typing the address you just added is needless friction — and it
 * is what made "I added it but nothing shows up" look like a failure, when in fact
 * adding a policy and depositing inventory are two separate steps.
 *
 * A manual-entry mode remains for a token with no policy yet (seeding ahead of
 * enabling claims is legitimate).
 */
export function DepositTokenForm({ admin }: { admin: AdminState }) {
  const { tokens, vaultAddress, submit, tx, erc20, address } = admin;

  const [manual, setManual] = useState(false);
  const [selected, setSelected] = useState("");
  const [erc20Address, setErc20Address] = useState("");
  const [amount, setAmount] = useState("");
  const [meta, setMeta] = useState<{ symbol: string; name: string; decimals: number } | null>(
    null,
  );
  const [balance, setBalance] = useState<bigint | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);

  const busy = tx.kind === "signing" || tx.kind === "pending";
  const canWrite = Boolean(address) && !admin.wrongNetwork && !busy;

  // In dropdown mode the metadata is already known from the vault's token list.
  const chosen = tokens.find((t) => t.meta.address.toLowerCase() === selected.toLowerCase());
  const effective = manual
    ? meta && !metaError
      ? meta
      : null
    : chosen
      ? { symbol: chosen.meta.symbol, name: chosen.meta.name, decimals: chosen.meta.decimals }
      : null;

  const tokenAddress = manual ? erc20Address : selected;

  /** Reads metadata for a manually entered address. */
  const lookup = async (candidate: string) => {
    setMeta(null);
    setBalance(null);
    setMetaError(null);

    if (!isAddress(candidate)) return;

    const token = erc20(candidate);
    if (!token) return;

    setMetaLoading(true);
    try {
      const m = await token.metadata();
      if (m.symbol === "UNKNOWN") {
        setMetaError("That address does not look like an ERC-20 (no symbol()).");
        return;
      }
      setMeta(m);
      if (address) setBalance(await token.balanceOf(address).catch(() => null));
    } catch {
      setMetaError("Could not read token metadata from that address.");
    } finally {
      setMetaLoading(false);
    }
  };

  const deposit = async () => {
    if (!effective || !isAddress(tokenAddress)) return;

    const value = safeParseUnits(amount, effective.decimals);
    if (value === null) return;

    const token = erc20(tokenAddress);
    if (!token || !address) return;

    const allowance = await token.allowance(address, vaultAddress).catch(() => 0n);

    if (allowance < value) {
      const approved = await submit("Approve token", () => token.approve(vaultAddress, value));
      if (!approved) return;
    }

    const ok = await submit("Deposit token", (v) => v.depositERC20(tokenAddress, value));
    if (ok) {
      setAmount("");
      if (manual) setBalance(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          Deposit ERC-20
        </h3>
        <button
          type="button"
          onClick={() => {
            setManual((m) => !m);
            setMeta(null);
            setBalance(null);
            setMetaError(null);
          }}
          className="text-[11px] text-slate-500 underline hover:text-accent-300"
        >
          {manual ? "Pick from list" : "Enter an address instead"}
        </button>
      </div>

      {manual ? (
        <Field label="Token address" hint="For a token with no policy on the vault yet.">
          <input
            className="faucet-input mono"
            value={erc20Address}
            onChange={(e) => {
              setErc20Address(e.target.value);
              void lookup(e.target.value);
            }}
            placeholder="0x…"
            spellCheck={false}
          />
        </Field>
      ) : (
        <Field
          label="Token"
          hint={
            tokens.filter((t) => !t.meta.isNative).length === 0
              ? "No ERC-20s registered yet — add one in the Token policy panel first."
              : "Only tokens registered on the vault are listed."
          }
        >
          <select
            className="faucet-input"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">Select a token…</option>
            {tokens
              .filter((t) => !t.meta.isNative)
              .map((row) => (
                <option key={row.meta.address} value={row.meta.address}>
                  {row.meta.symbol} — {formatAmount(String(row.status.available))} in vault
                </option>
              ))}
          </select>
        </Field>
      )}

      {metaLoading && <p className="text-[11px] text-slate-500">Reading token…</p>}

      {metaError && (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {metaError}
        </p>
      )}

      {effective && (
        <p className="rounded-lg border border-ink-700 bg-ink-850 px-3 py-2 text-xs text-slate-400">
          <span className="font-semibold text-slate-200">{effective.symbol}</span> ·{" "}
          {effective.name} · <span className="mono">{effective.decimals}</span> decimals
          {balance !== null && (
            <>
              {" · your balance "}
              <span className="mono">
                {formatAmount(formatUnits(balance, effective.decimals))}
              </span>
            </>
          )}
        </p>
      )}

      <Field label="Amount" hint="In whole units — decimals are applied automatically.">
        <input
          className="faucet-input mono"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="250000"
          inputMode="decimal"
        />
      </Field>

      <button
        type="button"
        onClick={() => void deposit()}
        disabled={!canWrite || !effective || !isAddress(tokenAddress) || amount.trim() === ""}
        className="faucet-button"
      >
        Approve &amp; deposit
      </button>

      <p className="text-[11px] text-slate-500">
        Two signatures on the first deposit (approve, then deposit); one afterwards if the
        allowance still covers the amount.
      </p>
    </div>
  );
}
