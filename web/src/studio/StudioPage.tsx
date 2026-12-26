// Route entry for /studio and /studio/<projectId>?style=<styleId>.
import { useRoute } from '../lib/router';
import Studio from './Studio';

export default function StudioPage() {
  const { path, search } = useRoute();
  const m = /^\/studio\/([A-Za-z0-9_-]+)$/.exec(path);
  const initialProjectId = m ? m[1] : null;
  const initialStyle = new URLSearchParams(search).get('style');
  return <Studio initialProjectId={initialProjectId} initialStyle={initialStyle} />;
}
