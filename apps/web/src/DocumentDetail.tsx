import { ReviewState, VersionStatus, type DocumentView } from '@lomi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, queryKeys } from './api';
import { POLL_MS } from './DocumentList';
import { FieldRow } from './FieldRow';
import { Status } from './Status';
import { fieldLabel, isInProgress, pendingFirst } from './view-model';

export function DocumentDetail({ id, version }: { id: string; version?: number }) {
  const query = useQuery({
    queryKey: queryKeys.document(id, version),
    queryFn: () => api.get(id, version),
    refetchInterval: ({ state }) =>
      state.data?.versions.some((each) => isInProgress(each.status)) ? POLL_MS : false,
  });

  return (
    <>
      <nav>
        <a href="#/">All documents</a>
      </nav>
      {query.isPending && <p role="status">Loading…</p>}
      {query.error && (
        <p role="alert" className="error">
          Could not load this document: {query.error.message}{' '}
          <button onClick={() => query.refetch()}>Try again</button>
        </p>
      )}
      {query.data && <Document document={query.data} />}
    </>
  );
}

function Document({ document }: { document: DocumentView }) {
  const { id, title, type, version, versions, latestVersion, reviewableVersion, values } = document;
  const current = version.number === latestVersion;
  // The API decides which version takes reviews; the page only follows it.
  const canReview = version.number === reviewableVersion;
  const pending = values.filter((value) => value.reviewState === ReviewState.Pending).length;
  const carried = values.filter((value) => value.reviewState === ReviewState.CarriedOver).length;

  return (
    <>
      <header>
        <h1>{title}</h1>
        <p className="meta">
          <span>{fieldLabel(type)}</span>
          <label>
            Version
            <select
              value={version.number}
              onChange={(event) => {
                const chosen = Number(event.target.value);
                window.location.hash =
                  chosen === latestVersion ? `#/documents/${id}` : `#/documents/${id}/versions/${chosen}`;
              }}
            >
              {versions.map((each) => (
                <option key={each.number} value={each.number}>
                  {each.number}
                  {each.number === latestVersion ? ' (current)' : ''}
                  {each.status === VersionStatus.Extracted ? '' : `, ${each.status}`}
                </option>
              ))}
            </select>
          </label>
          <Status version={version} />
        </p>
      </header>

      {!current && (
        <p className="notice">
          You are viewing version {version.number},{' '}
          {canReview ? 'which is still the one to review' : 'read-only'}.{' '}
          <a href={`#/documents/${id}`}>Go to version {latestVersion}</a>
        </p>
      )}
      {current && !canReview && reviewableVersion !== null && (
        <p className="notice">
          <a href={`#/documents/${id}/versions/${reviewableVersion}`}>Version {reviewableVersion} can still be reviewed</a>
        </p>
      )}

      {version.status === VersionStatus.Failed && <Failed id={id} error={version.error} canRetry={current} />}
      {isInProgress(version.status) && (
        <p className="notice" role="status">
          Version {version.number} is being extracted. Its values will appear here.
        </p>
      )}
      {version.status === VersionStatus.Superseded && (
        <p className="notice">A newer version arrived before this one finished, so it has no values.</p>
      )}

      {version.status === VersionStatus.Extracted && (
        <>
          <h2>
            <span className={pending > 0 && canReview ? 'to-review' : undefined}>
              {pending > 0 ? `${pending} to review` : 'Nothing left to review'}
            </span>
            {carried > 0 && <span className="muted"> {carried} carried over</span>}
          </h2>
          <ul className="fields">
            {pendingFirst(values).map((value) => (
              <FieldRow key={value.id} field={value} version={version.number} canReview={canReview} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Failed({ id, error, canRetry }: { id: string; error: string | null; canRetry: boolean }) {
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: () => api.retry(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents }),
  });
  return (
    <div className="notice failed" role="alert">
      <p>
        <strong>Extraction failed.</strong> {error}
      </p>
      {canRetry && (
        <button className="primary" disabled={retry.isPending} onClick={() => retry.mutate()}>
          Retry extraction
        </button>
      )}
      {retry.error && <p className="error">{retry.error.message}</p>}
    </div>
  );
}
