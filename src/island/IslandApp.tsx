import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { loadSettings, type AppSettings } from "../settings/settings-store";
import { DEFAULT_UNIT } from "../lib/placement";
import { useTheme } from "../hooks/useTheme";
import { fetchWeather, getWeatherEmoji, type WeatherData } from "../lib/weather";
import { isTauri } from "../lib/tauri";

interface MediaStatus {
  is_playing: boolean;
  title: string;
  artist: string;
  album: string;
  cover_base64?: string;
}

interface WifiStatus {
  enabled: boolean;
  connected: boolean;
  ssid: string;
  signal_level: number;
  rx_rate: string;
  tx_rate: string;
}

interface BluetoothStatus {
  enabled: boolean;
  connected: boolean;
  device_name: string | null;
}

interface AudioVolumeInfo {
  muted: boolean;
  volume: number;
}

interface MemoryInfo {
  used_percent: number;
}

interface BatteryInfo {
  has_battery: boolean;
  percent: number;
  charging: boolean;
  ac_online: boolean;
}

const ISLAND_BASE_UNIT = 16;
const ISLAND_MIN_SCALE = 0.75;
const ISLAND_MAX_SCALE = 1.35;
const BASE_ISLAND_WIN_W = 640;
const BASE_LINE_HIT_W = 156;
const BASE_LINE_HIT_H = 22;
const BASE_PLAYING_HIT_W = 152;
const BASE_PLAYING_HIT_H = 42;
const BASE_EXPANDED_W = 504;
const BASE_EXPANDED_H = 210;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function getIslandScale(unit: number, maxWidth?: number) {
  const safeUnit = Number.isFinite(unit) && unit > 0 ? unit : DEFAULT_UNIT;
  const screenWidth =
    maxWidth ??
    (typeof window !== "undefined"
      ? window.screen.availWidth || window.innerWidth || BASE_ISLAND_WIN_W
      : BASE_ISLAND_WIN_W);
  const widthScale = Math.max(0.5, (screenWidth - 32) / BASE_EXPANDED_W);
  return Math.min(
    clamp(safeUnit / ISLAND_BASE_UNIT, ISLAND_MIN_SCALE, ISLAND_MAX_SCALE),
    widthScale,
  );
}

const MOCK_TRACKS = [
  { title: "I Am A God", artist: "Kanye West", album: "YEEZUS" },
  { title: "Blinding Lights", artist: "The Weeknd", album: "After Hours" },
  { title: "Starboy", artist: "The Weeknd", album: "Starboy" },
  { title: "Sicko Mode", artist: "Travis Scott", album: "Astroworld" },
];

const IDLE_MEDIA: MediaStatus = {
  is_playing: false,
  title: "Nothing Playing",
  artist: "Idle",
  album: "",
  cover_base64: "",
};

export default function IslandApp() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [hovered, setHovered] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [media, setMedia] = useState<MediaStatus>(IDLE_MEDIA);
  const [memoryPercent, setMemoryPercent] = useState<number>(42.0);
  const [wifi, setWifi] = useState<WifiStatus>({
    enabled: true,
    connected: true,
    ssid: "Nothing-5G",
    signal_level: 3,
    rx_rate: "4.2 MB/s",
    tx_rate: "1.1 MB/s",
  });
  const [bluetooth, setBluetooth] = useState<BluetoothStatus>({
    enabled: true,
    connected: true,
    device_name: "Nothing Ear",
  });
  const [audio, setAudio] = useState<AudioVolumeInfo>({
    muted: false,
    volume: 0.75,
  });
  const [battery, setBattery] = useState<BatteryInfo>({
    has_battery: true,
    percent: 84,
    charging: true,
    ac_online: true,
  });

  const mockIndex = useRef(0);
  const settingsRef = useRef<AppSettings | null>(null);
  const enabled = settings?.dynamicIsland ?? false;
  const unit = settings?.unit ?? DEFAULT_UNIT;

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useTheme(settings?.theme ?? "dark");

  useEffect(() => {
    document.documentElement.setAttribute("data-surface", settings?.surfaceStyle ?? "solid");
    document.documentElement.style.setProperty(
      "--glass-opacity",
      `${settings?.glassOpacity ?? 35}%`,
    );
  }, [settings?.surfaceStyle, settings?.glassOpacity]);

  useEffect(() => {
    const scale = getIslandScale(unit);
    document.documentElement.style.setProperty("--island-scale", String(scale));
    document.documentElement.style.setProperty("--widget-size", `${140 * scale}px`);
  }, [unit]);

  useEffect(() => {
    loadSettings()
      .then((loaded) => {
        setSettings(loaded);
        if (isTauri) {
          void invoke("set_island_enabled", {
            enabled: loaded.dynamicIsland,
            unit: loaded.unit ?? DEFAULT_UNIT,
          }).catch(() => {});
        }
      })
      .catch(() => {
        if (isTauri) {
          void invoke("set_island_enabled", { enabled: false, unit: DEFAULT_UNIT }).catch(() => {});
        }
      });

    const preventDrag = (e: Event) => e.preventDefault();
    document.addEventListener("dragstart", preventDrag);
    document.addEventListener("drop", preventDrag);

    const unlistenSettings = isTauri
      ? listen<AppSettings>("settings-changed", (event) => {
          const prev = settingsRef.current;
          setSettings(event.payload);
          const nextUnit = event.payload.unit ?? DEFAULT_UNIT;
          if (!prev || prev.dynamicIsland !== event.payload.dynamicIsland) {
            void invoke("set_island_enabled", {
              enabled: event.payload.dynamicIsland,
              unit: nextUnit,
            }).catch(() => {});
          } else if (event.payload.dynamicIsland && prev?.unit !== event.payload.unit) {
            void invoke("set_island_size", { unit: nextUnit }).catch(() => {});
          }
        })
      : null;

    const unlistenHover = isTauri
      ? listen<boolean>("island-hover", (event) => {
          setHovered(Boolean(event.payload));
        })
      : null;

    return () => {
      document.removeEventListener("dragstart", preventDrag);
      document.removeEventListener("drop", preventDrag);
      unlistenSettings?.then((fn) => fn());
      unlistenHover?.then((fn) => fn());
    };
  }, []);

  // Sync exact physical-pixel hit regions with the Rust mouse hook whenever scale or idle shape changes.
  useEffect(() => {
    if (!isTauri || !enabled) return;
    const syncBounds = () => {
      const islandScale = getIslandScale(unit);
      const collapsedW = (media.is_playing ? BASE_PLAYING_HIT_W : BASE_LINE_HIT_W) * islandScale;
      const collapsedH = (media.is_playing ? BASE_PLAYING_HIT_H : BASE_LINE_HIT_H) * islandScale;
      const expandedW = BASE_EXPANDED_W * islandScale;
      const expandedH = BASE_EXPANDED_H * islandScale;
      const winW = window.innerWidth || BASE_ISLAND_WIN_W * islandScale;
      const dpr = window.devicePixelRatio || 1;
      const topPad = 4 * islandScale;
      const collapsed = {
        x: ((winW - collapsedW) / 2) * dpr,
        y: -topPad * dpr,
        w: collapsedW * dpr,
        h: (collapsedH + topPad) * dpr,
      };
      const expanded = {
        x: ((winW - expandedW) / 2) * dpr,
        y: -topPad * dpr,
        w: expandedW * dpr,
        h: (expandedH + topPad) * dpr,
      };
      void invoke("set_island_bounds", { collapsed, expanded }).catch(() => {});
    };

    syncBounds();
    window.addEventListener("resize", syncBounds);
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mq.addEventListener("change", syncBounds);
    return () => {
      window.removeEventListener("resize", syncBounds);
      mq.removeEventListener("change", syncBounds);
    };
  }, [enabled, media.is_playing, unit]);

  // Clock tick
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [enabled]);

  // Weather fetch (hourly, matching WeatherWidget)
  const weatherCity = settings?.weatherCity ?? "";
  const tempUnit = settings?.tempUnit ?? "celsius";
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = async () => {
      try {
        const data = await fetchWeather(weatherCity, tempUnit);
        if (active) setWeather(data);
      } catch {
        // Retain previous weather state
      }
    };
    void load();
    const timer = setInterval(load, 60 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [enabled, weatherCity, tempUnit]);

  const fetchMedia = useCallback(async () => {
    if (!isTauri) return;
    try {
      const res = await invoke<MediaStatus>("get_media_status");
      setMedia((prev) =>
        prev.is_playing === res.is_playing &&
        prev.title === res.title &&
        prev.artist === res.artist &&
        prev.album === res.album &&
        prev.cover_base64 === res.cover_base64
          ? prev
          : res,
      );
    } catch {
      // Retain previous state
    }
  }, []);

  const fetchQuickStats = useCallback(async () => {
    if (!isTauri) return;
    try {
      const [memRes, wifiRes, btRes, volRes, batRes] = await Promise.all([
        invoke<MemoryInfo>("get_memory_usage"),
        invoke<WifiStatus>("get_wifi_status"),
        invoke<BluetoothStatus>("get_bluetooth_status"),
        invoke<AudioVolumeInfo>("get_audio_volume"),
        invoke<BatteryInfo>("get_battery_status"),
      ]);
      setMemoryPercent(memRes.used_percent);
      setWifi(wifiRes);
      setBluetooth(btRes);
      setAudio(volRes);
      setBattery(batRes);
    } catch {
      // Retain previous stats on transient failure
    }
  }, []);

  // Poll media lightly when collapsed, faster + system quick stats while expanded.
  useEffect(() => {
    if (!enabled || !isTauri) return;
    void fetchMedia();
    const mediaInterval = setInterval(fetchMedia, hovered ? 800 : 1600);
    return () => clearInterval(mediaInterval);
  }, [enabled, hovered, fetchMedia]);

  useEffect(() => {
    if (!enabled || !hovered || !isTauri) return;
    void fetchQuickStats();
    const statsInterval = setInterval(fetchQuickStats, 2000);
    return () => clearInterval(statsInterval);
  }, [enabled, hovered, fetchQuickStats]);

  const handleMediaToggle = async () => {
    if (isTauri) {
      try {
        await invoke("toggle_media_playback");
        setTimeout(fetchMedia, 220);
      } catch {
        // Ignore
      }
      return;
    }
    if (media.is_playing) {
      setMedia((prev) => ({ ...prev, is_playing: false }));
    } else if (media.title !== "Nothing Playing" && media.title !== "") {
      setMedia((prev) => ({ ...prev, is_playing: true }));
    } else {
      const track = MOCK_TRACKS[mockIndex.current % MOCK_TRACKS.length];
      mockIndex.current += 1;
      setMedia({ ...track, is_playing: true, cover_base64: "" });
    }
  };

  const handleMediaNext = async () => {
    if (isTauri) {
      try {
        await invoke("next_media_track");
        setTimeout(fetchMedia, 260);
      } catch {
        // Ignore
      }
      return;
    }
    const track = MOCK_TRACKS[mockIndex.current % MOCK_TRACKS.length];
    mockIndex.current += 1;
    setMedia({ ...track, is_playing: true, cover_base64: "" });
  };

  const handleMediaPrev = async () => {
    if (isTauri) {
      try {
        await invoke("previous_media_track");
        setTimeout(fetchMedia, 260);
      } catch {
        // Ignore
      }
      return;
    }
    mockIndex.current = (mockIndex.current + MOCK_TRACKS.length - 1) % MOCK_TRACKS.length;
    const track = MOCK_TRACKS[mockIndex.current];
    setMedia({ ...track, is_playing: true, cover_base64: "" });
  };

  const handleToggleWifi = async () => {
    if (isTauri) {
      try {
        await invoke("toggle_wifi");
        setTimeout(fetchQuickStats, 450);
      } catch {
        // Ignore
      }
      return;
    }
    setWifi((prev) => ({
      ...prev,
      enabled: !prev.enabled,
      connected: !prev.enabled,
      ssid: !prev.enabled ? "Nothing-5G" : "Wi-Fi Off",
    }));
  };

  const handleToggleBluetooth = async () => {
    if (isTauri) {
      try {
        await invoke("toggle_bluetooth");
        setTimeout(fetchQuickStats, 400);
      } catch {
        // Fallback handled in Rust
      }
      return;
    }
    setBluetooth((prev) => ({
      ...prev,
      enabled: !prev.enabled,
      connected: !prev.enabled,
      device_name: !prev.enabled ? "Nothing Ear" : null,
    }));
  };

  const handleToggleMute = async () => {
    setAudio((prev) => ({ ...prev, muted: !prev.muted }));
    if (isTauri) {
      try {
        await invoke("toggle_audio_mute");
        setTimeout(fetchQuickStats, 200);
      } catch {
        void fetchQuickStats();
      }
    }
  };

  const handleOpenSettings = () => {
    if (!isTauri) return;
    void invoke("open_settings_window").catch(() => {});
  };

  if (!enabled) return null;

  const hours = String(now.getHours() % 12 || 12).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const period = now.getHours() < 12 ? "AM" : "PM";
  const dayName = now.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase();
  const dayNum = String(now.getDate()).padStart(2, "0");
  const monthName = now.toLocaleDateString("en-US", { month: "short" }).toUpperCase();

  const displayTemp = weather ? `${weather.temperature}\u00B0` : "--\u00B0";
  const displayEmoji = weather
    ? typeof weather.isDay === "number"
      ? getWeatherEmoji(weather.weatherCode, weather.isDay)
      : (weather.emoji ?? "\u2601")
    : "\u2601";

  const hasActiveMedia =
    media.is_playing || (media.title !== "Nothing Playing" && media.title !== "");
  const isWifiOnline = wifi.enabled && wifi.connected;
  const isBatteryLow = battery.has_battery && !battery.charging && battery.percent <= 30;
  const batteryFillWidth = Math.max(1, Math.round((battery.percent / 100) * 11));

  return (
    <div className="island-stage">
      <div
        className={`island-pill bg-widget-surface text-theme-primary select-none ${
          media.is_playing ? "playing" : ""
        } ${hovered ? "expanded" : ""}`}
        onMouseEnter={() => {
          if (!isTauri) setHovered(true);
        }}
        onMouseLeave={() => {
          if (!isTauri) setHovered(false);
        }}
      >
        {/* Resting Top Line Handle (shown when no audio is playing) */}
        <div className="island-line-handle" aria-hidden="true">
          <span
            className={`island-line-indicator ${
              audio.muted ? "bg-nothing-widget-red" : "bg-theme-primary opacity-60"
            }`}
          />
        </div>

        {/* Compact Playing Capsule (left thumbnail + right 3-bar audio waveform) */}
        <div className="island-playing-compact" aria-hidden="true">
          <div className="island-playing-thumb">
            {media.cover_base64 ? (
              <img src={media.cover_base64} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="font-dot text-widget-subtitle text-theme-muted font-bold leading-none">
                (•)
              </span>
            )}
          </div>

          <div className="island-wave">
            <span className="island-wave-bar" />
            <span className="island-wave-bar" />
            <span className="island-wave-bar" />
          </div>
        </div>

        {/* Expanded Capsule View */}
        <div className="island-expanded">
          {/* Top Row: Compact Widgets (Time, Date, Weather, RAM, Battery) */}
          <div className="w-full flex items-center justify-between gap-3 leading-none overflow-hidden">
            <div className="flex items-center gap-1.5 min-w-0">
              <time
                dateTime={now.toISOString()}
                className="font-body text-widget-title text-theme-primary tabular-nums tracking-tight leading-none"
              >
                {hours}:{minutes}
              </time>
              <span className="font-dot text-widget-subtitle text-theme-muted tracking-wider leading-none">
                {period}
              </span>
              <span
                className="text-theme-muted text-widget-subtitle leading-none"
                aria-hidden="true"
              >
                ·
              </span>
              <span className="font-dot text-widget-subtitle text-theme-secondary tracking-wider truncate leading-none">
                {dayName} {dayNum} {monthName}
              </span>
            </div>

            <div className="flex items-center gap-3 flex-shrink-0">
              <div className="flex items-center gap-1">
                <span className="font-dot text-widget-period text-theme-primary leading-none">
                  {displayTemp}
                </span>
                <span className="font-emoji text-widget-period text-theme-primary leading-none">
                  {displayEmoji}
                </span>
              </div>
              <span className="font-dot text-widget-subtitle text-theme-secondary tracking-wider leading-none">
                RAM {Math.round(memoryPercent)}%
              </span>
              <div
                className={`flex items-center gap-1 font-dot text-widget-subtitle tracking-wider leading-none ${
                  isBatteryLow
                    ? "text-nothing-yellow"
                    : battery.charging
                      ? "text-theme-primary"
                      : "text-theme-secondary"
                }`}
                title={
                  battery.has_battery
                    ? `${battery.percent}%${battery.charging ? " · Charging" : ""}`
                    : "AC Power"
                }
              >
                <svg className="w-4 h-3 flex-shrink-0" viewBox="0 0 20 12" fill="none">
                  <rect
                    x="1"
                    y="1.5"
                    width="15"
                    height="9"
                    rx="2"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <rect x="17" y="4" width="2" height="4" rx="0.8" fill="currentColor" />
                  <rect
                    x="3"
                    y="3.5"
                    width={batteryFillWidth}
                    height="5"
                    rx="0.8"
                    className={
                      isBatteryLow
                        ? "fill-nothing-yellow"
                        : battery.charging
                          ? "fill-nothing-widget-red"
                          : "fill-theme-primary"
                    }
                  />
                </svg>
                <span>{battery.has_battery ? `${battery.percent}%` : "AC"}</span>
              </div>
            </div>
          </div>

          {/* Middle Row: Now Playing Media Widget */}
          <div className="w-full flex items-center gap-3.5 min-w-0 overflow-hidden">
            <div className="w-12 h-12 rounded-2xl border border-widget-subtle flex items-center justify-center flex-shrink-0 overflow-hidden">
              {media.cover_base64 ? (
                <img
                  src={media.cover_base64}
                  alt="Album Cover"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="font-dot text-widget-period text-theme-muted font-bold leading-none">
                  (•)
                </span>
              )}
            </div>

            <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
              <span
                className="font-body text-widget-title text-theme-primary font-medium truncate leading-tight"
                title={media.title}
              >
                {media.title}
              </span>
              <span
                className="font-dot text-widget-subtitle text-theme-muted truncate leading-tight tracking-wide"
                title={media.artist}
              >
                {media.artist}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0 -mr-1">
              <button
                type="button"
                onClick={handleMediaPrev}
                disabled={!hasActiveMedia && isTauri}
                aria-label="Previous Track"
                title="Previous Track"
                className="w-7 h-7 flex items-center justify-center bg-transparent border-none outline-none cursor-pointer text-theme-primary hover:text-nothing-widget-red active:scale-90 transition-colors transition-transform duration-150 disabled:opacity-25 disabled:cursor-not-allowed"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 5L3.5 12l8.5 7V5zm6.5 0L10 12l8.5 7V5z" />
                </svg>
              </button>

              <button
                type="button"
                onClick={handleMediaToggle}
                disabled={!hasActiveMedia && isTauri}
                aria-label={media.is_playing ? "Pause" : "Play"}
                title={media.is_playing ? "Pause" : "Play"}
                className={`w-7 h-7 flex items-center justify-center bg-transparent border-none outline-none cursor-pointer active:scale-90 transition-colors duration-200 disabled:opacity-25 disabled:cursor-not-allowed ${
                  media.is_playing
                    ? "text-nothing-widget-red"
                    : "text-theme-primary hover:text-nothing-widget-red"
                }`}
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                  <path
                    d={
                      media.is_playing
                        ? "M6 5 L9.5 5 L9.5 19 L6 19 Z M14.5 5 L18 5 L18 19 L14.5 19 Z"
                        : "M7 5 L12 8 L12 16 L7 19 Z M12 8 L19 12 L19 12 L12 16 Z"
                    }
                  />
                </svg>
              </button>

              <button
                type="button"
                onClick={handleMediaNext}
                disabled={!hasActiveMedia && isTauri}
                aria-label="Next Track"
                title="Next Track"
                className="w-7 h-7 flex items-center justify-center bg-transparent border-none outline-none cursor-pointer text-theme-primary hover:text-nothing-widget-red active:scale-90 transition-colors transition-transform duration-150 disabled:opacity-25 disabled:cursor-not-allowed"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M5.5 5L14 12 5.5 19V5zm6.5 0L20.5 12 12 19V5z" />
                </svg>
              </button>
            </div>
          </div>

          {/* Bottom Row: Quick Actions */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleToggleWifi}
              aria-label={`Toggle Wi-Fi: ${isWifiOnline ? wifi.ssid : "Off"}`}
              title={isWifiOnline ? `${wifi.ssid} (↓ ${wifi.rx_rate})` : "Toggle Wi-Fi"}
              className={`island-action-btn island-action-btn-wide font-dot text-widget-subtitle tracking-wider ${
                isWifiOnline ? "text-theme-primary" : "text-theme-muted"
              }`}
            >
              <svg
                className={`w-3.5 h-3.5 flex-shrink-0 ${
                  isWifiOnline ? "text-nothing-widget-red" : "text-theme-muted"
                }`}
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                {wifi.enabled ? (
                  <path d="M12 20.8L2.8 8.2A14.8 14.8 0 0 1 21.2 8.2L12 20.8Z" />
                ) : (
                  <>
                    <path d="M12 20.8L2.8 8.2A14.8 14.8 0 0 1 21.2 8.2L12 20.8Z" opacity="0.3" />
                    <line
                      x1="2"
                      y1="2"
                      x2="22"
                      y2="22"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                  </>
                )}
              </svg>
              <span className="truncate">{isWifiOnline ? wifi.ssid : "WI-FI"}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleBluetooth}
              aria-label={`Toggle Bluetooth: ${bluetooth.enabled ? "On" : "Off"}`}
              title={
                bluetooth.enabled ? bluetooth.device_name || "Bluetooth On" : "Toggle Bluetooth"
              }
              className={`island-action-btn font-dot text-widget-subtitle tracking-wider ${
                bluetooth.enabled ? "is-active" : "text-theme-muted"
              }`}
            >
              <svg
                className="w-3.5 h-3.5 flex-shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M7 7l10 10-5 5V2l5 5L7 17" />
              </svg>
              <span className="truncate">BT</span>
            </button>

            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={`Toggle Audio Mute: ${audio.muted ? "Muted" : "Active"}`}
              title={
                audio.muted ? "Unmute Audio" : `Mute Audio (${Math.round(audio.volume * 100)}%)`
              }
              className={`island-action-btn font-dot text-widget-subtitle tracking-wider ${
                audio.muted ? "is-active" : "text-theme-secondary"
              }`}
            >
              <svg
                className="w-3.5 h-3.5 flex-shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {audio.muted ? (
                  <>
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <line x1="22" y1="9" x2="16" y2="15" />
                    <line x1="16" y1="9" x2="22" y2="15" />
                  </>
                ) : (
                  <>
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  </>
                )}
              </svg>
              <span className="truncate">
                {audio.muted ? "MUTED" : `${Math.round(audio.volume * 100)}%`}
              </span>
            </button>

            <button
              type="button"
              onClick={handleOpenSettings}
              aria-label="Open Settings"
              title="Settings"
              className="island-action-btn font-dot text-widget-subtitle tracking-wider text-theme-secondary hover:text-theme-primary"
            >
              <svg
                className="w-3.5 h-3.5 flex-shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <span className="truncate">PREFS</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
