# Screen Time Widget

Nothing OS / Digital Wellbeing-style interactive activity tracker with two flippable modes: **Today View** (top active apps & durations) and **8-Day History Matrix View** (16×12 dot matrix histogram showing daily screen time, matching the RAM widget grid).

## DraggableWidget Config

| Property         | Value                             |
| ---------------- | --------------------------------- |
| Size             | 9x9 grid units (180px x 180px)    |
| Border radius    | Standard (`var(--radius-widget)`) |
| Padding          | Default (`var(--unit)`)           |
| Initial position | `{ x: 11, y: 44 }` (units)        |
| Interaction      | Click to toggle Today / History   |

## Layouts

### 1. Today View (Default)

```
+-----------------------------------+
| (•)                        4H15M  |  <- Top: red circle (left) & Total (right)
|                                   |
| VS Code                       2H  |  <- Bottom: Top 4 most-used apps
| Chrome                      1H15M |
| Spotify                      30M |
| Terminal                     15M |
| Other                        15M |  <- 5th category: remainder of total time
+-----------------------------------+
```

### 2. 8-Day History Matrix View (On Click)

```
+-----------------------------------+
| HISTORY                        6H |  <- Top: History label (left) & Target hour (right)
|                                   |
| o o o o o o o o o o • • o o o o   |  <- Bottom: 16 columns (2 cols per day)
| o o o o o o o o o o • • o o o o   |  <- 12 vertical rows (0% to 100% height)
| o o • • o o o o o o • • o o • •   |  <- • = fill-theme-primary / active
| • • • • o o • • o o • • • • • •   |  <- o = fill-theme-inactive / grey
| • • • • • • • • • • • • • • • •   |
| • • • • • • • • • • • • • • • •   |
+-----------------------------------+
```

## Elements

### Today View

| Property     | Value                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------- |
| Header Left  | Red circle with `var(--text-widget-title)` size token (`rounded-full bg-nothing-widget-red`)    |
| Header Right | Today's total duration in `font-dot text-theme-primary text-widget-title` (`H`/`M` sub-sized)   |
| App List     | Top 4 apps + "Other" in `text-widget-subtitle font-body text-theme-primary` (`H`/`M` sub-sized) |

### 8-Day History Matrix View

| Property      | Value                                                                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Header Left   | `HISTORY` in `font-dot text-theme-primary tracking-widest text-widget-title`                                                                 |
| Header Right  | Rounded target hour (e.g. `6H`) in `font-dot text-theme-primary text-widget-title`                                                           |
| Matrix Grid   | SVG 16 columns × 12 rows via `matrixGrid(16, 12)` (`viewBox="0 0 140 103.63"`, `origin = 1.8`, `spacing ≈ 9.09`, `r=1.8`), 2 columns per day |
| Header Gap    | `calc(var(--unit) * 0.85)` above bottom-anchored SVG (`xMidYMax meet`)                                                                       |
| Dot Scaling   | Proportional to rounded target hour (`daySeconds / targetMaxSeconds * 12`)                                                                   |
| Active Dots   | `fill-theme-primary` (solid theme token)                                                                                                     |
| Inactive Dots | `fill-theme-inactive` (grey inactive theme token)                                                                                            |

## Behaviour

| Property        | Value                                                                |
| --------------- | -------------------------------------------------------------------- |
| Interaction     | Single click anywhere on the widget toggles Today / History view     |
| Update interval | 1 minute (60,000ms) UI poll; 1000ms native background tracker thread |
| Data source     | Win32 `GetForegroundWindow` + `QueryFullProcessImageNameW`           |
| History Window  | Latest 8 days displayed (from 10-day session history)                |
| Daily Reset     | Automatically creates a new day bucket at midnight local time        |
| Performance     | Non-blocking in-memory Mutex cache (`get_screen_time` < 0.001ms)     |
| Fallback        | Realistic interactive mock data during plain-browser preview         |
