import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type ExplainSettings } from '../../llm/settings';
import '../../ui/styles.css';

function Options() {
  const [s, setS] = useState<ExplainSettings | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    void loadSettings().then(setS);
  }, []);
  if (!s) return null;
  const update = (patch: Partial<ExplainSettings>) => {
    setS({ ...s, ...patch });
    setSaved(false);
  };
  return (
    <div className="app options">
      <h1>LeetCode Visual Debugger — Explain</h1>
      <p className="muted">
        "Explain" asks Claude which assumption in your code a failing input breaks. It is off until you turn it on
        here. When you click Explain, your code, the failing input and a short part of the trace are sent to the
        Claude API (api.anthropic.com) with your key. Nothing is sent automatically.
      </p>
      <label className="row">
        <input type="checkbox" checked={s.enabled} onChange={(e) => update({ enabled: e.target.checked })} /> Enable the Explain button
      </label>
      <label>
        Claude API key
        <input
          type="password"
          value={s.apiKey}
          onChange={(e) => update({ apiKey: e.target.value.trim() })}
          placeholder="sk-ant-…"
          autoComplete="off"
          className="wide"
        />
      </label>
      <div className="muted small">
        Get a key in the Claude Console (console.anthropic.com → API keys). It is stored in this browser's local extension
        storage only: not synced, not encrypted.
      </div>
      <label>
        Model
        <input value={s.model} onChange={(e) => update({ model: e.target.value.trim() || DEFAULT_SETTINGS.model })} className="wide" />
      </label>
      <label>
        Effort
        <select value={s.effort} onChange={(e) => update({ effort: e.target.value as ExplainSettings['effort'] })}>
          <option value="low">low (fastest, cheapest)</option>
          <option value="medium">medium (default)</option>
          <option value="high">high (most thorough)</option>
        </select>
      </label>
      <div className="row">
        <button
          className="primary"
          onClick={() =>
            void saveSettings(s).then(() => {
              setSaved(true);
            })
          }
        >
          Save
        </button>
        {saved && <span className="ok">Saved.</span>}
        <button onClick={() => update({ apiKey: '' })}>Remove key</button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Options />
  </StrictMode>,
);
