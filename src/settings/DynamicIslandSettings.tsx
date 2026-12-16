interface DynamicIslandSettingsProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}

export default function DynamicIslandSettings({ enabled, onToggle }: DynamicIslandSettingsProps) {
  return (
    <div className="settings-section">
      <div className="settings-section-title">Dynamic Island</div>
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
    </div>
  );
}
