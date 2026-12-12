const MODES = [
  { id: "read", label: "Read", available: true },
  { id: "listen", label: "Listen", available: true },
  { id: "watch", label: "Watch", available: true },
];

export default function ModeTabs({ mode, onChange }) {
  return (
    <div className="mode-tabs" role="tablist" aria-label="Reading mode">
      {MODES.map((m) => (
        <button
          key={m.id}
          role="tab"
          aria-selected={mode === m.id}
          className={mode === m.id ? "mode-tab selected" : "mode-tab"}
          disabled={!m.available}
          title={m.note}
          onClick={() => onChange(m.id)}
        >
          {m.label}
          {!m.available && <span className="soon">soon</span>}
        </button>
      ))}
    </div>
  );
}
