# RAM Widget

Real-time memory usage monitor with dot-matrix graph.

## DraggableWidget Config

| Property         | Value                             |
| ---------------- | --------------------------------- |
| Size             | 9x9 grid units (180px x 180px)    |
| Border radius    | Standard (`var(--radius-widget)`) |
| Padding          | Default (`var(--unit)`)           |
| Initial position | `{ x: 86, y: 1 }` (units)         |

## Layout

One stat row at top, a `calc(var(--unit) * 0.85)` gap below it, then the
dot-matrix graph anchored to the bottom of the remaining space.

```
+-----------------------------------+
| RAM                         45.2% |
|                                   |
| . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . |
| . . . . . . . . . . . . . . . . . |
| . . . . . . O O O . . . . . . . . |
| . . . . . O O O O . . . . . . . . |
| . . . . O O O O O O . . . . . . . |
| . . . O O O O O O O O . . . . . . |
| . . O O O O O O O O O O . . . . . |
| . O O O O O O O O O O O O . . . . |
| O O O O O O O O O O O O O . . . . |
+-----------------------------------+
```

## Elements

### Title "RAM" (top-left)

| Property       | Value                 |
| -------------- | --------------------- |
| Font           | Doto (`font-dot`)     |
| Size           | `--widget-size * 0.1` |
| Colour         | `text-theme-primary`  |
| Letter spacing | `tracking-widest`     |
| Line height    | `leading-none`        |

### Percentage (top-right)

| Property       | Value                                      |
| -------------- | ------------------------------------------ |
| Font           | Doto (`font-dot`)                          |
| Size           | `--widget-size * 0.1`                      |
| Colour         | `text-theme-primary`                       |
| Letter spacing | `tracking-widest`                          |
| Line height    | `leading-none`                             |
| Alignment      | Right (`text-right`)                       |
| Format         | `{percent}%` with 1 decimal (e.g. "45.2%") |

## Dot-Matrix Graph

### SVG Specs

| Property      | Value                                                        |
| ------------- | ------------------------------------------------------------ |
| ViewBox       | `0 0 140 103.63` (`matrixGrid(16, 12)`)                      |
| Columns       | 16                                                           |
| Rows          | 12                                                           |
| Dot radius    | `MATRIX_DOT_RADIUS` (1.8)                                    |
| Dot spacing   | ~9.09 (matches Audio Visualizer horizontal & vertical pitch) |
| Origin offset | 1.8 (outer dot edges flush with `1u` card padding & header)  |

Uses `matrixGrid(16, 12)` in `src/lib/constants.ts`, matching Audio
Visualizer's spacing (`~9.09`) and edge-flush `1.8` origin so left/right dot
edges align directly under `RAM` and `{percent}%`. The grid anchors to the
bottom (`xMidYMax meet`) with `calc(var(--unit) * 0.85)` separating the stat
row from the grid.

### Dot Colours

| State    | Class                 | Description      |
| -------- | --------------------- | ---------------- |
| Active   | `fill-theme-primary`  | Memory usage dot |
| Inactive | `fill-theme-inactive` | Background dot   |

### Graph Logic

- History stores last 16 data points (one per column)
- New data pushes in from the right, oldest drops off the left
- Active rows calculated: `Math.max(1, Math.round((usedPercent / 100) * ROWS))`
- Dots fill from bottom up

## Behaviour

| Property        | Value                                            |
| --------------- | ------------------------------------------------ |
| Update interval | 2000ms (2 seconds)                               |
| Data source     | `invoke("get_memory_usage")` (Tauri IPC to Rust) |
| Rust command    | `get_memory_usage` in `src-tauri/src/lib.rs`     |
| sysinfo crate   | v0.39                                            |
| History size    | 16 data points                                   |
| Fallback        | Keeps default values (0%) if invoke fails        |

### Data Structure

```typescript
interface MemoryInfo {
  total_bytes: number;
  used_bytes: number;
  available_bytes: number;
  used_percent: number;
}
```
