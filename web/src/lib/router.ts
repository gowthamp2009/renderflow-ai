// Minimal history-based router (no dependency): "/" landing, "/studio" and "/studio/<projectId>" studio.
import { useEffect, useState } from 'react';

export function navigate(to: string, { replace = false }: { replace?: boolean } = {}) {
  const cur = window.location.pathname + window.location.search;
  if (to === cur) return;
  if (replace) window.history.replaceState({}, '', to);
  else window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
  try { window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior }); } catch { window.scrollTo(0, 0); }
}

export function useRoute(): { path: string; search: string } {
  const [loc, setLoc] = useState(() => ({ path: window.location.pathname, search: window.location.search }));
  useEffect(() => {
    const on = () => setLoc({ path: window.location.pathname, search: window.location.search });
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return loc;
}
