import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/tauri";
import { MATRIX_DOT_RADIUS, matrixGrid } from "../lib/constants";

interface MemoryInfo {
  total_bytes: number;
  used_bytes: number;
  available_bytes: number;
  used_percent: number;
}

const COLS = 16;
const ROWS = 12;
const GRID = matrixGrid(COLS, ROWS);

export default function RamWidget() {
  const [memory, setMemory] = useState<MemoryInfo | null>(null);
  const historyRef = useRef<number[]>(Array.from({ length: COLS }, () => 0));

  useEffect(() => {
    // Browser preview: no backend, show the placeholder graph untouched.
    if (!isTauri) return;
    const fetchMemory = async () => {
      try {
        const info = await invoke<MemoryInfo>("get_memory_usage");
        setMemory(info);

        historyRef.current = [...historyRef.current.slice(1), info.used_percent];
      } catch {
        // invoke can fail transiently, keep last values
      }
    };

    fetchMemory();
    const interval = setInterval(fetchMemory, 2000);
    return () => clearInterval(interval);
  }, []);

  const usedPercent = memory?.used_percent ?? 0;
  const history = historyRef.current;

  return (
    <>
      <div className="flex justify-between items-start">
        <div className="font-dot text-theme-primary tracking-widest leading-none text-widget-title">
          RAM
        </div>
        <div className="font-dot text-theme-primary tracking-widest leading-none text-widget-title text-right">
          {usedPercent.toFixed(1)}%
        </div>
      </div>

      <div className="w-full flex-1 min-h-0" style={{ marginTop: "calc(var(--unit) * 0.85)" }}>
        <svg
          className="w-full h-full block"
          viewBox={`0 0 ${GRID.width} ${GRID.height}`}
          preserveAspectRatio="xMidYMax meet"
        >
          {Array.from({ length: COLS }).map((_, col) => {
            const val = history[col] || 0;
            const activeRows = Math.max(1, Math.round((val / 100) * ROWS));
            return Array.from({ length: ROWS }).map((_, rowFromTop) => {
              const rowFromBottom = ROWS - 1 - rowFromTop;
              const isActive = rowFromBottom < activeRows;
              const cx = GRID.origin + col * GRID.spacing;
              const cy = GRID.origin + rowFromTop * GRID.spacing;
              return (
                <circle
                  key={`${col}-${rowFromTop}`}
                  cx={cx}
                  cy={cy}
                  r={MATRIX_DOT_RADIUS}
                  className={isActive ? "fill-theme-primary" : "fill-theme-inactive"}
                />
              );
            });
          })}
        </svg>
      </div>
    </>
  );
}
