# Calendar Widget

Large date display with the weekday at top-right and the abbreviated month at bottom-left.

## DraggableWidget Config

| Property         | Value                         |
| ---------------- | ----------------------------- |
| Border radius    | `var(--radius-widget)` (24px) |
| Padding          | Default (`p-4`, 16px)         |
| Initial position | `{ x: 256, y: 96 }`           |

## Layout

Centered date number framed by the weekday at top-right and the abbreviated month at bottom-left.

```
+---------------------------+
|                     MON   |
|                           |
|            21             |
|                           |
| JAN                       |
+---------------------------+
```

## Elements

### Day Number (main)

| Property       | Value                          |
| -------------- | ------------------------------ |
| Font           | Google Sans Code (`font-body`) |
| Size           | `--widget-size * 0.39`         |
| Colour         | `#FFFFFF` (white)              |
| Position       | Centered in widget             |
| Letter spacing | `tracking-wider`               |
| Line height    | `leading-none`                 |
| Case           | Numeric (no case)              |

### Day Name

| Property       | Value                                     |
| -------------- | ----------------------------------------- |
| Font           | Doto (`font-dot`)                         |
| Size           | `--widget-size * 0.1`                     |
| Colour         | `text-theme-primary`                      |
| Position       | `absolute top-0 right-0`                  |
| Letter spacing | `tracking-wider`                          |
| Case           | Uppercase (via `toUpperCase()`)           |
| Format         | 3-letter abbreviation (e.g. "MON", "TUE") |

### Month Name

| Property       | Value                                     |
| -------------- | ----------------------------------------- |
| Font           | Doto (`font-dot`)                         |
| Size           | `--widget-size * 0.1`                     |
| Colour         | `text-theme-primary`                      |
| Position       | `absolute -bottom-px left-0` (1px down)   |
| Letter spacing | `tracking-wider`                          |
| Case           | Uppercase (via `toUpperCase()`)           |
| Format         | 3-letter abbreviation (e.g. "JAN", "FEB") |

## Behaviour

| Property        | Value                                   |
| --------------- | --------------------------------------- |
| Update interval | 60000ms (1 minute)                      |
| Data source     | `new Date()` (local system time)        |
| Locale          | `en-US`                                 |
| Day format      | Short weekday name (`weekday: "short"`) |
| Month format    | Short month name (`month: "short"`)     |
