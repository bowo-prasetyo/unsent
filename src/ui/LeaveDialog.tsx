import { useEffect, useRef, useState } from 'react';
import { onLeaveRequest, type LeaveRequest } from './router';
import { tm } from '../i18n/messages';
import { useLanguage } from '../i18n/i18n';

const copyFor = (reason: 'unsaved' | 'running') =>
  reason === 'running'
    ? {
        title: tm('leave.running.title', 'Stop processing and leave?'),
        body: tm('leave.running.body', 'Your files are still being processed. Leaving this page stops the run, and nothing is kept.'),
      }
    : {
        title: tm('leave.unsaved.title', 'Leave without your results?'),
        body: tm('leave.unsaved.body', 'The files you made haven’t been downloaded or saved yet. They will be lost if you leave this page.'),
      };

/**
 * Asks before leaving a page that holds unsaved work, for links and the
 * browser's Back and Forward buttons (see router.ts). A modal <dialog>:
 * focus starts on "Stay", Escape stays, and focus returns where it was.
 */
export function LeaveDialog() {
  const [request, setRequest] = useState<LeaveRequest | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const stay = useRef<HTMLButtonElement>(null);

  useEffect(() => onLeaveRequest(setRequest), []);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (request && !d.open) {
      d.showModal();
      stay.current?.focus();
    } else if (!request && d.open) {
      d.close();
    }
  }, [request]);

  useLanguage();
  const copy = copyFor(request?.reason ?? 'unsaved');
  return (
    <dialog
      ref={dialog}
      className="leave-dialog"
      aria-labelledby="leave-title"
      aria-describedby="leave-body"
      onCancel={(e) => {
        // Escape: stay.
        e.preventDefault();
        request?.stay();
      }}
    >
      <h2 id="leave-title">{copy.title}</h2>
      <p id="leave-body">{copy.body}</p>
      <div className="leave-actions">
        <button ref={stay} type="button" className="btn btn-primary" onClick={() => request?.stay()}>
          {tm('leave.stay', 'Stay on this page')}
        </button>
        <button type="button" className="btn" onClick={() => request?.leave()}>
          {tm('leave.leave', 'Leave')}
        </button>
      </div>
    </dialog>
  );
}
