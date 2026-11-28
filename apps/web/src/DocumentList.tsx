import { documentType, ReviewState, VersionStatus, type DocumentSummary } from '@lomi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { api, queryKeys } from './api';
import { Status } from './Status';
import { attentionHeadline, byAttention, confirmNewVersion, fieldLabel, isInProgress } from './view-model';

export const POLL_MS = 2000;

export function DocumentList() {
  const query = useQuery({
    queryKey: queryKeys.documents,
    queryFn: api.list,
    // Poll only while the server is still working on something.
    refetchInterval: ({ state }) =>
      state.data?.some((each) => isInProgress(each.version.status)) ? POLL_MS : false,
  });
  const documents = query.data ?? [];

  return (
    <>
      <header>
        <h1>Document review</h1>
        {query.data && <p className="headline">{attentionHeadline(documents)}</p>}
      </header>

      <UploadDocument />

      {query.isPending && <p role="status">Loading documents…</p>}
      {query.error && (
        <p role="alert" className="error">
          Could not load documents: {query.error.message}{' '}
          <button onClick={() => query.refetch()}>Try again</button>
        </p>
      )}
      {query.data && documents.length === 0 && <p>No documents yet. Upload a PDF above.</p>}

      {documents.length > 0 && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Document</th>
                <th scope="col">Type</th>
                <th scope="col">Version</th>
                <th scope="col">Status</th>
                <th scope="col">Review</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {byAttention(documents).map((each) => (
                <DocumentRow key={each.id} document={each} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function DocumentRow({ document }: { document: DocumentSummary }) {
  const { id, type, title, version, reviewableVersion, progress } = document;
  return (
    <tr className={progress.pending > 0 ? 'needs-review' : undefined}>
      <td className="title">
        <a href={`#/documents/${id}`}>{title}</a>
        {version.status === VersionStatus.Failed && <div className="error">{version.error}</div>}
      </td>
      <td>{fieldLabel(type)}</td>
      <td>v{version.number}</td>
      <td>
        <Status version={version} />
      </td>
      <td>
        {reviewableVersion !== null ? (
          <>
            {progress.pending > 0 ? (
              <span className={`badge ${ReviewState.Pending}`}>{progress.pending} to review</span>
            ) : (
              <span className={`badge ${ReviewState.Approved}`}>Reviewed</span>
            )}
            {reviewableVersion !== version.number && <span className="muted"> on version {reviewableVersion}</span>}
            <div className="counts">
              {progress.pending} pending, {progress.approved} approved, {progress.corrected} corrected,{' '}
              {progress.carriedOver} carried over
            </div>
          </>
        ) : (
          <span className="muted">No values yet</span>
        )}
      </td>
      <td>
        <NewVersion document={document} />
      </td>
    </tr>
  );
}

function NewVersion({ document }: { document: DocumentSummary }) {
  const queryClient = useQueryClient();
  const upload = useMutation({
    mutationFn: (file: File) => api.uploadVersion(document.id, file),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents }),
  });
  return (
    <>
      <label className="button">
        {upload.isPending ? 'Uploading…' : 'Upload new version'}
        <input
          type="file"
          accept="application/pdf"
          className="visually-hidden"
          aria-label={`Upload a new version of ${document.title}`}
          disabled={upload.isPending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            // A new version supersedes whatever is running, so a misclick has a cost.
            if (file && window.confirm(confirmNewVersion(file.name, document))) upload.mutate(file);
          }}
        />
      </label>
      {upload.error && (
        <div role="alert" className="error">
          {upload.error.message}
        </div>
      )}
    </>
  );
}

function UploadDocument() {
  const queryClient = useQueryClient();
  const upload = useMutation({
    mutationFn: (form: HTMLFormElement) => {
      const data = new FormData(form);
      return api.upload(String(data.get('type')), data.get('file') as File);
    },
    onSuccess: (_, form) => form.reset(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents }),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    upload.mutate(event.currentTarget);
  };

  return (
    <form className="upload" onSubmit={submit} aria-labelledby="upload-heading">
      <h2 id="upload-heading">Upload a new document</h2>
      <div className="upload-fields">
        <label>
          Document type
          {/* No preselected type: it must not look like a list filter, or guess what the file is. */}
          <select name="type" required defaultValue="">
            <option value="" disabled>
              Choose a type
            </option>
            {documentType.options.map((type) => (
              <option key={type} value={type}>
                {fieldLabel(type)}
              </option>
            ))}
          </select>
        </label>
        <label>
          PDF file
          <input type="file" name="file" accept="application/pdf" required />
        </label>
        <button className="primary" disabled={upload.isPending}>
          {upload.isPending ? 'Uploading…' : 'Upload document'}
        </button>
      </div>
      {upload.error && (
        <p role="alert" className="error">
          {upload.error.message}
        </p>
      )}
    </form>
  );
}
