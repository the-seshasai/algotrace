// Explain settings, kept in chrome.storage.local (never synced; stays on this machine).
export interface ExplainSettings {
  enabled: boolean;
  apiKey: string;
  model: string;
  effort: 'low' | 'medium' | 'high';
}

export const DEFAULT_SETTINGS: ExplainSettings = {
  enabled: false,
  apiKey: '',
  model: 'claude-opus-5-5',
  effort: 'medium',
};

const KEY = 'lcvd.explain';

export async function loadSettings(): Promise<ExplainSettings> {
  const got = (await chrome.storage.local.get(KEY)) as Record<string, Partial<ExplainSettings> | undefined>;
  return { ...DEFAULT_SETTINGS, ...(got[KEY] ?? {}) };
}

export async function saveSettings(s: ExplainSettings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: s });
}

export function onSettingsChange(fn: (s: ExplainSettings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[KEY]) fn({ ...DEFAULT_SETTINGS, ...(changes[KEY].newValue as Partial<ExplainSettings>) });
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
