# Nothing Wallpaper — Design Reference

Design system based on [Nothing Brand Reference](https://nothing.wiki/nothing/brand_reference).

For detailed per-widget specs, see [docs/widgets/](widgets/).

## Design Principles

- **Transparency** — exposed internals, honest materials
- **Industrial warmth** — technical but human
- **Minimalism** — no decoration, only function
- **Monochrome** — black, white, grey only. No colour fills, no gradients, no shadows

## Colour Palette

### Foundation

| Name        | Hex       | RGB         | Use                         |
| ----------- | --------- | ----------- | --------------------------- |
| Pure Black  | `#000000` | 0/0/0       | Backgrounds, primary canvas |
| Window Grey | `#B1B3B3` | 177/179/179 | Muted labels, subtle text   |
| N-Grey      | `#DCD7D2` | 220/215/210 | Secondary text, dates       |
| Pure White  | `#FFFFFF` | 255/255/255 | Primary text, headlines     |

### Primary (accent — use sparingly)

| Name       | Hex       | RGB       | Use                       |
| ---------- | --------- | --------- | ------------------------- |
| N-Red      | `#C8102E` | 200/16/46 | Accent highlights         |
| N-Blue     | `#002F6C` | 0/47/108  | Accent highlights         |
| N-Yellow   | `#FFC700` | 255/199/0 | Accent highlights         |
| Widget Red | `#D71920` | 215/25/32 | Nothing OS widget accents |

All eight values above are the official published palette and are exposed as theme tokens (`--color-nothing-*`) in `global.css`. **Widget Red is active** for widget-layer accents (clock second hand, drag borders, snap indicators); **N-Red remains in use for settings-window UI accents only**. **N-Blue and N-Yellow are currently reserved** — defined but unused. Two project-local utility neutrals sit outside this palette and are used only for UI scaffolding: `nothing-dgrey` (`#6E6E6E`, muted borders/details) and `widget-bg` (`#111111`, minimap tiles).

### Theme System (Dark & Light Modes)

The wallpaper and settings applications support three theme preferences (`dark`, `light`, `system`):

- **Dark Mode**: Default Nothing OS pitch-black aesthetic (`#000000` / `#111111` canvas and widget cards, `#FFFFFF` typography, subtle white/grey borders).
- **Light Mode**: Inverted monochrome aesthetic (`#FFFFFF` / `#F4F4F4` canvas and widget cards, `#000000` typography, subtle black borders).
- **System Mode**: Dynamically follows the Windows OS dark/light mode preference (`prefers-color-scheme`).

Theme switching is mediated via semantic CSS variables at `:root` / `[data-theme="dark"]` and `[data-theme="light"]` (`--theme-bg-widget`, `--theme-text-primary`, `--theme-text-secondary`, `--theme-border-widget`, etc.). Signature red accents remain consistently active in both modes.

### Widget Surface Styles (Solid, Frosted Glass & Liquid Glass)

The wallpaper supports three surface material styles (`solid`, `glass`, `liquid`):

- **Solid**: Traditional high-contrast Nothing OS opaque widget cards (`#000000` in dark mode, `#FFFFFF` in light mode).
- **Frosted Glass**: Translucent acrylic cards inspired by Nothing transparent hardware (`rgba` alpha transparency + `backdrop-filter: blur(28px)`), allowing wallpaper artwork to softly blur through the cards while preserving sharp border geometry and high-contrast typography. Features a user-configurable opacity slider (10% to 80%, default 35%) mapped to `--glass-opacity`.
- **Liquid Glass**: Crystal-clear smoked/quartz glass (`28%` black + `url(#liquid-refract) blur(3.5px) saturate(175%) contrast(1.08) brightness(1.08)` in dark mode; `38%` white + `url(#liquid-refract) blur(3.5px) saturate(180%) contrast(1.05) brightness(1.04)` in light mode). Runs a rounded-rect convex meniscus SVG displacement map (`#liquid-refract`) _before_ blur so wallpaper details curve cleanly around the rim while the flat center stays sharp for typography. Layered monochrome specular sheen (`--theme-widget-sheen`) is clipped to `padding-box`. Hides only the outer border (`border-color: transparent`) on glass widgets and the Dynamic Island (all states; drag feedback stays Widget Red and Globe stays unchanged), while keeping `--theme-border-widget` non-transparent (`16%` white dark / `12%` black light) for dot matrices and inner controls. Light mode slightly darkens `--theme-text-secondary` / `--theme-text-muted` on `.bg-widget-surface` only for legibility without changing Settings. Because the Dynamic Island renders in its own transparent window (where CSS `backdrop-filter` cannot sample apps behind it), Frosted Glass (`+32%`, capped at `88%` dark / `90%` light) and Liquid Glass (`58%` black dark / `72%` white light) apply a slightly denser tint on the island pill.

### Rules

- No gradients on any element except the Liquid Glass surface sheen (`--theme-widget-sheen`)
- No drop shadows
- No colour fills on graphic elements
- Black and white only for text and backgrounds
- Accent colours only for interactive/highlighted elements
- Keep buttons static on click (no press/scale animation transitions)

## Typography

### Font Files

Located in `src/assets/fonts/` and `src/assets/emojis/`:

| File                                               | Format       | Typeface         | Role                                                                                   |
| -------------------------------------------------- | ------------ | ---------------- | -------------------------------------------------------------------------------------- |
| `Doto/Doto-VariableFont.ttf`                       | TTF variable | Doto             | Dot-matrix display: calendar labels, city, RAM title, percentage, temp, digital period |
| `Google_Sans_Code/GoogleSansCode-VariableFont.ttf` | TTF variable | Google Sans Code | Body/UI: calendar date, digital time                                                   |
| `NotoEmoji-VariableFont_wght.ttf`                  | TTF variable | Noto Emoji       | Weather cloud emoji                                                                    |

Both font families are SIL OFL 1.1 licensed (`OFL.txt` bundled alongside).

### Typefaces (full reference)

#### Doto

- **Role**: Dot-matrix display text (headings, numerals)
- **License**: SIL OFL 1.1
- **Variation axes**: `wght` 100–900, `ROND` 0–100 (`ROND 100` = round dots, matching the NDot aesthetic)
- **Case**: Uppercase preferred
- **Wallpaper use**: Calendar weekday/month, digital period, weather temperature/city, RAM title/percentage

#### Google Sans Code

- **Role**: Body / UI text and monospace details
- **License**: SIL OFL 1.1
- **Variation axes**: `wght` 100–800, `MONO` 0–1
- **Case**: Sentence case
- **Wallpaper use**: Calendar date, digital time

### Wallpaper Element Mapping

| Element          | Font             | Size                    | Colour        | Case          |
| ---------------- | ---------------- | ----------------------- | ------------- | ------------- |
| Calendar date    | Google Sans Code | `--widget-size * 0.39`  | `#FFFFFF`     | Sentence case |
| Calendar weekday | Doto             | `--widget-size * 0.1`   | Theme primary | Uppercase     |
| Calendar month   | Doto             | `--widget-size * 0.1`   | Theme primary | Uppercase     |
| Digital time     | Google Sans Code | `--widget-size * 0.21`  | `#FFFFFF`     | N/A           |
| Digital period   | Doto             | `--widget-size * 0.085` | Theme primary | Uppercase     |
| Weather temp     | Doto             | `--widget-size * 0.1`   | `#FFFFFF`     | Uppercase     |
| Weather city     | Doto             | `--widget-size * 0.1`   | `#DCD7D2`     | Sentence case |
| Weather emoji    | Noto Emoji       | `--widget-size * 0.39`  | `#FFFFFF`     | N/A           |
| RAM title        | Doto             | `--widget-size * 0.1`   | `#FFFFFF`     | Uppercase     |
| RAM percentage   | Doto             | `--widget-size * 0.1`   | `#FFFFFF`     | Uppercase     |

Font sizes are centralized as Tailwind theme tokens in `global.css`: `text-widget-display` (×0.39), `text-widget-time` (×0.21), `text-widget-period` (×0.085), `text-widget-title` (×0.1), and `text-widget-subtitle` (×0.07) — tune the scale by editing those five variables only.

## Layout

### Grid

- Format: 16:9 (1920×1080 desktop)
- Centre-aligned composition for desktop wallpaper
- Symmetrical margin distribution across opposing screen edges

### Widget Grid System

All widget dimensions and positions snap to the **grid unit** (default 20px,
user-configurable in settings).

| Property             | Value                       | Notes                                                         |
| -------------------- | --------------------------- | ------------------------------------------------------------- |
| Grid unit            | 20px (configurable 12–24px) | Settings › Grid unit; 1 unit = chosen px                      |
| Widget size variable | `--widget-size`             | `9 × unit`, set at runtime on `documentElement` with `--unit` |
| Small widget         | 9 units                     | Odd number for symmetry                                       |
| Medium widget        | 11 units                    | Odd number for symmetry                                       |
| Large widget         | 13 units                    | Odd number for symmetry                                       |
| XL widget            | 15 units                    | Odd number for symmetry                                       |
| Grid snap            | 1 unit                      | Drag positions snap to nearest unit                           |
| Widget gap           | 1 unit                      | Minimum space between any two widgets                         |
| Edge padding         | 1 unit                      | Lattice-aligned reserved border band                          |
| Border radius        | `var(--widget-size) / 6`    | `--radius-widget`; 30px at the default unit                   |

### Symmetrical Margin Centering

Screen display resolutions rarely divide by the chosen grid unit with zero remainder (e.g. non-divisible heights or widths such as 1376×774, 1366×768, or 1920×1080 with a 16px unit).

To prevent asymmetric side margins, cut-off grid dots, or bottom dead space:

- **Remainder Calculation**: The engine calculates leftover screen pixels:
  - `remX = screen.width - numCols * grid`
  - `remY = screen.height - numRows * grid`
- **Symmetric Origin Shift**: The lattice origin is shifted by `offsetX = floor(remX / 2)` and `offsetY = floor(remY / 2)`, distributing remainder pixels equally across opposing edges.
- **Balanced Boundaries**:
  - Left margin = Right margin = `offsetX + margin`
  - Top margin = Bottom margin = `offsetY + margin`
- **Settings Layout Minimap**: The minimap container height is locked to `numRows * cell` and renders a unified SVG vector grid and 1-unit dashed margin rectangle, ensuring exact 1-cell margins on all four sides with the indicator line centered directly through the lattice dots.

### Placement Engine

Widget placement logic lives in `src/lib/placement.ts` and is shared by the
wallpaper window and the settings layout minimap.

- **Collision rule** — a widget's footprint is size + gap (240px at the
  default unit); overlapping widgets are never rendered side by side
- **Toggle-on placement** — when a widget is enabled, its previous position is
  restored if still valid; otherwise the first free slot scanning from the
  top-left corner (1-unit steps) is assigned
- **No-space state** — if no free slot exists anywhere, the widget stays hidden
  and settings flags it ("not enough space"); it appears automatically once
  space frees up or it is repositioned from the layout minimap
- **Live sync** — position changes in either window persist to the store and
  broadcast via the `settings-changed` event, keeping both views identical

### Modular Grid Rule

All widget sizes use **odd grid units** (9, 11, 13, 15...). This ensures small
widgets fit symmetrically between larger widgets with consistent 1-unit gaps.

Example: A 15-unit XL widget = one 9-unit small + one 9-unit small + two 1-unit gaps.

### Responsive Sizing

All widget content scales relative to `--widget-size` CSS variable using `calc()`:

```css
/* Example: font size scales with widget */
font-size: calc(var(--widget-size) * 0.39); /* 39% of widget width */
```

| Element        | Multiplier | Description                                                     |
| -------------- | ---------- | --------------------------------------------------------------- |
| Main number    | 0.39       | Calendar date, weather emoji                                    |
| Digital time   | 0.21       | Capsule clock hours and minutes                                 |
| Digital period | 0.085      | Capsule clock AM/PM label                                       |
| Title text     | 0.1        | RAM title/percentage, weather temp/city, calendar weekday/month |
| Small text     | 0.07       | Secondary widget details                                        |

### Dot Matrix Grid Standard

All vector dot-matrix widgets (RAM usage, Audio Visualizer, Screen Time history, Sand Timer countdown, Year progress) share unified SVG coordinate tokens and the `matrixGrid(cols, rows, width?)` helper defined in `src/lib/constants.ts`:

- **`MATRIX_VIEWBOX_WIDTH = 140`** — Standard horizontal SVG coordinate baseline for 9×9 matrices (Sand Timer, Audio Visualizer, RAM, and Screen Time).
- **`matrixGrid(cols, rows, width?)`** — Places outermost dot centers at `origin = MATRIX_DOT_RADIUS` (`1.8`) with uniform horizontal/vertical spacing `(width - 2 * origin) / (cols - 1)` so outer dot edges sit flush with `DraggableWidget`'s `1u` card padding and header text edges (Audio Visualizer, RAM, Screen Time, Year Progress; Sand Timer keeps a centered `10×10` grid with `origin = 8.5`, `spacing = 13.67`).
- **Wide matrices** — the Year progress grid uses the same `MATRIX_DOT_RADIUS = 1.8` and `matrixGrid(34, 11, 340)` (`0 0 340 105.54`, uniform `10.19` pitch). The viewBox maps 1:1 to the 19×9 card's content at the default unit, so its dots match the sand timer's dot size.
- **`MATRIX_DOT_RADIUS = 1.8`** — Unified dot radius across all matrix components.
- **Active / Inactive Tokens**: `fill-theme-primary` for illuminated state, `fill-theme-inactive` for empty lattice points, and `fill-nothing-widget-red` for highlighted accents (Year today dot) in `src/styles/global.css`.

Spacing follows the unit the same way:

| Element                  | Value                              | Description                            |
| ------------------------ | ---------------------------------- | -------------------------------------- |
| Widget padding           | 1 unit (`var(--unit)`)             | Inner padding of widget cards          |
| RAM / History / Year gap | `calc(var(--unit) * 0.85)` / `0.7` | Gap between widget header and dot grid |
| Border                   | fixed `1px`                        | Hairline strokes never scale           |

`--widget-size` and `--unit` are set on `documentElement` at runtime so the
`:root`-level token calcs recompute whenever the grid unit changes.

This ensures widgets maintain proportions when size changes.

### Spacing

- Minimal gaps between elements
- No decorative borders, dividers, or separators
- Breathing room over density

## Window Chrome (Settings)

| Property        | Value                                                                            |
| --------------- | -------------------------------------------------------------------------------- |
| Window radius   | `8px` — native DWM rounding (`DWMWCP_ROUND`) on Windows 11, CSS-matched fallback |
| Size            | Fixed `720×520`, non-resizable, not maximizable                                  |
| Titlebar height | `36px`                                                                           |
| Titlebar label  | Doto, `12px`, uppercase, `0.1em` spacing, grey (`--color-nothing-grey`)          |
| Control buttons | `44px` wide, full bar height                                                     |
| Button hover    | `--color-widget-bg`; close uses `--color-nothing-red`                            |
| Icons           | Inline SVG, `10px`, stroke `currentColor`                                        |
| Drag region     | Whole bar via `data-tauri-drag-region`                                           |

- Native decorations disabled; transparent window background; corners rounded by Windows DWM (`DWMWCP_ROUND`) with matching CSS fallback
- Minimize + Close only (window is not maximizable)
- Dev builds additionally expose Inspect / F12 (release stays locked down)

## Graphics Rules

### Do

- Use Doto (`font-dot`) for dot-matrix display text only
- Use Google Sans Code (`font-body`) for body text and UI
- Keep monochrome
- Use sharp edges by default (border-radius `16px` accepted for widget cards only)

### Don't

- Apply colour fills to graphic elements
- Use drop shadows on any graphic element
- Use gradients outside the Liquid Glass surface sheen
- Alter the established layout / grid
- Increase logotype size beyond its column width
- Change the placement of additional / partner logotypes
- Apply colour fills, gradients, or shadows to logos — black & white only
- Mix font sizes within Doto or Google Sans Code blocks
- Use Doto for body text

## Current Deviations

| Issue                | Current                         | Notes                                                                     |
| -------------------- | ------------------------------- | ------------------------------------------------------------------------- |
| Background           | `background.png` image          | Original generated artwork at 3840×2160 — black + dot grid                |
| Widget border-radius | `16px`                          | Intentional deviation — matches Nothing card spec                         |
| Clock widget         | Circular with hands             | Nothing Phone lockscreen inspired; digital time is a separate 9x4 capsule |
| Globe widget         | Transparent surface             | Full-bleed globe keeps the shared 1px border; Cobe glow masked            |
| Widget background    | `bg-nothing-black` (pure black) | Compliant with Nothing spec                                               |
| Liquid Glass sheen   | Monochrome background sheen     | Meniscus SVG lens refraction before blur + layered catch-lights           |
| All sizing           | Relative (`--widget-size`)      | Scales with widget — no fixed pixel sizes                                 |
