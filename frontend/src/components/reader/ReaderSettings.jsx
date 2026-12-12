import { LIMITS } from "../../lib/preferences.js";

function Segmented({ label, value, options, onChange }) {
  return (
    <div className="setting">
      <span className="setting-label">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button
            key={v}
            role="radio"
            aria-checked={value === v}
            className={value === v ? "selected" : ""}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function ReaderSettings({ prefs, onChange, onReset }) {
  const fs = LIMITS.fontSize;
  const lh = LIMITS.lineHeight;
  return (
    <div className="settings-panel" role="dialog" aria-label="Reading settings">
      <div className="setting">
        <label className="setting-label" htmlFor="pref-font-size">
          Text size <span className="muted">{prefs.fontSize}px</span>
        </label>
        <input
          id="pref-font-size"
          type="range"
          min={fs.min}
          max={fs.max}
          step={fs.step}
          value={prefs.fontSize}
          onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
        />
      </div>
      <div className="setting">
        <label className="setting-label" htmlFor="pref-line-height">
          Line spacing <span className="muted">{prefs.lineHeight.toFixed(1)}</span>
        </label>
        <input
          id="pref-line-height"
          type="range"
          min={lh.min}
          max={lh.max}
          step={lh.step}
          value={prefs.lineHeight}
          onChange={(e) => onChange({ lineHeight: Number(e.target.value) })}
        />
      </div>
      <Segmented
        label="Font"
        value={prefs.fontFamily}
        options={[["serif", "Serif"], ["sans", "Sans"]]}
        onChange={(v) => onChange({ fontFamily: v })}
      />
      <Segmented
        label="Theme"
        value={prefs.theme}
        options={[["light", "Light"], ["sepia", "Sepia"], ["dark", "Dark"]]}
        onChange={(v) => onChange({ theme: v })}
      />
      <label className="setting checkbox">
        <input
          type="checkbox"
          checked={prefs.preserveLineBreaks}
          onChange={(e) => onChange({ preserveLineBreaks: e.target.checked })}
        />
        Keep the PDF's original line breaks
      </label>
      <button className="link-btn" onClick={onReset}>Reset to defaults</button>
    </div>
  );
}
