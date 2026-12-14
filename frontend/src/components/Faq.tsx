import { Fragment, useState } from "react";

interface FaqItem {
  question: string;
  answer: string;
  copyables?: Record<string, string>;
}

/**
 * FAQ copy.
 *
 * Deliberately network-specific: this faucet dispenses Hoodium RUNE and
 * ERC-20s, and the answers must not imply the tokens are BEP-20 or have value.
 * The claim of "ERC-20" is accurate — Hoodium's EVM is a standard Ethereum
 * JSON-RPC chain with 18-decimal native RUNE.
 */
const FAQ_ITEMS: FaqItem[] = [
  {
    question: "How do I add Hoodium Devnet to my wallet?",
    answer:
      "Add a custom EVM network with the RPC URL: {{rpc}} and chain ID {{chainId}}. The faucet sends tokens directly to the address you enter, so the wallet does not need to be connected.",
    copyables: {
      rpc: "https://rpc.hoodium.dev",
      chainId: "6592",
    },
  },
  {
    question: "What standard are these tokens issued in?",
    answer:
      "Native RUNE is the chain's gas token (18 decimals). ERC-20 assets distributed by this faucet are standard ERC-20 contracts deployed on Hoodium. Both are fully compatible with MetaMask, Rabby, Frame and any EVM tooling.",
  },
  {
    question: "Are there any rate limits?",
    answer:
      "Yes. Each wallet address can claim once per token per 24 hours, and the limit is also enforced on-chain by the faucet vault. Requests are additionally limited per IP address. If you hit a limit, the retry countdown tells you when you can claim again.",
  },
  {
    question: "Do these test tokens hold any financial value?",
    answer:
      "No. These tokens exist only for development and testing on Hoodium Devnet. They carry no financial value, are not redeemable, and the devnet is reset periodically. Never use test tokens in production or send real assets to devnet addresses.",
  },
];

/** Inline monospace pill that copies its value on click. */
function CopyBadge({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`Copy ${value}`}
      className="mono mx-0.5 inline-flex items-center gap-1.5 rounded-md border border-line-700 bg-ink-850 px-2 py-0.5 text-xs font-medium text-warm-100 transition-colors hover:border-warm-500 hover:bg-ink-900"
    >
      <span>{value}</span>
      {copied ? (
        <svg
          className="h-3.5 w-3.5 text-emerald-400"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
            clipRule="evenodd"
          />
        </svg>
      ) : (
        <svg
          className="h-3.5 w-3.5 text-warm-500"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M7 3.5A1.5 1.5 0 018.5 2h3.879a1.5 1.5 0 011.06.44l3.122 3.12A1.5 1.5 0 0117 6.622V12.5a1.5 1.5 0 01-1.5 1.5h-1v-3.379a3 3 0 00-.879-2.121L10.5 5.379A3 3 0 008.379 4.5H7v-1z" />
          <path d="M4.5 6A1.5 1.5 0 003 7.5v9A1.5 1.5 0 004.5 18h7a1.5 1.5 0 001.5-1.5v-5.879a1.5 1.5 0 00-.44-1.06L9.44 6.439A1.5 1.5 0 008.378 6H4.5z" />
        </svg>
      )}
    </button>
  );
}

/** Renders answer text while replacing {{key}} tokens with CopyBadge pills. */
function FormattedAnswer({
  answer,
  copyables,
}: {
  answer: string;
  copyables?: Record<string, string>;
}) {
  if (!copyables) {
    return <p className="text-sm leading-relaxed text-warm-400">{answer}</p>;
  }

  const parts = answer.split(/(\{\{[a-zA-Z0-9_]+\}\})/g);

  return (
    <p className="text-sm leading-relaxed text-warm-400">
      {parts.map((part, idx) => {
        const match = part.match(/^\{\{([a-zA-Z0-9_]+)\}\}$/);
        const value = match ? copyables[match[1]] : undefined;
        return value ? (
          <CopyBadge key={idx} value={value} />
        ) : (
          <Fragment key={idx}>{part}</Fragment>
        );
      })}
    </p>
  );
}

/** Numbered accordion covering the operational questions users actually ask. */
export function Faq() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section aria-labelledby="faq-heading" className="mt-12">
      <h2 id="faq-heading" className="mb-4 text-lg font-semibold text-accent-500">
        Frequently asked questions
      </h2>

      <div className="divide-y divide-line-700 overflow-hidden rounded-2xl border border-line-700 bg-ink-900">
        {FAQ_ITEMS.map((item, index) => {
          const isOpen = openIndex === index;
          const number = (index + 1).toString().padStart(2, "0");

          return (
            <div key={item.question}>
              <button
                type="button"
                onClick={() => setOpenIndex(isOpen ? null : index)}
                aria-expanded={isOpen}
                className="flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-ink-850"
              >
                <span className="mono shrink-0 text-xs text-warm-500">{number}</span>
                <span className="flex-1 text-sm font-medium text-warm-100">{item.question}</span>
                <svg
                  className={`h-4 w-4 shrink-0 text-warm-500 transition-transform ${
                    isOpen ? "rotate-45" : ""
                  }`}
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M10.75 4.75a.75.75 0 00-1.5 0v4.5h-4.5a.75.75 0 000 1.5h4.5v4.5a.75.75 0 001.5 0v-4.5h4.5a.75.75 0 000-1.5h-4.5v-4.5z" />
                </svg>
              </button>

              {isOpen && (
                <div className="animate-fade-in px-5 pb-5 pl-[3.25rem]">
                  <FormattedAnswer answer={item.answer} copyables={item.copyables} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
