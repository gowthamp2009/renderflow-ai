// Application shell: "/" is the landing page, "/studio" and "/studio/<id>" open the Studio.
import { Suspense, lazy, useEffect } from 'react';
import { useRoute } from './lib/router';
import Landing from './landing/Landing';
import { Spinner } from './components/ui';

const Studio = lazy(() => import('./studio/StudioPage'));

function NotFound() {
  return (
    <div className="not-found">
      <div className="not-found-card">
        <div className="eyebrow">404</div>
        <h1>That page isn’t part of the studio.</h1>
        <p>The address <code>{window.location.pathname}</code> does not exist. Head back to the landing page or jump straight into the Studio.</p>
        <div className="hero-cta">
          <a className="btn btn-primary" href="/" onClick={(e) => { e.preventDefault(); window.history.pushState({}, '', '/'); window.dispatchEvent(new PopStateEvent('popstate')); }}>Landing page</a>
          <a className="btn btn-ghost" href="/studio" onClick={(e) => { e.preventDefault(); window.history.pushState({}, '', '/studio'); window.dispatchEvent(new PopStateEvent('popstate')); }}>Open Studio</a>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const { path } = useRoute();
  const isStudio = path === '/studio' || path.startsWith('/studio/');

  useEffect(() => {
    document.title = isStudio ? 'Studio · RenderFlow AI' : path === '/' ? 'RenderFlow AI — Write. Generate. Animate. Render.' : 'Not found · RenderFlow AI';
  }, [isStudio, path]);

  if (isStudio) {
    return (
      <Suspense fallback={<div className="studio-loading"><Spinner size={26} /><strong>Loading Studio…</strong></div>}>
        <Studio />
      </Suspense>
    );
  }
  if (path === '/' || path === '/index.html') return <Landing />;
  return <NotFound />;
}
