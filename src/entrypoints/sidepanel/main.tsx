import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DOCK_CLOSE, isDockShortcut } from '../../dock/dock';
import { App } from '../../ui/App';
import '../../ui/styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// When docked inside a LeetCode page, let the shortcut close the dock even while the panel has focus.
if (window.top !== window) {
  window.addEventListener('keydown', (e) => {
    if (isDockShortcut(e)) window.parent.postMessage({ type: DOCK_CLOSE }, 'https://leetcode.com');
  });
}
