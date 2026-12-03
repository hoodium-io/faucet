import { useState } from "react";
import { hasInjectedWallet, watchAsset } from "@/lib/wallet";
import type { TokenInfo } from "@/lib/types";

interface AddTokenButtonProps {
  /** The token to register in the wallet. Must be an ERC-20. */
  token: TokenInfo;
}

/**
 * MetaMask's fox mark.
 *
 * Inlined rather than loaded from a CDN: it keeps the page free of third-party
 * requests (the CSP allows only the CAPTCHA domains) and renders instantly.
 */
function MetaMaskIcon() {
  return (
    <svg
      viewBox="0 0 32 32"
      className="h-4 w-4 shrink-0"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M29.5 3L17.8 11.6l2.2-5.1z" fill="#E2761B" />
      <path d="M2.5 3l11.6 8.7-2.1-5.2z" fill="#E4761B" />
      <path d="M25.3 21.8l-3.1 4.8 6.7 1.8 1.9-6.5zM1.2 21.9L3 28.4l6.7-1.8-3.1-4.8z" fill="#E4761B" />
      <path d="M9.4 14.4l-1.9 2.9 6.6.3-.2-7.1zM22.6 14.4l-4.6-4-.1 7.2 6.6-.3zM9.7 26.6l4-1.9-3.4-2.7zM18.3 24.7l4 1.9-.6-4.6z" fill="#E4761B" />
      <path d="M22.3 26.6l-4-1.9.3 2.6v1.1zM9.7 26.6l3.7 1.8v-1.1l.3-2.6z" fill="#D7C1B3" />
      <path d="M13.5 20.2l-3.3-.9 2.3-1.1zM18.5 20.2l1-2 2.3 1.1z" fill="#233447" />
      <path d="M9.7 26.6l.6-4.8-3.7.1zM21.7 21.8l.6 4.8 3.1-4.7zM24.5 17.3l-6.6.3.6 3.4 1-2 2.3 1.1zM10.2 19.3l2.3-1.1 1 2 .6-3.4-6.6-.3z" fill="#CD6116" />
      <path d="M7.5 17.3l2.8 5.4-.1-2.7zM22.5 20l-.1 2.7 2.8-5.4zM14.1 17.6l-.6 3.4.8 4 .2-5.3zM17.9 17.6l-.4 2.1.2 5.3.8-4z" fill="#E4751F" />
      <path d="M18.5 20.2l-.8 4 1.6 1.1 2.3-1.9.1-2.7zM10.2 19.3l.1 2.7 2.3 1.9 1.6-1.1-.8-4z" fill="#F6851B" />
      <path d="M18.6 28.4v-1.1l-.3-.3h-3.2l-.3.3v1.1l-3.7-1.8 1.3 1.1 2.6 1.8h3.3l2.6-1.8 1.3-1.1z" fill="#C0AD9E" />
      <path d="M18.3 24.7l-1.6-1.1h-1.4l-1.6 1.1-.3 2.6.3-.3h3.2l.3.3z" fill="#161616" />
      <path d="M30 11.3l1-4.8L29.5 3l-11.2 8.3 4.3 3.6 6.1 1.8 1.3-1.6-1.4-1 1.1-1-1.4-1z" fill="#763D16" />
      <path d="M1 6.5l1 4.8-.6.5 1.1 1-1 .9 1.3 1.6 6.1-1.8L13.2 11 2 3z" fill="#763D16" />
      <path d="M28.7 16.7l-6.1-1.8 1.9 2.8-2.8 5.4 3.7-.1h2.4zM9.4 14.9l-6.1 1.8-1.1 6.3h2.4l3.7.1L5.5 17.7zM18.5 15.6l.4-6.6 1.7-4.7h-7.6l1.7 4.7.4 6.6.2 2.1v5.3h1.4l.2-5.3z" fill="#F6851B" />
    </svg>
  );
}

type State =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "added" }
  | { kind: "error"; message: string };

/**
 * Registers a token in the user's wallet so it appears in their asset list.
 *
 * Native RUNE needs no such step — it is the chain's gas token, so wallets show it
 * on their own as soon as Hoodium is added. Showing a "add token" control for it
 * would be misleading, which is why this renders nothing for a native token.
 *
 * `wallet_watchAsset` never moves funds and always prompts in the wallet, so this is
 * safe to expose on the public page.
 */
export function AddTokenButton({ token }: AddTokenButtonProps) {
  const [state, setState] = useState<State>({ kind: "idle" });

  // Nothing to register, or no wallet to register it in.
  if (token.isNative) return null;

  if (!hasInjectedWallet()) {
    return (
      <a
        href="https://metamask.io/download/"
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-850 px-3 py-2 text-xs font-medium text-slate-400 transition-colors hover:border-amber-500/40 hover:text-amber-400"
      >
        <MetaMaskIcon />
        Install MetaMask
      </a>
    );
  }

  async function handleClick() {
    setState({ kind: "pending" });
    try {
      const added = await watchAsset({
        address: token.address,
        symbol: token.symbol,
        decimals: token.decimals,
      });
      setState(added ? { kind: "added" } : { kind: "idle" });
    } catch (error) {
      // Declining the wallet prompt is a normal outcome, not a failure worth
      // reporting — reset quietly and let the user try again.
      const message = error instanceof Error ? error.message : "Wallet refused the request.";
      const declined = /reject|denied|cancel/i.test(message);
      setState(declined ? { kind: "idle" } : { kind: "error", message });
    }
  }

  const disabled = state.kind === "pending" || state.kind === "added";

  return (
    <div className="flex shrink-0 flex-col items-end gap-1.5">
      <button
        type="button"
        onClick={handleClick}
        disabled={disabled}
        className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-ink-700 bg-ink-850 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-amber-500/40 hover:text-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {state.kind === "pending" ? (
          <span
            className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-slate-500 border-t-transparent"
            aria-hidden="true"
          />
        ) : (
          <MetaMaskIcon />
        )}
        {state.kind === "added" ? `${token.symbol} added` : `Add to ${token.symbol}`}
      </button>

      {state.kind === "error" && (
        <p className="text-right text-xs text-red-400">{state.message}</p>
      )}
    </div>
  );
}
