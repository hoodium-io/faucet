import { useState } from "react";
import { parseUnits, isAddress } from "ethers";
import type { AdminState } from "./useAdmin";
import { Panel, Field } from "./parts";
import { DepositTokenForm } from "./DepositTokenForm";
import { formatAmount } from "@/lib/format";
import { NATIVE_TOKEN } from "@/lib/vaultAbi";

/**
 * Parses a decimal amount, returning null on bad input.
 * Shared by both deposit paths so the guard cannot drift.
 */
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
 * Inventory management.
 *
 * Covers the three treasurer actions: deposit native RUNE, deposit an ERC-20, and
 * withdraw. The ERC-20 path is two transactions (approve, then deposit) because
 * that is what the token standard requires — the panel says so rather than
 * silently doing both, so the operator knows they will sign twice.
 */
export function InventoryPanel({ admin }: { admin: AdminState }) {
  const { tokens, submit, tx, address } = admin;

  const [nativeAmount, setNativeAmount] = useState("");
  const [withdrawToken, setWithdrawToken] = useState("");
  const [withdrawTo, setWithdrawTo] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");

  const busy = tx.kind === "signing" || tx.kind === "pending";
  const canWrite = Boolean(address) && !admin.wrongNetwork && !busy;


  /** Deposits native RUNE. */
  const handleDepositNative = async () => {
    const value = safeParseUnits(nativeAmount, 18);
    if (value === null) return;

    const ok = await submit("Deposit RUNE", (v) => v.depositNative(value));
    if (ok) setNativeAmount("");
  };


  /** Withdraws inventory. */
  const handleWithdraw = async () => {
    const row = tokens.find(
      (t) => t.meta.address.toLowerCase() === withdrawToken.toLowerCase(),
    );
    const decimals = row?.meta.decimals ?? 18;

    const amount = safeParseUnits(withdrawAmount, decimals);
    if (amount === null || !isAddress(withdrawTo)) return;

    const ok = await submit("Withdraw", (v) => v.withdraw(withdrawToken, withdrawTo, amount));
    if (ok) setWithdrawAmount("");
  };

  return (
    <Panel
      title="Inventory"
      description="Deposits require TREASURER_ROLE. Depositing is allowed while the vault is paused."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        {/* ---------------- Native RUNE ---------------- */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Deposit RUNE
          </h3>

          <Field
            label="Amount (RUNE)"
            hint="Calls depositNative(), which emits the deposit event."
          >
            <input
              className="faucet-input mono"
              value={nativeAmount}
              onChange={(e) => setNativeAmount(e.target.value)}
              placeholder="100"
              inputMode="decimal"
            />
          </Field>

          <button
            type="button"
            onClick={() => void handleDepositNative()}
            disabled={!canWrite || nativeAmount.trim() === ""}
            className="faucet-button"
          >
            Deposit RUNE
          </button>

          <p className="text-[11px] text-slate-500">
            Do not send RUNE with a plain transfer from a non-treasurer account —{" "}
            <span className="mono">receive()</span> rejects it.
          </p>
        </div>

        {/* ---------------- ERC-20 ---------------- */}
        <div>
          <DepositTokenForm admin={admin} />
        </div>
        {/* ---------------- Withdraw ---------------- */}
        <div className="space-y-3 lg:col-span-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Withdraw inventory
          </h3>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Token">
              <select
                className="faucet-input"
                value={withdrawToken}
                onChange={(e) => setWithdrawToken(e.target.value)}
              >
                <option value="">Select a token…</option>
                {tokens.map((row) => (
                  <option key={row.meta.address} value={row.meta.address}>
                    {row.meta.symbol} — {formatAmount(String(row.status.available))}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Recipient">
              <input
                className="faucet-input mono"
                value={withdrawTo}
                onChange={(e) => setWithdrawTo(e.target.value)}
                placeholder="0x…"
                spellCheck={false}
              />
            </Field>

            <Field label="Amount">
              <input
                className="faucet-input mono"
                value={withdrawAmount}
                onChange={(e) => setWithdrawAmount(e.target.value)}
                placeholder="0"
                inputMode="decimal"
              />
            </Field>
          </div>

          <button
            type="button"
            onClick={() => void handleWithdraw()}
            disabled={
              !canWrite || !withdrawToken || !isAddress(withdrawTo) || withdrawAmount.trim() === ""
            }
            className="faucet-button"
          >
            Withdraw
          </button>

          <p className="text-[11px] text-slate-500">
            To withdraw RUNE, select the native token entry. Its address is the sentinel{" "}
            <span className="mono">{NATIVE_TOKEN}</span>.
          </p>
        </div>
      </div>
    </Panel>
  );
}
