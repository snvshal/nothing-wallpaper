import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useDragSnap } from "./hooks/useDragSnap";
import { useNativeDrag } from "./hooks/useNativeDrag";
import DraggableWidget from "./components/DraggableWidget";
import ClockWidget from "./components/ClockWidget";
import DigitalTimeWidget from "./components/DigitalTimeWidget";
import CalendarWidget from "./components/CalendarWidget";
import WeatherWidget from "./components/WeatherWidget";
import GlobeWidget from "./components/GlobeWidget";
import RamWidget from "./components/RamWidget";
import WifiWidget from "./components/WifiWidget";
import MusicWidget from "./components/MusicWidget";
import ScreentimeWidget from "./components/ScreentimeWidget";
import CountdownWidget from "./components/CountdownWidget";
import BluetoothWidget from "./components/BluetoothWidget";
import VolumeWidget from "./components/VolumeWidget";
import AudioVisualizerWidget from "./components/AudioVisualizerWidget";
import YearWidget from "./components/YearWidget";
import {
  ensureDefaultAutostart,
  loadSettings,
  saveSettings,
  type AppSettings,
} from "./settings/settings-store";
import {
  defaultPositions,
  DEFAULT_UNIT,
  evaluateLayout,
  getWidgetPixelSize,
  gridMetrics,
  WIDGET_UNIT_SIZES,
  type Screen,
} from "./lib/placement";
import { DEFAULT_WALLPAPER_URL, DEFAULT_LIGHT_WALLPAPER_URL } from "./lib/constants";
import { isTauri } from "./lib/tauri";
import { useTheme } from "./hooks/useTheme";
import "./styles/global.css";

const WIDGET_RADIUS: Record<string, string> = {
  clock: "50%",
  globe: "50%",
  digital: "9999px",
  wifi: "9999px",
  bluetooth: "50%",
  volume: "50%",
};

const NO_PADDING_WIDGETS = new Set(["clock", "globe", "digital", "wifi", "bluetooth", "volume"]);
const TRANSPARENT_SURFACE_WIDGETS = new Set(["globe"]);

const renderWidgetContent = (id: string, settings: AppSettings | null) => {
  switch (id) {
    case "clock":
      return <ClockWidget />;
    case "digital":
      return <DigitalTimeWidget />;
    case "calendar":
      return <CalendarWidget />;
    case "weather":
      return <WeatherWidget city={settings?.weatherCity} tempUnit={settings?.tempUnit} />;
    case "globe":
      return <GlobeWidget city={settings?.weatherCity} />;
    case "ram":
      return <RamWidget />;
    case "wifi":
      return <WifiWidget />;
    case "bluetooth":
      return <BluetoothWidget />;
    case "volume":
      return <VolumeWidget />;
    case "music":
      return <MusicWidget />;
    case "screentime":
      return <ScreentimeWidget />;
    case "countdown":
      return <CountdownWidget />;
    case "visualizer":
      return <AudioVisualizerWidget />;
    case "year":
      return <YearWidget />;
    default:
      return null;
  }
};

export default function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [screen, setScreen] = useState<Screen>(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  // Tracked so physical-pixel math (widget hit regions, drag coordinates)
  // survives moving the window between monitors with different scale factors.
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1);
  const settingsRef = useRef<AppSettings | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    const mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
    const onChange = () => setDpr(window.devicePixelRatio || 1);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [dpr]);

  useEffect(() => {
    ensureDefaultAutostart().catch(() => {});
    loadSettings()
      .then(setSettings)
      .catch(() => setSettings(null));

    const preventDrag = (e: Event) => e.preventDefault();
    document.addEventListener("dragstart", preventDrag);
    document.addEventListener("drop", preventDrag);

    // Tauri-only: cross-window settings sync has no counterpart in the
    // plain-browser preview.
    const unlisten = isTauri
      ? listen<AppSettings>("settings-changed", (event) => {
          const local = settingsRef.current;
          if (local && JSON.stringify(event.payload) === JSON.stringify(local)) return;
          setSettings(event.payload);
        })
      : null;
    return () => {
      document.removeEventListener("dragstart", preventDrag);
      document.removeEventListener("drop", preventDrag);
      unlisten?.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    if (!isTauri) {
      // Browser preview: keep layout responsive without any IPC.
      const onResize = () => setScreen({ width: window.innerWidth, height: window.innerHeight });
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }
    const emitScreen = () =>
      emit("screen-info", { width: window.innerWidth, height: window.innerHeight });
    const onResize = () => {
      setScreen({ width: window.innerWidth, height: window.innerHeight });
      emitScreen();
    };
    emitScreen();
    const unlistenRequest = listen("request-screen", () => emitScreen());
    window.addEventListener("resize", onResize);
    return () => {
      unlistenRequest.then((fn) => fn());
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const visibleWidgets = useMemo(
    () =>
      settings?.widgets ?? {
        clock: true,
        calendar: true,
        weather: true,
        ram: true,
      },
    [settings?.widgets],
  );
  const savedPositions = useMemo(() => settings?.positions ?? {}, [settings?.positions]);
  const unit = settings?.unit ?? DEFAULT_UNIT;
  const metrics = useMemo(() => gridMetrics(unit), [unit]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--unit", `${metrics.unit}px`);
    root.style.setProperty("--widget-size", `${metrics.widgetSize}px`);
  }, [metrics]);

  useEffect(() => {
    document.documentElement.setAttribute("data-surface", settings?.surfaceStyle ?? "solid");
    document.documentElement.style.setProperty(
      "--glass-opacity",
      `${settings?.glassOpacity ?? 35}%`,
    );
  }, [settings?.surfaceStyle, settings?.glassOpacity]);

  const seededPositions = useMemo(
    () => ({ ...defaultPositions(metrics, screen), ...savedPositions }),
    [savedPositions, metrics, screen],
  );

  const wallpaper = settings?.wallpaper ?? "default";
  const activeTheme = useTheme(settings?.theme ?? "dark");
  const defaultBgUrl =
    activeTheme === "light" ? DEFAULT_LIGHT_WALLPAPER_URL : DEFAULT_WALLPAPER_URL;

  const bgStyle: React.CSSProperties =
    wallpaper === "system"
      ? {}
      : {
          background: `url("${
            wallpaper === "default" || !isTauri ? defaultBgUrl : convertFileSrc(wallpaper)
          }") center / cover no-repeat`,
        };

  const visibleIds = useMemo(
    () => Object.keys(defaultPositions(metrics)).filter((id) => visibleWidgets[id]),
    [visibleWidgets, metrics],
  );

  const widgetContent = useMemo(() => {
    const map: Record<string, React.ReactNode> = {};
    for (const id of visibleIds) {
      map[id] = renderWidgetContent(id, settings);
    }
    return map;
  }, [visibleIds, settings]);

  const layout = useMemo(
    () => evaluateLayout(visibleIds, seededPositions, screen, metrics),
    [visibleIds, seededPositions, screen, metrics],
  );

  const commitSettings = useCallback((next: AppSettings) => {
    settingsRef.current = next;
    setSettings(next);
    void saveSettings(next);
  }, []);

  useEffect(() => {
    if (!settings) return;
    const merged = { ...settings.positions };
    let differs = false;
    for (const id of visibleIds) {
      const p = layout.placed[id];
      if (p && (!merged[id] || merged[id].x !== p.x || merged[id].y !== p.y)) {
        merged[id] = p;
        differs = true;
      }
    }
    if (!differs) return;
    commitSettings({ ...settings, positions: merged });
  }, [settings, layout, visibleIds, commitSettings]);

  const onDragEnd = useCallback(
    (id: string, position: { x: number; y: number }) => {
      const current = settingsRef.current;
      if (!current) return;
      commitSettings({
        ...current,
        positions: { ...current.positions, [id]: position },
      });
    },
    [commitSettings],
  );

  const {
    positions,
    draggingId,
    dropTarget,
    containerRef,
    beginExternal,
    moveExternal,
    endExternal,
    beginPointerDrag,
  } = useDragSnap({
    initialPositions: layout.placed,
    widgetSize: metrics.widgetSize,
    gridSize: metrics.grid,
    minGap: metrics.gap,
    margin: metrics.margin,
    onDragEnd,
  });

  const onPointerDownHandlers = useMemo(() => {
    if (isTauri) return {};
    const handlers: Record<string, (e: React.PointerEvent<HTMLDivElement>) => void> = {};
    for (const id of visibleIds) {
      handlers[id] = (e) => {
        if (e.target instanceof HTMLElement && e.target.closest("button")) return;
        e.preventDefault();
        beginPointerDrag(id, e.clientX, e.clientY);
      };
    }
    return handlers;
  }, [visibleIds, beginPointerDrag]);

  useEffect(() => {
    if (!isTauri) return;
    const id = requestAnimationFrame(() => {
      const scale = window.devicePixelRatio || 1;
      const regions = Object.entries(positions).map(([id, p]) => {
        const size = getWidgetPixelSize(id, metrics);
        return {
          id,
          x: Math.round(p.x * scale),
          y: Math.round(p.y * scale),
          w: size.w * scale,
          h: size.h * scale,
        };
      });
      invoke("set_widget_regions", { regions }).catch(() => {});
    });
    return () => cancelAnimationFrame(id);
  }, [positions, metrics, dpr]);

  useNativeDrag({ beginExternal, moveExternal, endExternal });

  return (
    <div
      ref={containerRef}
      className="relative w-screen h-screen overflow-hidden text-theme-primary select-none"
    >
      {wallpaper !== "system" && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-0"
          style={bgStyle}
        />
      )}
      {draggingId && (
        <div
          style={{
            position: "absolute",
            left: `${dropTarget.x}px`,
            top: `${dropTarget.y}px`,
            width: `${getWidgetPixelSize(draggingId, metrics).w}px`,
            height: `${getWidgetPixelSize(draggingId, metrics).h}px`,
            borderRadius: WIDGET_RADIUS[draggingId] ?? "var(--radius-widget)",
          }}
          className="border-2 border-dashed border-nothing-widget-red/60 z-0 flex items-center justify-center pointer-events-none"
        />
      )}

      {visibleIds.map((id) => {
        const isDragging = draggingId === id;
        const base = positions[id] ?? layout.placed[id];
        if (!base) return null;

        return (
          <DraggableWidget
            key={id}
            id={id}
            x={base.x}
            y={base.y}
            isDragging={isDragging}
            radius={WIDGET_RADIUS[id]}
            noPadding={NO_PADDING_WIDGETS.has(id)}
            transparentSurface={TRANSPARENT_SURFACE_WIDGETS.has(id)}
            unitsW={WIDGET_UNIT_SIZES[id]?.w ?? 9}
            unitsH={WIDGET_UNIT_SIZES[id]?.h ?? 9}
            onPointerDown={onPointerDownHandlers[id]}
          >
            {widgetContent[id]}
          </DraggableWidget>
        );
      })}
    </div>
  );
}
