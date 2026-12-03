import { useEffect, useState } from "react";
import { fetchTokens } from "@/lib/api";
import type { NetworkInfo, TokenInfo } from "@/lib/types";
import { Header } from "@/components/Header";
import { ClaimCard, type CaptchaConfig } from "@/components/ClaimCard";
import { Channels } from "@/components/Channels";
import { Faq } from "@/components/Faq";

/** Default before the API responds: CAPTCHA off, so no widget is mounted. */
const DEFAULT_CAPTCHA: CaptchaConfig = { enabled: false, provider: "none", siteKey: null };

/**
 * Application shell.
 *
 * Fetches the token/network config once on mount, selects a sensible default
 * token, and renders the three sections. All state that matters to more than one
 * component lives here; the child components stay presentational plus local
 * interaction state.
 */
export default function App() {
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [vaultAddress, setVaultAddress] = useState<string | null>(null);
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [selected, setSelected] = useState<TokenInfo | null>(null);
  const [captcha, setCaptcha] = useState<CaptchaConfig>(DEFAULT_CAPTCHA);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    /** Loads config + tokens. `isRefresh` keeps the spinner off on refetch. */
    const load = (isRefresh = false) => {
      if (!isRefresh) setLoading(true);

      fetchTokens(controller.signal)
        .then((data) => {
          setNetwork(data.network);
          setVaultAddress(data.vaultAddress);
          setTokens(data.tokens);
          setCaptcha(data.captcha);

          // Keep an existing selection if it is still available; otherwise prefer
          // native RUNE (the gas token a new user needs first).
          setSelected((current) => {
            const stillThere = current
              ? data.tokens.find((t) => t.address === current.address)
              : undefined;

            if (stillThere) return stillThere;

            return (
              data.tokens.find((t) => t.isNative && t.enabled && !t.lowInventory) ??
              data.tokens.find((t) => t.enabled && !t.lowInventory) ??
              data.tokens[0] ??
              null
            );
          });
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setLoadError(
            error instanceof Error ? error.message : "Could not load faucet configuration.",
          );
        })
        .finally(() => setLoading(false));
    };

    load();

    // Refetch when the tab regains focus. Without this, an operator who registers a
    // new token in the admin sees a stale list on the public page until a reload —
    // which is exactly how "I added HOODI but it isn't listed" happened.
    const onFocus = () => load(true);
    window.addEventListener("focus", onFocus);

    return () => {
      window.removeEventListener("focus", onFocus);
      controller.abort();
    };
  }, []);

  return (
    <div className="min-h-screen bg-ink-950">
      <Header network={network} vaultAddress={vaultAddress} />

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="mx-auto max-w-xl">
          {loadError ? (
            <div className="faucet-card p-6 sm:p-8" role="alert">
              <h1 className="text-lg font-semibold text-red-300">Faucet unavailable</h1>
              <p className="mt-2 text-sm text-slate-400">{loadError}</p>
              <p className="mt-4 text-xs text-slate-500">
                The API may be starting up or unreachable. Check{" "}
                <span className="mono">/api/faucet/health</span> on the backend.
              </p>
            </div>
          ) : loading ? (
            <Skeleton />
          ) : (
            <ClaimCard
              tokens={tokens}
              selected={selected}
              onSelect={setSelected}
              captcha={captcha}
              explorerUrl={network?.explorerUrl ?? null}
            />
          )}

          {!loadError && !loading && (
            <>
              <Channels />
              <Faq />
            </>
          )}
        </div>
      </main>

      <footer className="border-t border-ink-800 py-6">
        <div className="mx-auto flex max-w-5xl flex-col items-start gap-3 px-4 text-xs text-slate-600 sm:flex-row sm:items-start sm:justify-between sm:px-6">
          <p className="text-slate-500">
            &copy; {new Date().getFullYear()}{" "}
            <a
              href="https://hoodium.io"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-400 transition-colors hover:text-accent-300"
            >
              Hoodium Network
            </a>
          </p>

          <div className="space-y-1 sm:text-right">
            <p className="text-slate-500">
              Hoodium Devnet tokens have no financial value and are for development only.
            </p>

            <p>
              Developed by{" "}
              <a
                href="https://evorz.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-400 transition-colors hover:text-accent-300"
              >
                Evorz Labs
              </a>{" "}
              &amp; the Hoodium Team
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}

/** Loading placeholder that reserves the card's height to avoid layout shift. */
function Skeleton() {
  return (
    <div className="faucet-card animate-pulse p-6 sm:p-8" aria-busy="true" aria-live="polite">
      <div className="h-8 w-56 rounded bg-ink-800" />
      <div className="mt-3 h-4 w-72 rounded bg-ink-850" />
      <div className="mt-6 h-[62px] rounded-xl bg-ink-850" />
      <div className="mt-4 h-[62px] rounded-xl bg-ink-850" />
      <div className="mt-4 h-[52px] rounded-xl bg-ink-800" />
      <span className="sr-only">Loading faucet configuration…</span>
    </div>
  );
}
