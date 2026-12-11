# Weather Widget

Live meteorological weather display with condition emoji, temperature, and city name.

## DraggableWidget Config

| Property         | Value                         |
| ---------------- | ----------------------------- |
| Border radius    | `var(--radius-widget)` (24px) |
| Padding          | Default (`p-4`, 16px)         |
| Initial position | `{ x: 96, y: 256 }`           |

## Layout

Temperature is anchored at the top-right, the condition emoji stays centered, and the city name is anchored at the bottom-left.

```
+---------------------------+
|                    28deg  |
|                           |
|             cloud         |
|                           |
|  London                   |
+---------------------------+
```

## Elements

### Temperature

| Property | Value                         |
| -------- | ----------------------------- |
| Font     | Doto (`font-dot`)             |
| Size     | `--widget-size * 0.1`         |
| Colour   | `--theme-text-primary`        |
| Position | `absolute top-0 right-0`      |
| Case     | Uppercase                     |
| Content  | Live temperature (e.g. `24°`) |

### Weather Condition Emoji (main visual)

| Property    | Value                                                                                   |
| ----------- | --------------------------------------------------------------------------------------- |
| Font        | Noto Emoji (`font-emoji`)                                                               |
| Size        | `--widget-size * 0.39`                                                                  |
| Colour      | `--theme-text-primary`                                                                  |
| Position    | Centered by the widget's `flex items-center justify-center` container                   |
| Line height | `leading-none`                                                                          |
| Mapping     | WMO code & day/night status to Noto Emoji glyphs (sun, 8 astronomical moon phases, etc) |

### City Name

| Property       | Value                                       |
| -------------- | ------------------------------------------- |
| Font           | Doto (`font-dot`)                           |
| Size           | `--widget-size * 0.1` (`text-widget-title`) |
| Colour         | `--theme-text-secondary`                    |
| Position       | `absolute -bottom-px left-0` (1px down)     |
| Letter spacing | `tracking-wider`                            |
| Case           | Sentence case                               |
| Content        | Live detected or configured city            |

## Behaviour

| Property        | Value                                                                   |
| --------------- | ----------------------------------------------------------------------- |
| Data source     | Open-Meteo Forecast & Geocoding APIs (free, no API key required)        |
| Location        | Auto-detected via IP geolocation or custom city name from settings      |
| Day/Night cycle | Open-Meteo `is_day` displays sun during day or live moon phase at night |
| Lunar phases    | Synodic calculation maps clear night skies to 8 moon phases (🌑 to 🌘)  |
| Update interval | 1 hour (3,600,000ms) with local cache fallback                          |
| Units           | Celsius (°C) or Fahrenheit (°F) user-configurable                       |
