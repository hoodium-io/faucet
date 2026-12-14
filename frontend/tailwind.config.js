/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Warm, gold-accented dark theme. Two rules govern this palette:
        //
        //   1. `line-*` is gold and is used ONLY for borders and dividers. It is a
        //      separate token from `ink-*` because `ink-700` also serves as a fill
        //      (dropdown selection, "Soon" badge); tinting that gold would make
        //      those surfaces glow.
        //   2. Text uses `warm-*`, a hue-matched neutral ramp. The original blue-grey
        //      `slate` ramp clashed against gold — a cold grey next to warm amber
        //      reads as dirty rather than muted.
        //
        // Contrast is measured against the card surface (#0b0e11). Every text step
        // clears WCAG AA (4.5:1); the hairlines are tuned for visibility, not for
        // text use.
        line: {
          400: "#a5832a", // 4.8:1  — focus and hover emphasis
          600: "#7a5f1a", // 3.2:1  — hover border
          700: "#5c4813", // 2.2:1  — the default border / divider
          800: "#3d300e", // 1.5:1  — quiet dividers inside dense lists
        },
        warm: {
          100: "#f7f3e8", // 17.4:1 — headings
          200: "#ece5d4", // 15.4:1
          300: "#dcd3bd", // 13.0:1 — strong body
          400: "#c0b499", //  9.4:1 — body
          500: "#a89b7e", //  7.1:1 — secondary text and labels
          600: "#8d8270", //  5.1:1 — the muted floor
        },
        ink: {
          950: "#08090b", // page background, one step below the card
          900: "#0b0e11", // primary surface
          850: "#11151a", // raised surface
          800: "#171c23", // input / dropdown
          // Border and divider tokens are lighter than the surfaces they sit on.
          // The original values (#222933 / #171c23) rendered at 1.32:1 and 1.16:1
          // against them, which is below the threshold where an edge is reliably
          // perceived — cards and the footer rule disappeared on uncalibrated
          // displays. These hold >=1.4:1 for hairlines and ~1.9:1 for card edges.
          700: "#36424f", // borders and dividers
          600: "#46556a", // border on hover; must read as a change from 700
        },
        // `slate` is kept as an alias of `warm` so any class not yet migrated keeps
        // rendering a valid, gold-compatible colour instead of falling back to
        // Tailwind's blue-grey default.
        slate: {
          100: "#f7f3e8",
          200: "#ece5d4",
          300: "#dcd3bd",
          400: "#c0b499",
          500: "#a89b7e",
          600: "#8d8270",
        },
        accent: {
          300: "#fde68a", // light amber, for hover/link states on dark surfaces
          400: "#fcd34d",
          500: "#f5b93b", // primary amber
          600: "#e0a017",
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
