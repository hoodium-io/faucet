/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Hoodium brand palette, matched to hoodium.io and the Blockdium frontend.
        //
        // These are the brand-site values verbatim. There is no intermediate ramp:
        // surfaces, text and accent each have one authoritative colour, so the three
        // Hoodium properties cannot drift apart the way separately-tuned ramps did.
        //
        //   1. Surfaces (`ink-*`) are neutral greys, not cool blue-greys. The accent is
        //      amber, and a cold grey next to warm amber reads as dirty rather than
        //      muted.
        //   2. Text (`warm-*`) is hoodium's warm off-white, with one derived muted step
        //      because hoodium defines no secondary text colour.
        //   3. `line-*` is used ONLY for borders and dividers, and is never a text
        //      colour. `ink-800` doubles as a fill (dropdown selection, badges), so
        //      tinting that gold would make those surfaces glow.
        //
        // Contrast is measured against the card surface (#1a1a1a). Body text clears
        // WCAG AA (>=4.5:1); the hairlines are tuned for edges, not for text use.
        line: {
          400: "#ffa500", // focus and hover emphasis, full accent
          600: "#b37500", // hover border
          700: "#5c3d00", // the default border / divider
          800: "#332200", // quiet dividers inside dense lists
        },
        warm: {
          100: "#e6e2d6", // 13.4:1 — hoodium `paper`, headings
          200: "#d8d3c4", // 11.6:1
          300: "#c8c2b1", //  9.8:1 — strong body
          400: "#b4ad9b", //  7.8:1 — body
          500: "#a09a89", //  6.2:1 — secondary text and labels
          600: "#8a8578", //  4.7:1 — the muted floor
        },
        ink: {
          950: "#141414", // page background, one step below the card
          900: "#1a1a1a", // primary surface
          850: "#202020", // raised surface — hoodium `metrics`
          800: "#2a2a2a", // input / dropdown — hoodium `cards`
          700: "#333333", // borders and dividers — hoodium `grid`
          600: "#444444", // border on hover; must read as a change from 700
        },
        accent: {
          300: "#ffd480", // light amber, for hover/link states on dark surfaces
          400: "#ffc04d",
          500: "#ffa500", // primary amber — hoodium accent
          600: "#e09400",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: {
        card: "0 1px 0 0 rgba(255,255,255,0.04) inset, 0 20px 60px -20px rgba(0,0,0,0.8)",
      },
      animation: {
        "spin-slow": "spin 1s linear infinite",
        "fade-in": "fadeIn 0.2s ease-out",
      },
      keyframes: {
        fadeIn: {
          "0%": { opacity: "0", transform: "translateY(-4px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
    },
  },
  plugins: [],
};
