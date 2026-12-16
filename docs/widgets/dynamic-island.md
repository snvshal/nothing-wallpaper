# Dynamic Island

An optional floating top-of-screen overlay (separate Tauri window) that shows a compact status pill and expands on hover.

## Behavior

- Disabled by default (`dynamicIsland: false` in settings defaults).
- When enabled, a transparent always-on-top island window is shown at the top-center of the primary monitor.
- Collapsed state: thin pill (or compact playing capsule when media is playing).
- Hovering the collapsed hit area expands the island; leaving the expanded hit area collapses it.
- Hover enter/exit is ignored while mouse buttons are held to avoid collapsing during interaction.

## Sizing

- Follows the global grid unit setting (`settings.unit`) so it scales with the rest of the UI.
- Uses the same unit scale basis as widgets (`16px` base unit reference) with proportional layout scaling.
- Scale is clamped to keep the island usable and to avoid overflowing narrow screens.

## Padding / Spacing

- Expanded container padding is fixed to the current design and scales with island scale:
  - `padding: calc(18px * var(--island-scale)) calc(20px * var(--island-scale))` (top/bottom 18, left/right 20 at base scale).
- Other internal island spacing is intentionally compact and tuned in CSS/Tailwind for the current layout.

## Content

- Top row: time/date, weather summary, RAM usage, battery/AC status.
- Middle row: current media (title/artist/cover) with previous/play-pause/next controls.
- Bottom row: quick actions for Wi-Fi, Bluetooth, mute, and opening Settings.

## Notes

- This is an overlay window, not a desktop-grid widget; it does not use `WIDGET_SIZES`/grid placement.
- Uses existing theme tokens (`--theme-*`, `--color-*`, `text-widget-*`, `font-*` utilities) and no proprietary Nothing assets.
