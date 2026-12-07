# MZ Property Guest Site Design System

This document is the source of truth for visual work in `booking-frontend/`. The approved direction is **A - Classic Burgundy**. Keep the original MZ logo and existing page content; apply these rules through the shared CSS tokens and patterns.

## Code entry points

- Global tokens and the three shared action styles live in `booking-frontend/src/app/globals.css`.
- `booking-frontend/src/app/layout.tsx` loads Inter and Cormorant Garamond through `next/font/google` and exposes them as CSS variables.
- CSS modules must consume the global tokens. Do not add literal colours or font-family stacks to a module.
- Use `ds-button ds-button--primary`, `ds-button ds-button--secondary`, or `ds-text-link` for call-to-action links and buttons. A module may add layout only, not a fourth visual treatment.

## Colour tokens

| Token | Hex | Usage |
| --- | --- | --- |
| `--color-primary` | `#6A1B2B` | The only accent colour: primary actions, links, labels, active states and focus outlines |
| `--color-primary-dark` | `#4B121E` | Hover states, footer, statistics and other approved dark bands |
| `--color-cream` | `#FAF5EE` | Default page and section background |
| `--color-sand` | `#F0E7DA` | Alternating section background and quiet form/status surfaces |
| `--color-ink` | `#2B1E1C` | Headings and primary text |
| `--color-muted` | `#5E4B47` | Secondary/body copy; maintains at least 4.5:1 contrast on cream, sand and white |
| `--color-border` | `#DACBBA` | Dividers and card borders |
| `--color-card` | `#FFFFFF` | Cards and elevated form panels only, not whole page sections |
| `--color-on-dark` | `#FFFFFF` | Primary text on photographs and dark burgundy bands |
| `--color-on-dark-muted` | `#F0E7DA` | Secondary text on dark burgundy bands |

Do not add orange-red, green-tinted section backgrounds, decorative blues, or another accent. Translucent overlays and shadows must be derived from these tokens with `color-mix()`.

## Typography

- Heading font: `--font-heading` (Cormorant Garamond 500).
- Body and UI font: `--font-body` (Inter 400, 500 or 600).
- Headings use line-height `--leading-heading` (`1.1`) without cramped negative tracking.
- Body copy uses line-height `--leading-body` (`1.65`).

| Role | Token / value | Notes |
| --- | --- | --- |
| H1 | `--text-h1`: 84px desktop to 46px mobile | Page and hero title |
| H2 | `--text-h2`: 52px desktop to 38px mobile | Section title |
| H3 | `--text-h3`: 27px desktop to 24px mobile | Card and subsection title |
| Eyebrow | `--text-eyebrow`: 12px desktop, 11px mobile | Inter 600, uppercase, 0.2em tracking |
| Body | `--text-body`: 17px desktop, 16px mobile | Never smaller |
| Small | `--text-small`: 14px | Notes, metadata and helper text; never smaller |

## Spacing and geometry

- Section vertical padding: `--section-space` (104px desktop, 64px mobile).
- Container: `--container-max` (1296px) with `--page-gutter` (72px desktop, 22px mobile).
- Standard card grid gap: `--card-gap` (32px desktop, 22px mobile).
- Primary and secondary action height: `--control-height` (52px).
- Fixed site-header offset: `--headerH` (80px desktop, 72px compact, 68px mobile); use it when content begins below `HomeHeader`.
- Action horizontal padding: `--control-padding-x` (30px).
- Card and control radius: 2px (`--radius-card`, `--radius-control`).
- Large round radii are reserved for true circular icon controls and selectable chips (`--radius-round`).

## Action styles

1. **Primary** - filled burgundy, white label; deep burgundy on hover/focus.
2. **Secondary** - transparent with burgundy border and label; filled burgundy on hover/focus.
3. **Text link** - burgundy label with an arrow and a current-colour underline.

Primary and secondary actions always use the shared height, radius and padding. Disabled actions keep their style and reduce opacity; they do not introduce grey or a new colour. Icon-only utility controls and form selectors are controls, not extra CTA variants, and must still use the shared border, focus and 44px minimum tap-target rules.

## Component patterns

### Sections

- Alternate cream and sand. Use dark burgundy only for the footer, statistics, or another placement already established by the approved A reference.
- A full-bleed photo hero uses white type over a burgundy/ink-derived gradient; do not place hero copy in a translucent cream box.
- Keep one container width and one vertical padding value across normal sections.

### Cards

- Use white on cream or sand, a 1px `--color-border` border, 2px radius and consistent internal padding aligned to the image edge.
- Property image ratio is consistent within a grid. Titles use H3 and `text-wrap: balance`; cards stretch to equal heights.
- Hover may raise the card by 3px and apply `--shadow-card`; do not change to a second accent colour.

### Forms

- Labels use Inter and the body/small scale. Required asterisks remain inline with the label.
- Inputs use white or cream fill, a visible `--color-muted` border (at least 3:1 against the fill), 2px radius and at least a 44px tap target.
- Focus uses the burgundy outline / `--focus-ring`. Errors stay within the burgundy family and must not rely on colour alone.

### Header, menu and footer

- Use the original `/mz-logo.png` on cream or other light header states. Use `/mz-logo-reverse.png` over dark hero or photo states; it is a same-size, transparent, pixel-derived colourway of the original, with the cream circle, burgundy mark and white wordmark preserving the source alpha and edges.
- Do not apply a single-colour CSS filter to either header logo: it removes the reverse mark's required contrast. Do not redraw, reshape or replace the approved logo artwork.
- The mobile menu is fully opaque. Every mobile navigation and footer link is at least 44px high.
- Footer subsection headings use the eyebrow scale, not H2.

## Do / do not

Do:

- consume global tokens and shared action classes;
- preserve existing copy, data and workflows;
- check 1440x900 and 390x844 layouts;
- keep body and secondary text at WCAG AA contrast or better;
- verify hover, keyboard focus, mobile tap targets and balanced card titles.

Do not:

- hard-code colours or font families in a component or CSS module;
- add another button variant, radius system or container width;
- use orange-red or pale green section backgrounds;
- turn an entire section white when cream/sand alternation applies;
- use the placeholder logo from design mockups;
- place content over a property image without an accessible gradient or solid contrast surface.
