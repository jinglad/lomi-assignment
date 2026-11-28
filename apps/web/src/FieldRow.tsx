import {
  MAX_REVIEW_TEXT,
  ReviewAction,
  ReviewRequestAction,
  ReviewState,
  type ReviewRequest,
  type ValueSummary,
  type ValueView,
} from '@lomi/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, queryKeys } from './api';
import { describeReview, fieldLabel } from './view-model';

const BADGES: Record<ReviewState, string> = {
  [ReviewState.Pending]: 'To review',
  [ReviewState.Approved]: 'Approved',
  [ReviewState.Corrected]: 'Corrected',
  [ReviewState.CarriedOver]: 'Carried over',
};

/** The value (or why there is none) and the passage it came from. */
function Reading({ reading }: { reading: ValueSummary }) {
  const corrected = reading.review?.action === ReviewAction.Corrected;
  return (
    <div className="reading">
      {reading.effectiveValue === null ? (
        <p className="value gap">Not found</p>
      ) : (
        <p className="value">{reading.effectiveValue}</p>
      )}
      {corrected && <p className="muted">Extracted as {reading.value ?? 'nothing'}</p>}
      {reading.evidence ? (
        <blockquote>{reading.evidence}</blockquote>
      ) : (
        <p className="gap-reason">{reading.gapReason}</p>
      )}
    </div>
  );
}

export function FieldRow({ field, version, canReview }: { field: ValueView; version: number; canReview: boolean }) {
  const queryClient = useQueryClient();
  const [correcting, setCorrecting] = useState(false);
  const review = useMutation({
    mutationFn: (request: ReviewRequest) => api.review(field.id, request),
    onSuccess: () => setCorrecting(false),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents }),
  });
  const { reviewState, previous } = field;
  const name = fieldLabel(field.field);
  // A carried value is the one already reviewed; anything else is worth comparing with what it was.
  const compare = previous && reviewState !== ReviewState.CarriedOver;

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    review.mutate({
      action: ReviewRequestAction.Correct,
      value: String(data.get('value')),
      note: String(data.get('note')).trim() || undefined,
    });
  };

  return (
    <li className={`field ${reviewState}`} data-field={field.field}>
      <div className="field-head">
        <h3>{name}</h3>
        <span className={`badge ${reviewState}`}>{BADGES[reviewState]}</span>
      </div>

      {compare ? (
        <div className="compare">
          <section className="before">
            <h4>Version {previous.version}</h4>
            <Reading reading={previous} />
            <p className="verdict">{describeReview(previous)}</p>
          </section>
          <section>
            <h4>Version {version}</h4>
            <Reading reading={field} />
          </section>
        </div>
      ) : (
        <Reading reading={field} />
      )}

      {field.review && (
        <p className="verdict">
          {reviewState === ReviewState.CarriedOver && previous
            ? `${describeReview(field)} from version ${previous.version}`
            : describeReview(field)}
          {field.review.note && <span className="muted"> Note: {field.review.note}</span>}
        </p>
      )}

      {canReview && !correcting && (
        <div className="actions">
          {reviewState === ReviewState.Pending && (
            <button
              className="primary"
              aria-label={`${field.value === null ? 'Confirm missing' : 'Approve'}: ${name}`}
              disabled={review.isPending}
              onClick={() => review.mutate({ action: ReviewRequestAction.Approve })}
            >
              {field.value === null ? 'Confirm missing' : 'Approve'}
            </button>
          )}
          <button aria-label={`Correct: ${name}`} onClick={() => setCorrecting(true)}>
            Correct
          </button>
        </div>
      )}

      {canReview && correcting && (
        <form className="correction" onSubmit={save}>
          <label>
            Correct value
            <input name="value" defaultValue={field.effectiveValue ?? ''} required autoFocus />
          </label>
          <label>
            Note (optional)
            <input name="note" maxLength={MAX_REVIEW_TEXT} />
          </label>
          <div className="actions">
            <button className="primary" disabled={review.isPending}>
              Save correction
            </button>
            <button type="button" onClick={() => setCorrecting(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {review.error && (
        <p role="alert" className="error">
          {review.error.message}
        </p>
      )}
    </li>
  );
}
