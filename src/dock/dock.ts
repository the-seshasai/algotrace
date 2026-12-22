// Optional in-page panel: Alt+Shift+D docks the same side-panel page as an overlay on
// the right of the LeetCode page. Useful when the browser side panel isn't available
// (e.g. automated demos) and for screenshots that include both the page and the panel.
const ID = 'lcvd-dock';
const WIDTH = 440;

export function toggleDock(panelUrl: string): void {
  const existing = document.getElementById(ID);
  if (existing) {
    existing.remove();
    return;
  }
  const wrap = document.createElement('div');
  wrap.id = ID;
  Object.assign(wrap.style, {
    position: 'fixed', top: '0', right: '0', width: `${WIDTH}px`, height: '100vh',
    zIndex: '2147483647', boxShadow: '-4px 0 16px rgba(0,0,0,.35)', background: '#fff',
  } satisfies Partial<CSSStyleDeclaration>);
  const close = document.createElement('button');
  close.textContent = '×';
  close.title = 'Close (Alt+Shift+D)';
  Object.assign(close.style, {
    position: 'absolute', top: '4px', right: '6px', zIndex: '1', border: 'none',
    background: 'transparent', fontSize: '18px', cursor: 'pointer', color: '#888',
  } satisfies Partial<CSSStyleDeclaration>);
  close.addEventListener('click', () => wrap.remove());
  const frame = document.createElement('iframe');
  frame.src = panelUrl;
  frame.title = 'LeetCode Visual Debugger';
  frame.allow = 'clipboard-write'; // "Copy for LeetCode" in the docked panel
  Object.assign(frame.style, { width: '100%', height: '100%', border: 'none' } satisfies Partial<CSSStyleDeclaration>);
  wrap.append(frame, close);
  document.documentElement.append(wrap);
  // The panel forwards Alt+Shift+D when it has focus (see DOCK_CLOSE below).
  const onMessage = (ev: MessageEvent) => {
    if (ev.source !== frame.contentWindow || (ev.data as { type?: unknown } | null)?.type !== DOCK_CLOSE) return;
    window.removeEventListener('message', onMessage);
    wrap.remove();
  };
  window.addEventListener('message', onMessage);
}

export const DOCK_CLOSE = 'lcvd-dock-close';

export function isDockShortcut(e: KeyboardEvent): boolean {
  return e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyD';
}
