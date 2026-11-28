import type { DocumentSummary, DocumentView, ReviewRequest, ValueView } from '@lomi/shared';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    // The API sends `message`; a proxy error page has no JSON at all.
    throw new Error([body?.message ?? `Request failed (${response.status})`].flat().join(', '));
  }
  return body as T;
}

const form = (fields: Record<string, string | File>) => {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  return { method: 'POST', body };
};

const DOCUMENTS = 'documents';

/** One place for the cache keys, so invalidating `documents` always covers the detail pages. */
export const queryKeys = {
  documents: [DOCUMENTS],
  document: (id: string, version?: number) => [DOCUMENTS, id, version ?? 'latest'],
};

export const api = {
  list: () => request<DocumentSummary[]>('/documents'),
  get: (id: string, version?: number) =>
    request<DocumentView>(`/documents/${id}${version ? `?version=${version}` : ''}`),
  upload: (type: string, file: File) => request('/documents', form({ type, file })),
  uploadVersion: (id: string, file: File) => request(`/documents/${id}/versions`, form({ file })),
  retry: (id: string) => request(`/documents/${id}/retry`, { method: 'POST' }),
  review: (valueId: string, review: ReviewRequest) =>
    request<ValueView>(`/values/${valueId}/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(review),
    }),
};
