# Dynamic Island

An optional floating top-of-screen overlay (separate Tauri window) that shows a compact status pill and expands on hover.

## Behavior

- Disabled by default (`dynamicIsland: false` in settings defaults).
- Surface override: `dynamicIslandSurface` (`"match"` default to follow `surfaceStyle`, or `"solid"` to keep the island opaque over open apps while widgets stay Frosted/Liquid Glass). Shown under **Dynamic Island** settings when enabled.
- When enabled, a transparent always-on-top island window is shown at the top-center of the primary monitor.
- Collapsed state: thin pill, or compact `30px` live capsule when active (Timer capsule shows a red progress ring + remaining time when `Live Timer Capsule` is enabled, `dynamicIslandLiveTimer: true` by default; Audio capsule shows thumbnail + waveform when `Live Audio Capsule` is enabled, `dynamicIslandLiveAudio: true` by default). Priority when multiple are active: completed Timer (`DONE`, auto-hides after the ~10s alert) > playing Audio > running Timer. If the corresponding live capsule setting is disabled while active, the resting `6px` top line indicator highlights in Widget Red.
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

## Pages / Tabs

- Expanded island uses page dots (not text tabs). Dots are **common and centered in the header** for all pages.
- Max visible dots: **4** at a time. When more than 4 pages exist, the dot strip acts as a 4-dot sliding window that shifts left/right with navigation while all pages remain reachable.
- Navigation: click dots, press `Shift+Tab` while expanded/hovered, or horizontal swipe/drag on the page content (pointer swipe). Swipe ignores button/interactive controls.
- Layout rule (recommended): keep the header structure consistent across pages (left context / centered dots / right context) so the dots never shift; page-specific content goes in the body.

## Content (current)

- Home (body): current media (title/artist/cover) with previous/play-pause/next controls and seek slider, and quick actions (Wi-Fi, Bluetooth, mute, Settings).
- Clipboard (body): text-only, in-memory clipboard history (up to 8 recent items), one-line truncated previews, click an item to copy it back.
- Note (body): persisted quick borderless text note (`islandNote` in settings store, 800-char limit with `count/800` indicator). Clicking into the note temporarily allows focus activation on the island window so typing works on Windows, then restores `WS_EX_NOACTIVATE` on blur/collapse.
- Timer (body): in-memory focus countdown (`MM:SS`, switching to `HH:MM:SS` at `>= 1h` up to `24:00:00` max; `-1M`/`+1M` hold-to-accelerate steppers, `Start`/`Pause`/`Restart`, progress bar, `1M`/`5M`/`15M`/`25M`/`1H` presets, and a ~10s chime-and-pause Web Audio completion alarm that stops immediately on restart/reset/adjust).
- Header (shared structure): centered dots on every page. Left shows page context (Home: time/date, Clipboard/Note/Timer: page label). Right shows page context/actions (Home: weather/RAM/battery, Clipboard: `count/8` + Clear, Note: `count/800` + Clear, Timer: status + Reset). Clipboard text changes are captured in memory via OS clipboard update notifications only while the island is enabled.

## How to add a new tab/page

1. Add a page entry to `ISLAND_PAGES` in `src/island/IslandApp.tsx` (`{ id, label }`) and extend the `IslandPage` union (derived from `ISLAND_PAGES`).
2. Up to **4** dots are shown in the header at once; additional pages automatically slide the 4-dot window left/right on navigation.
3. Add the page body in the page-content switch (page-specific content only; do **not** reuse Home media/quick-action rows unless intentional).
4. Add the page's header-left/header-right content in the shared header switches (keep the same header layout so dots stay centered).
5. If the page needs live polling data, gate polling/fetching behind `enabled && hovered && page === "your-page"` (while event-driven background listeners like Clipboard stay gated behind `enabled`).
6. Keep styling token-based (`--theme-*`, `--color-nothing-*`, `font-*`, `text-widget-*`) and scale-aware (`var(--island-scale)` / existing island classes).
7. Update this doc when page behavior/content changes.

## Notes

- This is an overlay window, not a desktop-grid widget; it does not use `WIDGET_SIZES`/grid placement.
- Uses existing theme tokens (`--theme-*`, `--color-*`, `text-widget-*`, `font-*` utilities) and no proprietary Nothing assets.
- Clipboard history is intentionally non-persistent (memory only) and does not log clipboard contents.
