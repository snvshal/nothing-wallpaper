interface DynamicIslandSettingsProps {
  enabled: boolean;
  liveAudio: boolean;
  onToggle: (enabled: boolean) => void;
  onToggleLiveAudio: (enabled: boolean) => void;
}

export default function DynamicIslandSettings({
  enabled,
  liveAudio,
  onToggle,
  onToggleLiveAudio,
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
        )}
      </div>
    </div>
  );
}
