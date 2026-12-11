import { useEffect, useState } from "react";
import { MATRIX_DOT_RADIUS } from "../lib/constants";
import { getYearProgress } from "../lib/year";

// One dot per day on a single uniform lattice. 34 x 11 = 374 cells is the
// smallest square-cell grid that fills the card width and still covers every
// day of the longest year (366), leaving only the final few cells unused.
const COLS = 34;
const ROWS = 11;
const CELL = 10;
const VIEWBOX_WIDTH = COLS * CELL;
const VIEWBOX_HEIGHT = ROWS * CELL;
const ORIGIN = CELL / 2;

function dotClass(index: number, todayIndex: number): string {
  if (index === todayIndex) return "fill-nothing-widget-red";
  if (index < todayIndex) return "fill-theme-primary";
  return "fill-theme-inactive";
}

export default function YearWidget() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const { year, totalDays, dayOfYear, daysRemaining, percent } = getYearProgress(now);
  const todayIndex = dayOfYear - 1;

  return (
    <div
      className="w-full h-full flex flex-col justify-start select-none overflow-hidden"
      style={{ gap: "calc(var(--unit) * 0.4)" }}
    >
      <div className="flex justify-between items-start w-full">
        <div className="font-dot text-theme-primary tracking-widest leading-none text-widget-title">
          {year}
        </div>
        <div className="font-dot text-theme-primary tracking-widest leading-none text-widget-title">
          {percent.toFixed(1)}%
        </div>
      </div>

      <div className="w-full flex-1 min-h-0">
        <svg
          className="w-full h-full block"
          viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={`Year ${year} progress: ${percent.toFixed(1)} percent complete, ${daysRemaining} days remaining`}
        >
          {Array.from({ length: ROWS }).map((_, row) =>
            Array.from({ length: COLS }).map((_, col) => {
              // Left to right, top to bottom: Jan 1 is the top-left dot.
              const index = row * COLS + col;
              // One dot per day of the year, nothing more: the trailing cells
              // stay empty so the dot count always equals totalDays.
              if (index >= totalDays) return null;
              return (
                <circle
                  key={`${row}-${col}`}
                  cx={ORIGIN + col * CELL}
                  cy={ORIGIN + row * CELL}
                  r={MATRIX_DOT_RADIUS}
                  className={dotClass(index, todayIndex)}
                />
              );
            }),
          )}
        </svg>
      </div>
    </div>
  );
}
