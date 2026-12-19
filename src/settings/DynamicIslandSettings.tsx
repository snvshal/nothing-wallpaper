import type { IslandSurface } from "./settings-store";

interface DynamicIslandSettingsProps {
  enabled: boolean;
  liveAudio: boolean;
  liveTimer: boolean;
  surface: IslandSurface;
  onToggle: (enabled: boolean) => void;
  onToggleLiveAudio: (enabled: boolean) => void;
  onToggleLiveTimer: (enabled: boolean) => void;
  onSelectSurface: (surface: IslandSurface) => void;
}

const ISLAND_SURFACE_OPTIONS: { id: IslandSurface; label: string }[] = [
  { id: "match", label: "Match Widgets" },
  { id: "solid", label: "Solid" },
];

export default function DynamicIslandSettings({
  enabled,
  liveAudio,
  liveTimer,
  surface,
  onToggle,
  onToggleLiveAudio,
  onToggleLiveTimer,
  onSelectSurface,
}: DynamicIslandSettingsProps) {
  return (
    <div className="settings-section">
      <div className="settings-section-title">Dynamic Island</div>
      <div className="widget-list">
        <div className="widget-row">
          <span className="widget-label" id="dynamic-island-toggle-label">
            Floating Island
          </span>
          <label className="toggle">
            <input
              id="dynamic-island-toggle"
              name="dynamic-island-toggle"
              type="checkbox"
              checked={enabled}
              onChange={() => onToggle(!enabled)}
              aria-labelledby="dynamic-island-toggle-label"
            />
            <span className="toggle-track" />
            <span className="toggle-thumb" />
          </label>
        </div>

        {enabled && (
          <>
            <div className="widget-row">
              <span className="widget-label" id="dynamic-island-live-audio-label">
                Live Audio Capsule
              </span>
              <label className="toggle">
                <input
                  id="dynamic-island-live-audio-toggle"
                  name="dynamic-island-live-audio-toggle"
                  type="checkbox"
                  checked={liveAudio}
                  onChange={() => onToggleLiveAudio(!liveAudio)}
                  aria-labelledby="dynamic-island-live-audio-label"
                />
                <span className="toggle-track" />
                <span className="toggle-thumb" />
              </label>
            </div>

            <div className="widget-row">
              <span className="widget-label" id="dynamic-island-live-timer-label">
                Live Timer Capsule
              </span>
              <label className="toggle">
                <input
                  id="dynamic-island-live-timer-toggle"
                  name="dynamic-island-live-timer-toggle"
                  type="checkbox"
                  checked={liveTimer}
                  onChange={() => onToggleLiveTimer(!liveTimer)}
                  aria-labelledby="dynamic-island-live-timer-label"
                />
                <span className="toggle-track" />
                <span className="toggle-thumb" />
              </label>
            </div>
          </>
        )}
      </div>
      {enabled && (
        <>
          <div className="island-surface-control">
            <span className="widget-label" id="dynamic-island-surface-label">
              Island Surface
            </span>
            <div className="theme-grid" role="group" aria-labelledby="dynamic-island-surface-label">
              {ISLAND_SURFACE_OPTIONS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  className={`theme-mode-btn ${surface === id ? "active" : ""}`}
                  aria-pressed={surface === id}
                  onClick={() => onSelectSurface(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="settings-hint">Hover the island and press Shift+Tab to cycle tabs.</div>
        </>
      )}
    </div>
  );
}
