import type { Health } from '@lomi/shared';
import { useQuery } from '@tanstack/react-query';

export function App() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: async (): Promise<Health> => {
      const response = await fetch('/api/health');
      if (!response.ok) throw new Error(`API returned ${response.status}`);
      return response.json();
    },
  });

  return (
    <main>
      <h1>Document review</h1>
      <p role="status">
        {health.isPending && 'Checking the API…'}
        {health.isError && `Not ready: ${health.error.message}`}
        {health.isSuccess && 'API, Postgres and Redis are up.'}
      </p>
    </main>
  );
}
