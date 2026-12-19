import { LazyStore } from "@tauri-apps/plugin-store";
import { emit } from "@tauri-apps/api/event";
import { enable, isEnabled } from "@tauri-apps/plugin-autostart";
import { DEFAULT_UNIT, UNIT_OPTIONS } from "../lib/placement";
import { isTauri } from "../lib/tauri";

export type ThemeMode = "dark" | "light" | "system";
export type SurfaceStyle = "solid" | "glass" | "liquid";
export type IslandSurface = "match" | "solid";
export type TempUnit = "celsius" | "fahrenheit";

export interface AppSettings {
  wallpaper: string;
  widgets: Record<string, boolean>;
  positions: Record<string, { x: number; y: number }>;
  unit: number;
  theme: ThemeMode;
  surfaceStyle: SurfaceStyle;
  glassOpacity: number;
  weatherCity: string;
  tempUnit: TempUnit;
  dynamicIsland: boolean;
  dynamicIslandLiveAudio: boolean;
  dynamicIslandLiveTimer: boolean;
  dynamicIslandSurface: IslandSurface;
}

const DEFAULTS: AppSettings = {
  wallpaper: "default",
  widgets: {
    clock: true,
    digital: false,
    calendar: true,
    weather: true,
    globe: false,
    ram: true,
    wifi: true,
    bluetooth: true,
    volume: true,
    music: true,
    screentime: true,
    countdown: true,
    visualizer: false,
    year: false,
  },
  positions: {},
  unit: DEFAULT_UNIT,
  theme: "dark",
  surfaceStyle: "solid",
  glassOpacity: 35,
  weatherCity: "",
  tempUnit: "celsius",
  dynamicIsland: false,
  dynamicIslandLiveAudio: true,
  dynamicIslandLiveTimer: true,
  dynamicIslandSurface: "match",
};

const tauriStore = isTauri
  ? new LazyStore("settings.json", {
      defaults: DEFAULTS as unknown as Record<string, unknown>,
      autoSave: true,
    })
  : null;

// Plain-browser fallback (`bun run dev` outside Tauri): mirror settings into
// localStorage so the preview keeps positions and choices across reloads.
// localStorage can throw (privacy mode, disabled); memory keeps the session
// working without persistence.
const memoryFallback: Record<string, unknown> = {};
const FALLBACK_PREFIX = "nothing-wallpaper:";

function storageAvailable(): boolean {
  try {
    return typeof localStorage !== "undefined";
  } catch {
    return false;
  }
}

export async function getValue<T>(key: string): Promise<T | null> {
  if (tauriStore) return (await tauriStore.get<T>(key)) ?? null;
  if (!storageAvailable()) return (memoryFallback[key] as T) ?? null;
  const raw = localStorage.getItem(FALLBACK_PREFIX + key);
  return raw == null ? null : (JSON.parse(raw) as T);
}

export async function setValue(key: string, value: unknown): Promise<void> {
  if (tauriStore) {
    await tauriStore.set(key, value);
    return;
  }
  memoryFallback[key] = value;
  if (storageAvailable()) {
    localStorage.setItem(FALLBACK_PREFIX + key, JSON.stringify(value));
  }
}

export async function ensureDefaultAutostart(): Promise<boolean> {
  if (!isTauri) return true;
  try {
    const configured = await getValue<boolean>("autostart_configured");
    if (configured === null || configured === undefined) {
      await enable();
      await setValue("autostart_configured", true);
      return true;
    }
    return await isEnabled();
  } catch (err) {
    console.error("Failed to ensure default autostart:", err);
    return false;
  }
}

export function getDefaultSettings(): AppSettings {
  return {
    ...DEFAULTS,
    widgets: { ...DEFAULTS.widgets },
    positions: {},
  };
}

export async function loadSettings(): Promise<AppSettings> {
  const wallpaper = (await getValue<string>("wallpaper")) ?? DEFAULTS.wallpaper;
  const storedWidgets = await getValue<Record<string, boolean>>("widgets");
  const widgets = { ...DEFAULTS.widgets, ...storedWidgets };
  const positions =
    (await getValue<Record<string, { x: number; y: number }>>("positions")) ?? DEFAULTS.positions;
  const storedUnit = await getValue<number>("unit");
  const unit = storedUnit != null && UNIT_OPTIONS.includes(storedUnit) ? storedUnit : DEFAULT_UNIT;
  const storedTheme = await getValue<ThemeMode>("theme");
  const theme =
    storedTheme === "light" || storedTheme === "dark" || storedTheme === "system"
      ? storedTheme
      : DEFAULTS.theme;
  const storedSurface = await getValue<SurfaceStyle>("surfaceStyle");
  const surfaceStyle =
    storedSurface === "glass" || storedSurface === "solid" || storedSurface === "liquid"
      ? storedSurface
      : DEFAULTS.surfaceStyle;
  const storedGlassOpacity = await getValue<number>("glassOpacity");
  const glassOpacity =
    typeof storedGlassOpacity === "number" && storedGlassOpacity >= 10 && storedGlassOpacity <= 80
      ? storedGlassOpacity
      : DEFAULTS.glassOpacity;
  const weatherCity = (await getValue<string>("weatherCity")) ?? DEFAULTS.weatherCity;
  const storedTempUnit = await getValue<TempUnit>("tempUnit");
  const tempUnit =
    storedTempUnit === "celsius" || storedTempUnit === "fahrenheit"
      ? storedTempUnit
      : DEFAULTS.tempUnit;
  const storedDynamicIsland = await getValue<boolean>("dynamicIsland");
  const dynamicIsland =
    typeof storedDynamicIsland === "boolean" ? storedDynamicIsland : DEFAULTS.dynamicIsland;
  const storedLiveAudio = await getValue<boolean>("dynamicIslandLiveAudio");
  const dynamicIslandLiveAudio =
    typeof storedLiveAudio === "boolean" ? storedLiveAudio : DEFAULTS.dynamicIslandLiveAudio;
  const storedLiveTimer = await getValue<boolean>("dynamicIslandLiveTimer");
  const dynamicIslandLiveTimer =
    typeof storedLiveTimer === "boolean" ? storedLiveTimer : DEFAULTS.dynamicIslandLiveTimer;
  const storedIslandSurface = await getValue<IslandSurface>("dynamicIslandSurface");
  const dynamicIslandSurface =
    storedIslandSurface === "solid" || storedIslandSurface === "match"
      ? storedIslandSurface
      : DEFAULTS.dynamicIslandSurface;
  return {
    wallpaper,
    widgets,
    positions,
    unit,
    theme,
    surfaceStyle,
    glassOpacity,
    weatherCity,
    tempUnit,
    dynamicIsland,
    dynamicIslandLiveAudio,
    dynamicIslandLiveTimer,
    dynamicIslandSurface,
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await setValue("wallpaper", settings.wallpaper);
  await setValue("widgets", settings.widgets);
  await setValue("positions", settings.positions);
  await setValue("unit", settings.unit);
  await setValue("theme", settings.theme);
  await setValue("surfaceStyle", settings.surfaceStyle);
  await setValue("glassOpacity", settings.glassOpacity);
  await setValue("weatherCity", settings.weatherCity);
  await setValue("tempUnit", settings.tempUnit);
  await setValue("dynamicIsland", settings.dynamicIsland);
  await setValue("dynamicIslandLiveAudio", settings.dynamicIslandLiveAudio);
  await setValue("dynamicIslandLiveTimer", settings.dynamicIslandLiveTimer);
  await setValue("dynamicIslandSurface", settings.dynamicIslandSurface);
  if (isTauri) await emit("settings-changed", settings);
}
