import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, api } from '../api/client';
import { COMPARED_FIELDS, type ComparedField, type StoredRecord } from '../api/types';
import { FIELD_LABELS } from '../lib/format';
import { DiffText } from './DiffText';

interface Props {
  record: StoredRecord;
  onClose: () => void;
  onSaved: (record: StoredRecord) => void;
  save?: typeof api.updateRecord;
}

type Draft = Record<ComparedField, string>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateDraft(d: Draft): Partial<Record<ComparedField, string>> {
  const errors: Partial<Record<ComparedField, string>> = {};
  if (!/^\d+$/.test(d.postId.trim()) || Number(d.postId) < 1) errors.postId = 'Must be a positive whole number';
  if (!d.name.trim()) errors.name = 'Required';
  if (!d.email.trim()) errors.email = 'Required';
  else if (!EMAIL_RE.test(d.email.trim())) errors.email = 'Not a valid email address';
  if (!d.body.trim()) errors.body = 'Required';
  return errors;
}

const toDraft = (r: StoredRecord): Draft => ({ postId: String(r.postId), name: r.name, email: r.email, body: r.body });

/**
 * Editing uses optimistic concurrency: we send the version we started from. If another
 * tab saved first, the server answers 409 and we show what they changed, letting the
 * user choose whose version wins instead of silently overwriting.
 */
export function EditDialog({ record, onClose, onSaved, save = api.updateRecord }: Props) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(record));
  const [baseVersion, setBaseVersion] = useState(record.version);
  const [errors, setErrors] = useState<Partial<Record<ComparedField, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [theirs, setTheirs] = useState<StoredRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstField.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function submit(version: number) {
    const v = validateDraft(draft);
    setErrors(v);
    if (Object.keys(v).length > 0) return;
    setSaving(true);
    setServerError(null);
    try {
      const res = await save(record.id, {
        version,
        postId: Number(draft.postId),
        name: draft.name,
        email: draft.email,
        body: draft.body,
      });
      onSaved(res.record);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
        setTheirs((err.details as { current: StoredRecord }).current);
      } else if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
        setServerError((err.details as { errors: string[] }).errors.join('; '));
      } else {
        setServerError(err instanceof Error ? err.message : 'Save failed.');
      }
    } finally {
      setSaving(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(baseVersion);
  }

  const theirChanges = theirs ? COMPARED_FIELDS.filter((f) => String(theirs[f]) !== draft[f]) : [];

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="edit-title">
        <div className="card-head">
          <h2 id="edit-title">Edit record #{record.id}</h2>
          <span className="muted small">version {baseVersion}</span>
        </div>

        {theirs ? (
          <div className="stale" role="alert">
            <p>
              <strong>{theirs.updatedBy ?? 'Someone'}</strong> saved a newer version (v{theirs.version}) while you were editing.
            </p>
            {theirChanges.length === 0 ? (
              <p className="muted">Their version is identical to yours.</p>
            ) : (
              <div className="diff-grid">
                <div className="diff-col-head">Theirs (v{theirs.version})</div>
                <div className="diff-col-head">Yours</div>
                {theirChanges.map((f) => (
                  <div className="diff-row" key={f}>
                    <div className="diff-field">{FIELD_LABELS[f]}</div>
                    <div className="diff-cell old">
                      <DiffText oldText={theirs[f]} newText={draft[f]} side="old" />
                    </div>
                    <div className="diff-cell new">
                      <DiffText oldText={theirs[f]} newText={draft[f]} side="new" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => onSaved(theirs)}>
                Discard mine, keep theirs
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() => {
                  setBaseVersion(theirs.version);
                  setTheirs(null);
                  void submit(theirs.version);
                }}
              >
                Save mine over theirs
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            {(['postId', 'name', 'email'] as const).map((f, i) => (
              <label className="field" key={f}>
                <span>{FIELD_LABELS[f]}</span>
                <input
                  ref={i === 0 ? firstField : undefined}
                  value={draft[f]}
                  inputMode={f === 'postId' ? 'numeric' : undefined}
                  onChange={(e) => setDraft({ ...draft, [f]: e.target.value })}
                  aria-invalid={Boolean(errors[f])}
                />
                {errors[f] && <em className="field-error">{errors[f]}</em>}
              </label>
            ))}
            <label className="field">
              <span>{FIELD_LABELS.body}</span>
              <textarea rows={5} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} aria-invalid={Boolean(errors.body)} />
              {errors.body && <em className="field-error">{errors.body}</em>}
            </label>
            {serverError && (
              <p className="alert alert-error" role="alert">
                {serverError}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
