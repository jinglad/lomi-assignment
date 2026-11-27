import { useSyncExternalStore } from 'react';
import { DocumentDetail } from './DocumentDetail';
import { DocumentList } from './DocumentList';

const onHashChange = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

// Two pages, so the URL hash is the router: #/documents/:id and #/documents/:id/versions/:n
export function App() {
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash);
  const [, id, version] = hash.match(/^#\/documents\/([^/]+)(?:\/versions\/(\d+))?$/) ?? [];

  return (
    <main>
      {id ? (
        <DocumentDetail key={id} id={id} version={version ? Number(version) : undefined} />
      ) : (
        <DocumentList />
      )}
    </main>
  );
}
