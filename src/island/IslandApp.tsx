import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getValue, loadSettings, setValue, type AppSettings } from "../settings/settings-store";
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
  position_secs: number;
  duration_secs: number;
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

const ISLAND_PAGES = [
  { id: "home", label: "Home" },
  { id: "clipboard", label: "Clipboard" },
  { id: "note", label: "Note" },
  { id: "timer", label: "Timer" },
] as const;

type IslandPage = (typeof ISLAND_PAGES)[number]["id"];

const MAX_VISIBLE_PAGE_DOTS = 4;

function getNextDotWindowStart(currentStart: number, targetIndex: number, totalPages: number) {
  const maxStart = Math.max(0, totalPages - MAX_VISIBLE_PAGE_DOTS);
  let nextStart = currentStart;
  if (targetIndex < nextStart) {
    nextStart = targetIndex;
  } else if (targetIndex >= nextStart + MAX_VISIBLE_PAGE_DOTS) {
    nextStart = targetIndex - MAX_VISIBLE_PAGE_DOTS + 1;
  }
  return Math.min(maxStart, Math.max(0, nextStart));
}

interface ClipboardEntry {
  id: string;
  text: string;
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
      ? window.screen.width || window.innerWidth || BASE_ISLAND_WIN_W
      : BASE_ISLAND_WIN_W);
  const widthScale = Math.max(0.5, (screenWidth - 32) / BASE_EXPANDED_W);
  return Math.min(
    clamp(safeUnit / ISLAND_BASE_UNIT, ISLAND_MIN_SCALE, ISLAND_MAX_SCALE),
    widthScale,
  );
}

const MOCK_TRACKS = [
  { title: "I Am A God", artist: "Kanye West", album: "YEEZUS", duration_secs: 231 },
  { title: "Blinding Lights", artist: "The Weeknd", album: "After Hours", duration_secs: 200 },
  { title: "Starboy", artist: "The Weeknd", album: "Starboy", duration_secs: 230 },
  { title: "Sicko Mode", artist: "Travis Scott", album: "Astroworld", duration_secs: 312 },
];

const IDLE_MEDIA: MediaStatus = {
  is_playing: false,
  title: "Nothing Playing",
  artist: "Idle",
  album: "",
  cover_base64: "",
  position_secs: 0,
  duration_secs: 0,
};

function formatMediaTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

const MAX_CLIPBOARD_ITEMS = 8;
const ISLAND_NOTE_KEY = "islandNote";
const MAX_NOTE_LENGTH = 800;
const TIMER_PRESETS = [
  { minutes: 1, label: "1M" },
  { minutes: 5, label: "5M" },
  { minutes: 15, label: "15M" },
  { minutes: 25, label: "25M" },
  { minutes: 60, label: "1H" },
] as const;
const MIN_TIMER_SECONDS = 60;
const MAX_TIMER_SECONDS = 24 * 60 * 60;
const DEFAULT_TIMER_SECONDS = 25 * 60;
const TIMER_RING_RADIUS = 8;
const TIMER_RING_CIRCUMFERENCE = 2 * Math.PI * TIMER_RING_RADIUS;
const TIMER_ALARM_HIDE_MS = 10000;

function formatTimerClock(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function playTimerAlarm(): () => void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return () => {};
    const ctx = new AudioCtx();
    const startAt = ctx.currentTime;
    const cycleGap = 0.95;
    const repeatCount = 11; // ~9.8s total alarm duration (chime + pause)

    for (let cycle = 0; cycle < repeatCount; cycle++) {
      const base = startAt + cycle * cycleGap;
      [880, 1046.5].forEach((freq, idx) => {
        const noteStart = base + idx * 0.12;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, noteStart);
        gain.gain.setValueAtTime(0.0001, noteStart);
        gain.gain.exponentialRampToValueAtTime(0.12, noteStart + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(noteStart);
        osc.stop(noteStart + 0.18);
      });
    }

    let closed = false;
    const closeTimer = window.setTimeout(() => {
      if (closed) return;
      closed = true;
      void ctx.close().catch(() => {});
    }, 10200);

    return () => {
      if (closed) return;
      closed = true;
      window.clearTimeout(closeTimer);
      void ctx.close().catch(() => {});
    };
  } catch {
    return () => {};
  }
}

function normalizeClipboardText(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

function previewClipboardText(text: string) {
  const normalized = normalizeClipboardText(text);
  if (normalized.length <= 42) return normalized;
  return `${normalized.slice(0, 39).trimEnd()}...`;
}

export default function IslandApp() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [hovered, setHovered] = useState(false);
  const [nav, setNav] = useState<{ page: IslandPage; windowStart: number }>({
    page: ISLAND_PAGES[0].id,
    windowStart: 0,
  });
  const page = nav.page;
  const [now, setNow] = useState(() => new Date());
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [media, setMedia] = useState<MediaStatus>(IDLE_MEDIA);
  const [scrubPos, setScrubPos] = useState<number | null>(null);
  const [memoryPercent, setMemoryPercent] = useState<number>(42.0);
  const [clipboardItems, setClipboardItems] = useState<ClipboardEntry[]>([]);
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");
  const [timerDurationSecs, setTimerDurationSecs] = useState(DEFAULT_TIMER_SECONDS);
  const [timerRemainingSecs, setTimerRemainingSecs] = useState(DEFAULT_TIMER_SECONDS);
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerFinished, setTimerFinished] = useState(false);
  const [timerDoneCapsule, setTimerDoneCapsule] = useState(false);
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
  const hoveredRef = useRef(false);
  const mediaRef = useRef(false);
  const lastClipboardSeenRef = useRef<string>("");
  const copiedTimerRef = useRef<number | null>(null);
  const copyRequestIdRef = useRef(0);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const noteSaveTimerRef = useRef<number | null>(null);
  const noteLatestRef = useRef("");
  const noteLoadedRef = useRef(false);
  const noteDirtyRef = useRef(false);
  const timerEndAtRef = useRef<number | null>(null);
  const timerDurationRef = useRef(DEFAULT_TIMER_SECONDS);
  const timerHoldDelayRef = useRef<number | null>(null);
  const timerHoldIntervalRef = useRef<number | null>(null);
  const timerAlarmStopRef = useRef<(() => void) | null>(null);
  const timerDoneHideRef = useRef<number | null>(null);
  const swipeRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const suppressClickRef = useRef(false);
  const enabled = settings?.dynamicIsland ?? false;
  const liveAudioEnabled = settings?.dynamicIslandLiveAudio ?? true;
  const liveTimerEnabled = settings?.dynamicIslandLiveTimer ?? true;
  const showTimerDoneCapsule = liveTimerEnabled && timerFinished && timerDoneCapsule;
  const showAudioCapsule = !showTimerDoneCapsule && liveAudioEnabled && media.is_playing;
  const showTimerCapsule =
    showTimerDoneCapsule || (!showAudioCapsule && liveTimerEnabled && timerRunning);
  const showCompactCapsule = showTimerCapsule || showAudioCapsule;
  const unit = settings?.unit ?? DEFAULT_UNIT;
  const activePageIndex = Math.max(
    0,
    ISLAND_PAGES.findIndex((p) => p.id === page),
  );
  const visiblePages = ISLAND_PAGES.slice(nav.windowStart, nav.windowStart + MAX_VISIBLE_PAGE_DOTS);

  const setPageByIndex = useCallback((index: number) => {
    const clamped = Math.max(0, Math.min(ISLAND_PAGES.length - 1, index));
    setNav((prev) => ({
      page: ISLAND_PAGES[clamped].id,
      windowStart: getNextDotWindowStart(prev.windowStart, clamped, ISLAND_PAGES.length),
    }));
  }, []);

  const cyclePage = useCallback(() => {
    if (ISLAND_PAGES.length <= 1) return;
    setNav((prev) => {
      const idx = ISLAND_PAGES.findIndex((p) => p.id === prev.page);
      const nextIdx = idx < 0 ? 0 : (idx + 1) % ISLAND_PAGES.length;
      return {
        page: ISLAND_PAGES[nextIdx].id,
        windowStart: getNextDotWindowStart(prev.windowStart, nextIdx, ISLAND_PAGES.length),
      };
    });
  }, []);

  const setIslandFocusable = useCallback((focusable: boolean) => {
    if (!isTauri) return;
    void invoke("set_island_focusable", { focusable }).catch(() => {});
  }, []);

  const flushNoteSave = useCallback((value = noteLatestRef.current) => {
    if (noteSaveTimerRef.current !== null) {
      window.clearTimeout(noteSaveTimerRef.current);
      noteSaveTimerRef.current = null;
    }
    if (!noteDirtyRef.current) return;
    noteDirtyRef.current = false;
    void setValue(ISLAND_NOTE_KEY, value).catch(() => {});
  }, []);

  const pushClipboardText = useCallback((text: string) => {
    const normalized = normalizeClipboardText(text);
    if (!normalized || text === lastClipboardSeenRef.current) return;
    lastClipboardSeenRef.current = text;
    setClipboardItems((prev) => {
      if (prev[0]?.text === text) return prev;
      const next: ClipboardEntry[] = [
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text },
        ...prev.filter((item) => normalizeClipboardText(item.text) !== normalized),
      ];
      return next.slice(0, MAX_CLIPBOARD_ITEMS);
    });
  }, []);

  const handleSwipePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, textarea, select, a")) return;
    swipeRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    suppressClickRef.current = false;
  };

  const handleSwipePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    swipeRef.current = null;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    suppressClickRef.current = true;
    if (dx < 0) setPageByIndex(activePageIndex + 1);
    else setPageByIndex(activePageIndex - 1);
  };

  const handleSwipePointerCancel = () => {
    swipeRef.current = null;
  };

  const handlePageClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClickRef.current = false;
  };

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    hoveredRef.current = hovered;
  }, [hovered]);

  useEffect(() => {
    mediaRef.current = showCompactCapsule;
  }, [showCompactCapsule]);

  useTheme(settings?.theme ?? "dark");

  useEffect(() => {
    const effectiveSurface =
      settings?.dynamicIslandSurface === "solid" ? "solid" : (settings?.surfaceStyle ?? "solid");
    document.documentElement.setAttribute("data-surface", effectiveSurface);
    document.documentElement.style.setProperty(
      "--glass-opacity",
      `${settings?.glassOpacity ?? 35}%`,
    );
  }, [settings?.dynamicIslandSurface, settings?.surfaceStyle, settings?.glassOpacity]);

  useEffect(() => {
    const scale = getIslandScale(unit);
    document.documentElement.style.setProperty("--island-scale", String(scale));
    document.documentElement.style.setProperty("--widget-size", `${140 * scale}px`);
  }, [unit]);

  const syncBounds = useCallback((targetUnit: number, isPlaying: boolean) => {
    if (!isTauri) return;
    const islandScale = getIslandScale(targetUnit);
    const collapsedW = (isPlaying ? BASE_PLAYING_HIT_W : BASE_LINE_HIT_W) * islandScale;
    const collapsedH = (isPlaying ? BASE_PLAYING_HIT_H : BASE_LINE_HIT_H) * islandScale;
    const topPad = 4 * islandScale;
    const sidePad = 4 * islandScale;
    const expandedW = BASE_EXPANDED_W * islandScale + sidePad * 2;
    const expandedH = BASE_EXPANDED_H * islandScale;
    const dpr = window.devicePixelRatio || 1;
    const collapsed = {
      y: -topPad * dpr,
      w: collapsedW * dpr,
      h: (collapsedH + topPad) * dpr,
    };
    const expanded = {
      y: -topPad * dpr,
      w: expandedW * dpr,
      h: (expandedH + topPad) * dpr,
    };
    void invoke("set_island_bounds", { collapsed, expanded }).catch(() => {});
  }, []);

  useEffect(() => {
    getValue<string>(ISLAND_NOTE_KEY)
      .then((saved) => {
        if (!noteDirtyRef.current && typeof saved === "string") {
          const clamped = saved.slice(0, MAX_NOTE_LENGTH);
          noteLatestRef.current = clamped;
          setNoteText(clamped);
        }
      })
      .catch(() => {})
      .finally(() => {
        noteLoadedRef.current = true;
      });

    loadSettings()
      .then((loaded) => {
        setSettings(loaded);
        if (isTauri) {
          const nextUnit = loaded.unit ?? DEFAULT_UNIT;
          void invoke("set_island_enabled", {
            enabled: loaded.dynamicIsland,
            unit: nextUnit,
          })
            .then(() => {
              if (loaded.dynamicIsland) {
                syncBounds(nextUnit, mediaRef.current);
              }
            })
            .catch(() => {});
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
            })
              .then(() => {
                if (event.payload.dynamicIsland) {
                  syncBounds(nextUnit, mediaRef.current);
                }
              })
              .catch(() => {});
          } else if (event.payload.dynamicIsland && prev?.unit !== event.payload.unit) {
            void invoke("set_island_size", { unit: nextUnit })
              .then(() => {
                syncBounds(nextUnit, mediaRef.current);
              })
              .catch(() => {});
          }
        })
      : null;

    const unlistenHover = isTauri
      ? listen<boolean>("island-hover", (event) => {
          setHovered(Boolean(event.payload));
        })
      : null;

    const unlistenNextPage = isTauri
      ? listen("island-next-page", () => {
          if ((settingsRef.current?.dynamicIsland ?? false) && hoveredRef.current) {
            cyclePage();
          }
        })
      : null;

    const unlistenClipboard = isTauri
      ? listen<string>("clipboard-updated", (event) => {
          if (settingsRef.current?.dynamicIsland && typeof event.payload === "string") {
            pushClipboardText(event.payload);
          }
        })
      : null;

    return () => {
      document.removeEventListener("dragstart", preventDrag);
      document.removeEventListener("drop", preventDrag);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      if (timerHoldDelayRef.current !== null) {
        window.clearTimeout(timerHoldDelayRef.current);
      }
      if (timerHoldIntervalRef.current !== null) {
        window.clearInterval(timerHoldIntervalRef.current);
      }
      if (timerAlarmStopRef.current) {
        timerAlarmStopRef.current();
        timerAlarmStopRef.current = null;
      }
      if (timerDoneHideRef.current !== null) {
        window.clearTimeout(timerDoneHideRef.current);
        timerDoneHideRef.current = null;
      }
      if (noteSaveTimerRef.current !== null) {
        window.clearTimeout(noteSaveTimerRef.current);
        noteSaveTimerRef.current = null;
      }
      if (noteDirtyRef.current) {
        noteDirtyRef.current = false;
        void setValue(ISLAND_NOTE_KEY, noteLatestRef.current).catch(() => {});
      }
      unlistenSettings?.then((fn) => fn());
      unlistenHover?.then((fn) => fn());
      unlistenNextPage?.then((fn) => fn());
      unlistenClipboard?.then((fn) => fn());
    };
  }, [cyclePage, pushClipboardText, syncBounds]);

  useEffect(() => {
    if (!hovered || page !== "note") {
      noteInputRef.current?.blur();
      setIslandFocusable(false);
      if (!hovered) {
        flushNoteSave();
      }
    }
  }, [hovered, page, setIslandFocusable, flushNoteSave]);

  useEffect(() => {
    if (!enabled || !hovered) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Tab" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        if (!e.repeat) cyclePage();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, hovered, cyclePage]);

  // Sync exact physical-pixel hit regions with the Rust mouse hook whenever scale or idle shape changes.
  useEffect(() => {
    if (!isTauri || !enabled) return;
    const handleSync = () => syncBounds(unit, showCompactCapsule);

    handleSync();
    window.addEventListener("resize", handleSync);
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mq.addEventListener("change", handleSync);
    return () => {
      window.removeEventListener("resize", handleSync);
      mq.removeEventListener("change", handleSync);
    };
  }, [enabled, showCompactCapsule, unit, syncBounds]);

  // Clock tick
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [enabled]);

  // Countdown timer tick
  useEffect(() => {
    if (!enabled || !timerRunning) return;
    const syncRemaining = () => {
      if (timerEndAtRef.current === null) return;
      const left = Math.max(0, Math.ceil((timerEndAtRef.current - Date.now()) / 1000));
      setTimerRemainingSecs(left);
      if (left <= 0) {
        timerEndAtRef.current = null;
        setTimerRunning(false);
        setTimerFinished(true);
        setTimerDoneCapsule(true);
        if (timerDoneHideRef.current !== null) {
          window.clearTimeout(timerDoneHideRef.current);
        }
        timerDoneHideRef.current = window.setTimeout(() => {
          setTimerDoneCapsule(false);
          timerDoneHideRef.current = null;
        }, TIMER_ALARM_HIDE_MS);
        if (timerAlarmStopRef.current) {
          timerAlarmStopRef.current();
        }
        timerAlarmStopRef.current = playTimerAlarm();
      }
    };
    syncRemaining();
    const timer = setInterval(syncRemaining, 250);
    return () => clearInterval(timer);
  }, [enabled, timerRunning]);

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
        prev.cover_base64 === res.cover_base64 &&
        Math.abs(prev.position_secs - res.position_secs) < 0.2 &&
        Math.abs(prev.duration_secs - res.duration_secs) < 0.2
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

  const readClipboard = useCallback(async () => {
    if (!isTauri) return;
    try {
      const text = await invoke<string | null>("get_clipboard_text");
      if (typeof text !== "string") return;
      pushClipboardText(text);
    } catch {
      // Ignore clipboard read failures (permission/empty/unsupported)
    }
  }, [pushClipboardText]);

  useEffect(() => {
    if (!enabled || !isTauri) return;
    void readClipboard();
  }, [enabled, readClipboard]);

  // Browser preview mock timer tick
  useEffect(() => {
    if (isTauri || !enabled || !media.is_playing || media.duration_secs <= 0) return;
    const timer = setInterval(() => {
      setMedia((prev) => {
        if (!prev.is_playing || prev.duration_secs <= 0) return prev;
        const nextPos = prev.position_secs + 1;
        return {
          ...prev,
          position_secs: nextPos >= prev.duration_secs ? 0 : nextPos,
        };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [enabled, media.is_playing, media.duration_secs]);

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
      setMedia({ ...track, is_playing: true, cover_base64: "", position_secs: 0 });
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
    setMedia({ ...track, is_playing: true, cover_base64: "", position_secs: 0 });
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
    setMedia({ ...track, is_playing: true, cover_base64: "", position_secs: 0 });
  };

  const commitSeek = async (targetSecs: number) => {
    const clamped = clamp(targetSecs, 0, Math.max(0, media.duration_secs));
    setScrubPos(null);
    setMedia((prev) => ({ ...prev, position_secs: clamped }));
    if (isTauri) {
      try {
        await invoke("seek_media_to", { positionSecs: clamped });
        setTimeout(fetchMedia, 200);
      } catch {
        // Ignore
      }
    }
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

  const handleCopyClipboardItem = async (item: ClipboardEntry) => {
    const requestId = ++copyRequestIdRef.current;
    const prevSeen = lastClipboardSeenRef.current;
    lastClipboardSeenRef.current = item.text;
    try {
      if (isTauri) {
        await invoke("set_clipboard_text", { text: item.text });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(item.text);
      } else {
        return;
      }
      if (requestId !== copyRequestIdRef.current) return;
      setCopiedItemId(item.id);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedItemId((curr) => (curr === item.id ? null : curr));
        copiedTimerRef.current = null;
      }, 1200);
    } catch {
      if (requestId === copyRequestIdRef.current) {
        lastClipboardSeenRef.current = prevSeen;
      }
      // Ignore copy failures
    }
  };

  const handleClearClipboard = () => {
    copyRequestIdRef.current += 1;
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
    setClipboardItems([]);
    setCopiedItemId(null);
    lastClipboardSeenRef.current = "";
  };

  const handleNoteChange = (nextText: string) => {
    const clamped = nextText.slice(0, MAX_NOTE_LENGTH);
    noteLatestRef.current = clamped;
    noteDirtyRef.current = true;
    setNoteText(clamped);
    if (noteSaveTimerRef.current !== null) {
      window.clearTimeout(noteSaveTimerRef.current);
    }
    noteSaveTimerRef.current = window.setTimeout(() => {
      noteSaveTimerRef.current = null;
      if (noteLoadedRef.current) {
        noteDirtyRef.current = false;
        void setValue(ISLAND_NOTE_KEY, noteLatestRef.current).catch(() => {});
      }
    }, 250);
  };

  const handleClearNote = () => {
    noteLatestRef.current = "";
    noteDirtyRef.current = true;
    setNoteText("");
    flushNoteSave("");
    noteInputRef.current?.focus();
  };

  const stopTimerHold = useCallback(() => {
    if (timerHoldDelayRef.current !== null) {
      window.clearTimeout(timerHoldDelayRef.current);
      timerHoldDelayRef.current = null;
    }
    if (timerHoldIntervalRef.current !== null) {
      window.clearInterval(timerHoldIntervalRef.current);
      timerHoldIntervalRef.current = null;
    }
  }, []);

  const stopTimerAlarm = useCallback(() => {
    if (timerAlarmStopRef.current) {
      timerAlarmStopRef.current();
      timerAlarmStopRef.current = null;
    }
    if (timerDoneHideRef.current !== null) {
      window.clearTimeout(timerDoneHideRef.current);
      timerDoneHideRef.current = null;
    }
    setTimerDoneCapsule(false);
  }, []);

  useEffect(() => {
    if (!enabled) {
      stopTimerHold();
      stopTimerAlarm();
    }
  }, [enabled, stopTimerAlarm, stopTimerHold]);

  const handleToggleTimer = () => {
    stopTimerHold();
    stopTimerAlarm();
    if (timerRunning) {
      if (timerEndAtRef.current !== null) {
        const left = Math.max(0, Math.ceil((timerEndAtRef.current - Date.now()) / 1000));
        setTimerRemainingSecs(left);
      }
      timerEndAtRef.current = null;
      setTimerRunning(false);
      return;
    }
    const startSecs =
      timerFinished || timerRemainingSecs <= 0 ? timerDurationSecs : timerRemainingSecs;
    setTimerRemainingSecs(startSecs);
    setTimerFinished(false);
    timerEndAtRef.current = Date.now() + startSecs * 1000;
    setTimerRunning(true);
  };

  const handleResetTimer = () => {
    stopTimerHold();
    stopTimerAlarm();
    timerEndAtRef.current = null;
    setTimerRunning(false);
    setTimerFinished(false);
    setTimerRemainingSecs(timerDurationSecs);
  };

  const handleSelectTimerPreset = (minutes: number) => {
    stopTimerHold();
    stopTimerAlarm();
    const secs = clamp(minutes * 60, MIN_TIMER_SECONDS, MAX_TIMER_SECONDS);
    timerDurationRef.current = secs;
    timerEndAtRef.current = null;
    setTimerRunning(false);
    setTimerFinished(false);
    setTimerDurationSecs(secs);
    setTimerRemainingSecs(secs);
  };

  const adjustTimer = useCallback(
    (deltaMinutes: number) => {
      stopTimerAlarm();
      const next = clamp(
        timerDurationRef.current + deltaMinutes * 60,
        MIN_TIMER_SECONDS,
        MAX_TIMER_SECONDS,
      );
      timerDurationRef.current = next;
      timerEndAtRef.current = null;
      setTimerFinished(false);
      setTimerDurationSecs(next);
      setTimerRemainingSecs(next);
      if (
        (deltaMinutes < 0 && next <= MIN_TIMER_SECONDS) ||
        (deltaMinutes > 0 && next >= MAX_TIMER_SECONDS)
      ) {
        stopTimerHold();
      }
    },
    [stopTimerAlarm, stopTimerHold],
  );

  const startTimerHold = (deltaMinutes: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || timerRunning) return;
    stopTimerHold();
    adjustTimer(deltaMinutes);
    let ticks = 0;
    timerHoldDelayRef.current = window.setTimeout(() => {
      timerHoldDelayRef.current = null;
      timerHoldIntervalRef.current = window.setInterval(() => {
        ticks += 1;
        const stepMultiplier = ticks > 16 ? 15 : ticks > 6 ? 5 : 1;
        adjustTimer(deltaMinutes * stepMultiplier);
      }, 90);
    }, 350);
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
  const canSeek = hasActiveMedia && media.duration_secs > 0;
  const shownPos = canSeek ? clamp(scrubPos ?? media.position_secs, 0, media.duration_secs) : 0;
  const seekPercent = canSeek ? (shownPos / media.duration_secs) * 100 : 0;
  const isWifiOnline = wifi.enabled && wifi.connected;
  const isBatteryLow = battery.has_battery && !battery.charging && battery.percent <= 30;
  const batteryFillWidth = Math.max(1, Math.round((battery.percent / 100) * 11));
  const timerProgressPercent =
    timerDurationSecs > 0
      ? clamp(((timerDurationSecs - timerRemainingSecs) / timerDurationSecs) * 100, 0, 100)
      : 0;
  const timerRingDashOffset = TIMER_RING_CIRCUMFERENCE * (1 - timerProgressPercent / 100);

  return (
    <div className="island-stage">
      <div
        className={`island-pill bg-widget-surface text-theme-primary select-none ${
          showCompactCapsule ? "playing" : ""
        } ${showTimerCapsule ? "is-timer-capsule" : showAudioCapsule ? "is-audio-capsule" : ""} ${
          hovered ? "expanded" : ""
        }`}
        onMouseEnter={() => {
          if (!isTauri) setHovered(true);
        }}
        onMouseLeave={() => {
          if (!isTauri) setHovered(false);
        }}
      >
        {/* Resting Top Line Handle (shown when collapsed without compact capsule) */}
        <div className="island-line-handle" aria-hidden="true">
          <span
            className={`island-line-indicator ${
              audio.muted ||
              (!liveAudioEnabled && media.is_playing) ||
              (!liveTimerEnabled && (timerRunning || timerDoneCapsule))
                ? "bg-nothing-widget-red"
                : "bg-theme-primary opacity-60"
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

        {/* Compact Timer Capsule (left progress ring + right time remaining) */}
        <div className="island-timer-compact" aria-hidden="true">
          <svg className="island-timer-ring" viewBox="0 0 24 24">
            <circle className="island-timer-ring-track" cx="12" cy="12" r={TIMER_RING_RADIUS} />
            <circle
              className="island-timer-ring-fill"
              cx="12"
              cy="12"
              r={TIMER_RING_RADIUS}
              strokeDasharray={TIMER_RING_CIRCUMFERENCE}
              strokeDashoffset={timerRingDashOffset}
            />
          </svg>
          <span
            className={`font-body text-widget-period tabular-nums leading-none ${
              timerFinished ? "text-nothing-widget-red" : "text-theme-primary"
            }`}
          >
            {formatTimerClock(timerRemainingSecs)}
          </span>
        </div>

        {/* Expanded Capsule View */}
        <div className="island-expanded">
          {/* Header: left context + centered dots + right context */}
          <div className="island-header">
            <div className="island-header-side island-header-side-left min-w-0">
              {page === "home" ? (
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
              ) : (
                <span className="font-dot text-widget-subtitle text-theme-secondary tracking-wider truncate leading-none">
                  {ISLAND_PAGES[activePageIndex]?.label.toUpperCase()}
                </span>
              )}
            </div>

            <div className="island-page-dots" aria-label="Island pages">
              {visiblePages.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  className={`island-page-dot ${page === p.id ? "is-active" : ""}`}
                  onClick={() => setPageByIndex(nav.windowStart + idx)}
                  aria-label={`${p.label} page`}
                  aria-pressed={page === p.id}
                  title={p.label}
                />
              ))}
            </div>

            <div className="island-header-side island-header-side-right">
              {page === "home" ? (
                <div className="flex items-center gap-2 flex-shrink-0">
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
                    <svg className="island-battery-icon" viewBox="0 0 20 12" fill="none">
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
              ) : page === "clipboard" ? (
                <div className="flex items-center gap-2.5">
                  <span className="font-dot text-widget-subtitle text-theme-muted tabular-nums tracking-wider leading-none">
                    {clipboardItems.length}/{MAX_CLIPBOARD_ITEMS}
                  </span>
                  <button
                    type="button"
                    className="island-clipboard-clear font-dot text-widget-subtitle tracking-wider leading-none"
                    onClick={handleClearClipboard}
                    title="Clear clipboard history"
                  >
                    CLEAR
                  </button>
                </div>
              ) : page === "note" ? (
                <div className="flex items-center gap-2.5">
                  <span
                    className={`font-dot text-widget-subtitle tabular-nums tracking-wider leading-none ${
                      noteText.length >= MAX_NOTE_LENGTH
                        ? "text-nothing-widget-red"
                        : "text-theme-muted"
                    }`}
                  >
                    {noteText.length}/{MAX_NOTE_LENGTH}
                  </span>
                  <button
                    type="button"
                    className="island-clipboard-clear font-dot text-widget-subtitle tracking-wider leading-none"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleClearNote}
                    title="Clear note"
                  >
                    CLEAR
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2.5">
                  <span
                    className={`font-dot text-widget-subtitle tracking-wider leading-none ${
                      timerFinished
                        ? "text-nothing-widget-red"
                        : timerRunning
                          ? "text-theme-primary"
                          : "text-theme-muted"
                    }`}
                  >
                    {timerFinished
                      ? "DONE"
                      : timerRunning
                        ? "RUNNING"
                        : timerRemainingSecs < timerDurationSecs
                          ? "PAUSED"
                          : "READY"}
                  </span>
                  <button
                    type="button"
                    className="island-clipboard-clear font-dot text-widget-subtitle tracking-wider leading-none"
                    onClick={handleResetTimer}
                    title="Reset timer"
                  >
                    RESET
                  </button>
                </div>
              )}
            </div>
          </div>

          <div
            className="island-page"
            onPointerDown={handleSwipePointerDown}
            onPointerUp={handleSwipePointerUp}
            onPointerCancel={handleSwipePointerCancel}
            onClickCapture={handlePageClickCapture}
          >
            {page === "home" ? (
              <div className="island-page-content island-home">
                {/* Middle Row: Now Playing Media Widget + Audio Progress Slider */}
                <div className="island-home-player">
                  <div className="island-home-media w-full flex items-center min-w-0 overflow-hidden">
                    <div className="island-media-cover border border-widget-subtle flex items-center justify-center flex-shrink-0 overflow-hidden">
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

                    <div className="island-media-controls flex items-center flex-shrink-0">
                      <button
                        type="button"
                        onClick={handleMediaPrev}
                        disabled={!hasActiveMedia && isTauri}
                        aria-label="Previous Track"
                        title="Previous Track"
                        className="island-media-btn flex items-center justify-center bg-transparent border-none outline-none cursor-pointer text-theme-primary hover:text-nothing-widget-red transition-colors duration-150 disabled:opacity-25 disabled:cursor-not-allowed"
                      >
                        <svg viewBox="0 0 24 24" fill="currentColor">
                          <path d="M12 5L3.5 12l8.5 7V5zm6.5 0L10 12l8.5 7V5z" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        onClick={handleMediaToggle}
                        disabled={!hasActiveMedia && isTauri}
                        aria-label={media.is_playing ? "Pause" : "Play"}
                        title={media.is_playing ? "Pause" : "Play"}
                        className={`island-media-btn flex items-center justify-center bg-transparent border-none outline-none cursor-pointer transition-colors duration-200 disabled:opacity-25 disabled:cursor-not-allowed ${
                          media.is_playing
                            ? "text-nothing-widget-red"
                            : "text-theme-primary hover:text-nothing-widget-red"
                        }`}
                      >
                        <svg viewBox="0 0 24 24" fill="currentColor">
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
                        className="island-media-btn flex items-center justify-center bg-transparent border-none outline-none cursor-pointer text-theme-primary hover:text-nothing-widget-red transition-colors duration-150 disabled:opacity-25 disabled:cursor-not-allowed"
                      >
                        <svg viewBox="0 0 24 24" fill="currentColor">
                          <path d="M5.5 5L14 12 5.5 19V5zm6.5 0L20.5 12 12 19V5z" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  <div className={`island-media-seek ${canSeek ? "" : "is-disabled"}`}>
                    <div
                      className={`island-seek-track ${media.is_playing ? "is-playing" : ""}`}
                      style={{ "--seek-progress": `${seekPercent}%` } as React.CSSProperties}
                    >
                      <div className="island-seek-fill" />
                      <div className="island-seek-thumb" />
                      <input
                        type="range"
                        min={0}
                        max={canSeek ? media.duration_secs : 100}
                        step={0.5}
                        value={canSeek ? shownPos : 0}
                        disabled={!canSeek}
                        aria-label="Seek audio position"
                        className="island-seek-input"
                        onChange={(e) => setScrubPos(Number(e.target.value))}
                        onPointerUp={(e) => void commitSeek(Number(e.currentTarget.value))}
                        onPointerCancel={() => setScrubPos(null)}
                        onKeyUp={(e) => {
                          if (
                            e.key === "ArrowLeft" ||
                            e.key === "ArrowRight" ||
                            e.key === "Home" ||
                            e.key === "End"
                          ) {
                            void commitSeek(Number(e.currentTarget.value));
                          }
                        }}
                      />
                    </div>
                    <span className="island-media-time font-dot text-widget-subtitle tabular-nums leading-none">
                      {canSeek ? (
                        <>
                          <span className="text-theme-secondary">{formatMediaTime(shownPos)}</span>
                          <span>/{formatMediaTime(media.duration_secs)}</span>
                        </>
                      ) : (
                        "--:--/--:--"
                      )}
                    </span>
                  </div>
                </div>

                {/* Bottom Row: Quick Actions */}
                <div className="island-actions flex items-center">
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
                      className={isWifiOnline ? "text-nothing-widget-red" : "text-theme-muted"}
                      viewBox="0 0 24 24"
                      fill="currentColor"
                    >
                      {wifi.enabled ? (
                        <path d="M12 20.8L2.8 8.2A14.8 14.8 0 0 1 21.2 8.2L12 20.8Z" />
                      ) : (
                        <>
                          <path
                            d="M12 20.8L2.8 8.2A14.8 14.8 0 0 1 21.2 8.2L12 20.8Z"
                            opacity="0.3"
                          />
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
                      bluetooth.enabled
                        ? bluetooth.device_name || "Bluetooth On"
                        : "Toggle Bluetooth"
                    }
                    className={`island-action-btn font-dot text-widget-subtitle tracking-wider ${
                      bluetooth.enabled ? "is-active" : "text-theme-muted"
                    }`}
                  >
                    <svg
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
                      audio.muted
                        ? "Unmute Audio"
                        : `Mute Audio (${Math.round(audio.volume * 100)}%)`
                    }
                    className={`island-action-btn font-dot text-widget-subtitle tracking-wider ${
                      audio.muted ? "is-active" : "text-theme-secondary"
                    }`}
                  >
                    <svg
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
            ) : page === "clipboard" ? (
              <div className="island-page-content island-clipboard">
                <div className="island-clipboard-list">
                  {clipboardItems.length === 0 ? (
                    <div className="island-clipboard-empty font-dot text-widget-subtitle text-theme-muted">
                      {isTauri ? "COPY TEXT TO SEE IT HERE" : "CLIPBOARD UNAVAILABLE IN BROWSER"}
                    </div>
                  ) : (
                    clipboardItems.map((item) => {
                      const isCopied = copiedItemId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`island-clipboard-item ${isCopied ? "is-copied" : ""}`}
                          onClick={() => void handleCopyClipboardItem(item)}
                          title={isCopied ? "Copied!" : "Copy this item"}
                        >
                          <span className="island-clipboard-item-text font-dot text-widget-subtitle">
                            {previewClipboardText(item.text)}
                          </span>
                          <span className="island-clipboard-item-meta font-dot text-widget-subtitle">
                            {isCopied ? "COPIED" : item.text.length}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : page === "note" ? (
              <div className="island-page-content island-note">
                <textarea
                  ref={noteInputRef}
                  value={noteText}
                  maxLength={MAX_NOTE_LENGTH}
                  onChange={(e) => handleNoteChange(e.target.value)}
                  onPointerDown={() => setIslandFocusable(true)}
                  onFocus={() => setIslandFocusable(true)}
                  onBlur={() => {
                    flushNoteSave();
                    setIslandFocusable(false);
                  }}
                  placeholder="Write a note..."
                  aria-label="Island note"
                  spellCheck={false}
                  className="island-note-input font-body text-widget-period leading-relaxed"
                />
              </div>
            ) : (
              <div className="island-page-content island-timer">
                <div className="island-timer-main">
                  <div className="island-timer-row">
                    <span
                      className={`font-body text-widget-time tabular-nums leading-none ${
                        timerFinished ? "text-nothing-widget-red" : "text-theme-primary"
                      }`}
                    >
                      {formatTimerClock(timerRemainingSecs)}
                    </span>

                    <div className="island-timer-controls">
                      <button
                        type="button"
                        className="island-timer-step font-dot text-widget-subtitle tracking-wider"
                        disabled={timerRunning || timerDurationSecs <= MIN_TIMER_SECONDS}
                        onPointerDown={(e) => startTimerHold(-1, e)}
                        onPointerUp={stopTimerHold}
                        onPointerLeave={stopTimerHold}
                        onPointerCancel={stopTimerHold}
                        onKeyDown={(e) => {
                          if (!timerRunning && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            adjustTimer(-1);
                          }
                        }}
                        title="Decrease by 1 minute (hold for faster)"
                      >
                        -1M
                      </button>
                      <button
                        type="button"
                        className="island-timer-step font-dot text-widget-subtitle tracking-wider"
                        disabled={timerRunning || timerDurationSecs >= MAX_TIMER_SECONDS}
                        onPointerDown={(e) => startTimerHold(1, e)}
                        onPointerUp={stopTimerHold}
                        onPointerLeave={stopTimerHold}
                        onPointerCancel={stopTimerHold}
                        onKeyDown={(e) => {
                          if (!timerRunning && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            adjustTimer(1);
                          }
                        }}
                        title="Increase by 1 minute (hold for faster)"
                      >
                        +1M
                      </button>
                      <button
                        type="button"
                        className={`island-timer-toggle font-dot text-widget-subtitle tracking-wider ${
                          timerRunning || timerFinished ? "is-active" : "text-theme-primary"
                        }`}
                        onClick={handleToggleTimer}
                      >
                        {timerRunning ? "PAUSE" : timerFinished ? "RESTART" : "START"}
                      </button>
                    </div>
                  </div>

                  <div
                    className={`island-timer-progress ${
                      timerRunning || timerFinished ? "is-running" : ""
                    }`}
                  >
                    <div
                      className="island-timer-progress-fill"
                      style={{ width: `${timerProgressPercent}%` }}
                    />
                  </div>
                </div>

                <div className="island-actions flex items-center">
                  {TIMER_PRESETS.map(({ minutes: mins, label }) => {
                    const isSelected = timerDurationSecs === mins * 60;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => handleSelectTimerPreset(mins)}
                        className={`island-action-btn font-dot text-widget-subtitle tracking-wider ${
                          isSelected ? "is-selected text-theme-primary" : "text-theme-muted"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
