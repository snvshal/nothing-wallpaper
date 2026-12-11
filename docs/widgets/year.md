# Year Progress Widget

Year-in-dots tracker. One dot represents one day of the current calendar year: elapsed days illuminate, today is a single Widget Red dot, and remaining days stay dim. The days sit on a single uniform dot grid that fills the card, reading left to right and top to bottom.

## DraggableWidget Config

| Property         | Value                             |
| ---------------- | --------------------------------- |
| Size             | 19x9 grid units (380px x 180px)   |
| Border radius    | Standard (`var(--radius-widget)`) |
| Padding          | Default (`var(--unit)`)           |
| Initial position | `{ x: 21, y: 1 }` (units)         |

## Layout

Single header row at top, a `0.7u` gap, then one uniform dot grid spanning the card width and anchored to the bottom (`xMidYMax meet`). Using `matrixGrid(34, 11, 340)` aligns outer dot edges flush with the `1u` card padding and header edges while keeping `MATRIX_DOT_RADIUS` (`1.8`) identical to the sand timer's dots, with equal horizontal and vertical gaps. Days fill left to right, then top to bottom: Jan 1 is the top-left dot, and the last dot of the year can leave the rest of the final row empty.

```
+-------------------------------------------------------------------+
| 2026                                                        74.5% |
|                                                                   |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . . . . . . . . . .               |
+-------------------------------------------------------------------+
```

## Elements

### Year (top-left)

| Property       | Value                                       |
| -------------- | ------------------------------------------- |
| Font           | Doto (`font-dot`)                           |
| Size           | `--widget-size * 0.1` (`text-widget-title`) |
| Colour         | `text-theme-primary`                        |
| Letter spacing | `tracking-widest`                           |
| Line height    | `leading-none`                              |
| Format         | `{year}` (e.g. "2026")                      |

### Percentage (top-right)

| Property       | Value                                       |
| -------------- | ------------------------------------------- |
| Font           | Doto (`font-dot`)                           |
| Size           | `--widget-size * 0.1` (`text-widget-title`) |
| Colour         | `text-theme-primary`                        |
| Letter spacing | `tracking-widest`                           |
| Line height    | `leading-none`                              |
| Alignment      | Right (`text-right`)                        |
| Format         | One decimal (e.g. "74.5%")                  |

## Dot-Matrix Year

### SVG Specs

| Property   | Value                                                        |
| ---------- | ------------------------------------------------------------ |
| ViewBox    | `0 0 340 105.54` (`matrixGrid(34, 11, 340)`)                 |
| Columns    | 34                                                           |
| Rows       | 11                                                           |
| Dot radius | `MATRIX_DOT_RADIUS` (1.8)                                    |
| Pitch      | ~10.19 (equal horizontal and vertical spacing, origin `1.8`) |
| Fill order | Left to right, then top to bottom                            |

- Jan 1 is the top-left dot; the grid fills row by row, with outer dot edges flush to the `1u` card padding (`origin = 1.8`) directly beneath `2026` and `{percent}%`.
- 374 cells; exactly `totalDays` (365 or 366) render, so the visible dot count always equals the number of days in the year.
- The leftover cells (always fewer than a full row) stay empty, marking where the year ends.
- The `340`-wide viewBox maps 1:1 to the card's content width at the default grid unit, so the dots match the sand timer's dot size.

### Dot Colours

| State    | Class                     | Description        |
| -------- | ------------------------- | ------------------ |
| Elapsed  | `fill-theme-primary`      | Completed days     |
| Today    | `fill-nothing-widget-red` | Current day accent |
| Upcoming | `fill-theme-inactive`     | Remaining days     |

## Behaviour

| Property        | Value                                                     |
| --------------- | --------------------------------------------------------- |
| Update interval | 60000ms (1 minute)                                        |
| Data source     | Local system clock — no IPC or backend command            |
| Year rollover   | Recomputed from the current date; dots reset on Jan 1     |
| Theme support   | Dark, Light, System, Solid, and Glass via theme tokens    |
| Fallback        | Works in the plain-browser preview (pure date arithmetic) |

### Day Math

`src/lib/year.ts` exposes `getYearProgress(now)`:

- `totalDays = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000`
- `dayOfYear` uses UTC-normalized local year/month/day, avoiding DST off-by-one errors
- `daysRemaining = totalDays - dayOfYear`
- `percent = ((dayOfYear - 1 + fractionOfDay) / totalDays) * 100`
