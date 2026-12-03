# Design Guidelines

Brand reference extracted from https://www.diagnostyka.pl (redirects to https://diag.pl/pacjent/) on 2026-12-03. Machine-readable tokens live in [`assets/design-tokens.json`](../assets/design-tokens.json).

> **Usage rights:** the logo, favicon and the Aspekta font files were downloaded from the brand's website. Verify that the project may use and redistribute them before shipping anything public.

## Assets

| Asset | Path | Notes |
|---|---|---|
| Homepage screenshot | [`assets/homepage.png`](../assets/homepage.png) | Full page, cookie banner dismissed; visual reference for QA |
| Logo | [`assets/logo.svg`](../assets/logo.svg) | 213 x 51; SVG wrapper around an embedded PNG (not pure vector) |
| Favicon | [`assets/favicon.ico`](../assets/favicon.ico) | |
| Design tokens | [`assets/design-tokens.json`](../assets/design-tokens.json) | Colors, type, spacing, radii, components |
| Fonts | [`assets/fonts/aspektafont/`](../assets/fonts/aspektafont/) | Aspekta 400 / 600 / 800, WOFF2 |

## Colors

### Brand

| Token | Hex | Usage |
|---|---|---|
| `brand.primary` | `#C7431C` | Primary buttons, links, highlighted nav items ("Wyniki online"), accent text ("Więcej+"), carousel arrows, outline-button borders |
| `brand.accent` | `#F55E32` | Brighter orange; the "+" in the logo and decorative icons |
| `brand.dark` | `#004D44` | Promo bar, dark tile ("Kup badania i pakiety"), footer bottom bar |
| `brand.darkAlt` | `#07544B` | Hover/alternate shade of the dark green |
| `brand.heading` | `#2D4B4F` | All headings (h1-h3) |

### Backgrounds

| Token | Hex | Usage |
|---|---|---|
| `background.default` | `#FFFFFF` | Page, header, search box |
| `background.light` | `#FBFBF8` | Subtle off-white sections |
| `background.mint` | `#E6FBF7` | Article cards ("Więcej+ dla zdrowia") |
| `background.mintMedium` / `mintStrong` / `mintAccent` | `#CCF8F0` / `#B3F4E8` / `#9EF1E2` | Product cards, mint tile ("Znajdź punkt pobrań"), decorative fills |
| `background.peach` / `peachLight` | `#FFD5CA` / `#FFF2EE` | Warm highlight areas, promo labels |
| `background.pink` | `#FCE1F6` | Pink tile ("Sprawdź wyniki badań") |
| `background.lime` | `#FAFFF5` | Light surfaces on dark green |

### Text

| Token | Hex | Usage |
|---|---|---|
| `text.primary` | `#262626` | Body copy, header items, button text on white |
| `text.heading` | `#2D4B4F` | Headings |
| `text.secondary` | `#717177` | Secondary info, old prices, captions |
| `text.muted` | `#808080` | Disabled / tertiary |
| `text.linkOnDark` | `#FFAA94` | Links on the dark green promo bar |
| `text.onDark` | `#FFFFFF` | Text on `brand.primary` and `brand.dark` |
| `border.default` | `#E4E4E5` | Dividers, input borders, card outlines |

There is no separate error/success hue on the homepage; use `brand.primary` for errors and `brand.dark` for success until a form state is designed.

## Typography

- **Family:** Aspekta, self-hosted on the site as `aspektaFont` with an Arial-based fallback. Use `"Aspekta", Arial, sans-serif`.
- **Downloaded files** (verify the license before use; Aspekta is published by its author under the SIL Open Font License, but confirm the source of these specific files):
  - `assets/fonts/aspektafont/Aspekta-400.woff2`: regular
  - `assets/fonts/aspektafont/Aspekta-600.woff2`: semibold
  - `assets/fonts/aspektafont/Aspekta-800.woff2`: extrabold

```css
@font-face { font-family: "Aspekta"; src: url("/assets/fonts/aspektafont/Aspekta-400.woff2") format("woff2"); font-weight: 400; font-display: swap; }
@font-face { font-family: "Aspekta"; src: url("/assets/fonts/aspektafont/Aspekta-600.woff2") format("woff2"); font-weight: 600; font-display: swap; }
@font-face { font-family: "Aspekta"; src: url("/assets/fonts/aspektafont/Aspekta-800.woff2") format("woff2"); font-weight: 800; font-display: swap; }
```

| Role | Size / line height | Weight | Color |
|---|---|---|---|
| Hero h1 | 33px / 43px | 600 | `#2D4B4F` |
| Section h2/h3 | 30px / 40px | 600 | `#2D4B4F` |
| Card heading | 24px / 32px | 600 | `#2D4B4F` |
| Buttons, nav, inputs | 16px / 22px | 600 | per component |
| Body | 14px / 22px | 400 | `#262626` |
| Emphasised body, links | 14px / 22px | 600-700 | `#262626` / `#C7431C` |

Weights in use: 400 regular, 600 semibold (default for UI), 800 extrabold (rare display use).

## Spacing

Base unit **8px** (4px for fine adjustments). Common values: 8, 16, 24, 32, 48px. Tiles use 16px padding, cards 24px, the promo bar 16px. Vertical rhythm between paragraphs is 24px.

## Border radius

| Token | Value | Usage |
|---|---|---|
| `sm` | 8px | Article and product cards; tab corners (`8px 8px 0 0`) |
| `md` | 16px | Medium containers, images |
| `lg` | 24px | Feature tiles (mint, dark, pink) |
| `pill` | 32px | All buttons and the search box |
| `xl` | 48px | Large decorative shapes |
| `circle` | 50% | Carousel arrows, avatars, chat bubble |

## Components

- **Header:** white, logo left; right side has "Wyniki online" (orange `#C7431C`), "Zaloguj się", "Koszyk" with icons (16px/600, `#262626`), then the language switch and a hamburger menu. Item height 54px.
- **Promo bar:** full width under the header, `#004D44`, 56px high, centered 14px white text, link in bold with underline, close "X" on the right.
- **Hero search:** large photo background; white pill-shaped box (radius 32px) with the heading "Znajdź badanie, pakiet lub artykuł", an input (16px, padding 9px 24px) and a round orange search button (`#C7431C`, 64px, white icon).
- **Primary button:** `#C7431C`, white text, 16px/600, padding 10px 24px, height 42px, radius 32px.
- **Secondary button:** white, `#262626` text, 2px solid `#C7431C` border, radius 32px, padding 10px 24px (small: 8px 16px, 38px high).
- **Carousel arrows:** 36-48px circles, 1px `#C7431C` border, orange chevron, transparent background.
- **Feature tiles:** three tiles with radius 24px and 16px padding, a large heading and an icon: mint `#B3F4E8`, dark green `#004D44` with white text, pink `#FCE1F6`. A centered description and a primary button sit below each tile.
- **Product cards (e-Pakiety):** mint background, promo label on top, old price struck through in grey, new price large, small primary "Sprawdź" button, person photo on the right.
- **Article cards:** `#E6FBF7`, radius 8px, padding 24px, heading at the top, photo, and a primary "Dowiedz się więcej" button overlapping the photo's bottom.
- **Inputs (newsletter):** white, 1px `#E4E4E5` border, pill or rounded shape, 16px text, placeholder in `#717177`.
- **Footer:** white, logo plus three link columns (14px), social icons in dark green circles, a bottom bar in `#004D44` with white legal links.
- **Chat widget:** fixed bottom-right orange circle with speech bubbles ("Dzień dobry!", "Jak mogę Ci pomóc?"); a useful pattern for the AI Chat app's launcher.

Shadow is used sparingly: `0 3px 1px -2px rgba(0,0,0,.2), 0 2px 2px rgba(0,0,0,.14), 0 1px 5px rgba(0,0,0,.12)`.

## Logo usage

- Use `assets/logo.svg` at its native 213 x 51 or scaled proportionally; minimum width ~120px.
- Place it top-left in the header on white, and again in the footer.
- The file is an SVG wrapper around a raster image, so it does not scale infinitely; do not recolor it with CSS.
- No inverted (white) variant was found on the site; on `#004D44` backgrounds use a white container or ask for an official negative version.

## Visual style summary

Diagnostyka looks clean, friendly and trustworthy, as a healthcare brand should. Large white areas and soft mint, peach and pink pastels keep the page calm. The warm burnt orange `#C7431C` is reserved for actions and highlights, and deep green `#004D44` anchors the page in the promo bar, the dark tile and the footer. Generously rounded shapes (pill buttons, 24px tiles) and the geometric Aspekta typeface in semibold give a modern, approachable feel. Lifestyle photos of smiling people soften the medical context.
