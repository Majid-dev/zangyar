import localFont from "next/font/local";

/**
 * Vazirmatn, served from this application.
 *
 * The font files live in `public/fonts` and are committed, rather than being fetched
 * from Google Fonts at build time. A school in Iran routinely reaches this application
 * over a connection where `fonts.googleapis.com` is unreachable, and the failure mode of
 * a remote font is the worst kind: `next/font/google` downloads at *build* time, so a
 * build without that access either fails outright or produces a stylesheet whose
 * `@font-face` points at a host the browser cannot reach — leaving every page rendering
 * in whatever the fallback happens to be. Self-hosting removes the network from the
 * equation entirely: the bytes ship with the app.
 *
 * ## Why three files
 *
 * These are the same three subsets Google Fonts serves for Vazirmatn, kept separate so a
 * browser downloads only the script it needs. The `arabic` file carries the Persian
 * glyphs this interface is mostly made of; the `latin` file carries the ASCII that
 * identifiers, codes, and the demo's numerals use. All three are variable fonts over the
 * full 100–900 weight range, so one file per subset covers every weight the design system
 * asks for instead of one file per weight per subset.
 *
 * `display: "swap"` is deliberate: text renders immediately in the fallback and is
 * replaced when the font arrives, because a Persian interface that shows nothing while a
 * font loads is worse than one that shows the fallback for a moment.
 *
 * ## The fallback chain
 *
 * `adjustFontFallback` is left at its default, which derives a metric-matched fallback
 * from the font itself so the swap does not reflow the page. The declared fallbacks after
 * it are the fonts actually present on the platforms this is used from: `Tahoma` is the
 * ubiquitous Persian-capable font on Windows, `Segoe UI` its modern counterpart, and
 * `system-ui` covers Android and iOS, where the system font already renders Persian
 * correctly. Tahoma is listed first because Windows is where a school's office machine
 * is, and Segoe UI's Persian coverage is thinner than Tahoma's.
 *
 * The variable name is unchanged from the Google-hosted version, so `globals.css`,
 * `tailwind.config.ts`, and the theme token that read `--font-vazirmatn` keep working
 * untouched.
 */
export const vazirmatn = localFont({
  src: [
    { path: "../../public/fonts/vazirmatn-arabic-100-900.woff2", weight: "100 900", style: "normal" },
    { path: "../../public/fonts/vazirmatn-latin-100-900.woff2", weight: "100 900", style: "normal" },
    { path: "../../public/fonts/vazirmatn-latin-ext-100-900.woff2", weight: "100 900", style: "normal" },
  ],
  variable: "--font-vazirmatn",
  display: "swap",
  fallback: ["Tahoma", "Segoe UI", "system-ui", "sans-serif"],
});
