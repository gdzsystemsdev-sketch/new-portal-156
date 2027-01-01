import { useMemo, useState } from 'react';
import {
  BadgeCheck,
  Clock,
  Download,
  FileText,
  Fingerprint,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import {
  filePreviewSrc,
  fmtFileSize,
  loadModelOnboarding,
  type ModelOnboardingState,
  type UploadedFile,
} from '@/lib/modelOnboarding';
import {
  loadModelIdVerification,
  MODEL_ID_BADGE_CLASS,
  MODEL_ID_STATUS_LABEL,
  setModelIdVerification,
} from '@/lib/modelIdVerification';
import { fmtDdMmYyyy } from '@/lib/teamIdDocs';
import { emitNotification } from '@/state/notificationsStore';

function InfoRow({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Fingerprint;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#111111] px-4 py-3">
      <span className="flex items-center gap-2 text-xs text-[#888888]">
        <Icon size={14} className="shrink-0 text-[#FF1493]" />
        {label}
      </span>
      <span className="min-w-0 truncate text-sm font-semibold text-white">{value || '—'}</span>
    </div>
  );
}

function FileSection({
  label,
  file,
  onLightbox,
}: {
  label: string;
  file: UploadedFile | null;
  onLightbox: (src: string) => void;
}) {
  const preview = filePreviewSrc(file);
  const isPdf = !!file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'));

  const download = () => {
    if (!preview || !file) {
      window.alert('Download unavailable — this file was too large to keep after the upload session.');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = preview;
    anchor.download = file.name || label;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-[#111111] p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#888888]">
          <ImageIcon size={13} className="shrink-0 text-[#FF1493]" />
          {label}
        </span>
        {file && (
          <button
            type="button"
            onClick={download}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[#FF1493]/50 bg-[#FF1493]/10 px-3 py-1.5 text-[11px] font-semibold text-[#FF1493] transition-colors hover:bg-[#FF1493]/20"
          >
            <Download size={13} /> Download
          </button>
        )}
      </div>
      {!file ? (
        <p className="mt-3 rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-xs text-[#666666]">
          Not submitted yet.
        </p>
      ) : !preview ? (
        <p className="mt-3 truncate rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-xs text-[#666666]">
          {file.name} · {fmtFileSize(file.size)} — preview unavailable after the upload session
        </p>
      ) : isPdf ? (
        <a
          href={preview}
          target="_blank"
          rel="noreferrer"
          className="mt-3 flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-black/40 text-center transition-colors hover:border-[#FF1493]/50"
        >
          <FileText size={20} className="text-[#FF1493]" />
          <span className="text-xs font-semibold text-white">Open PDF in new tab</span>
          <span className="truncate px-3 text-[11px] text-[#666666]">{file.name}</span>
        </a>
      ) : (
        <button type="button" onClick={() => onLightbox(preview)} className="mt-3 block w-full">
          <img
            src={preview}
            alt={label}
            className="max-h-52 w-full rounded-xl border border-white/10 object-contain"
          />
        </button>
      )}
    </div>
  );
}

export default function ModelIdReviewDrawer({
  creatorId,
  modelName,
  modelHandle,
  onClose,
}: {
  creatorId: string;
  modelName: string;
  modelHandle: string;
  onClose: () => void;
}) {
  const [version, setVersion] = useState(0);
  const [note, setNote] = useState('');
  const [showReject, setShowReject] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);

  const state: ModelOnboardingState | null = useMemo(
    () => loadModelOnboarding(creatorId),
    [creatorId, version]
  );
  const verification = useMemo(
    () => loadModelIdVerification(creatorId),
    [creatorId, version]
  );

  const decide = (next: 'approved' | 'rejected') => {
    setModelIdVerification(creatorId, next, note.trim());
    emitNotification({
      actorRole: 'admin',
      actorId: 'admin',
      targetPortal: 'model',
      targetModelId: creatorId,
      sectionKey: 'verification',
      route: '/model/onboarding',
      label:
        next === 'approved'
          ? 'Your ID verification was approved'
          : 'Your ID verification needs attention' + (note.trim() ? ' — check the reviewer note' : ''),
      detail: next === 'rejected' && note.trim() ? note.trim() : undefined,
      kind: next === 'approved' ? 'info' : 'action_required',
      dedupeKey: 'id-verification:' + creatorId + ':' + next,
    });
    setVersion((v) => v + 1);
    if (next === 'approved') onClose();
    else setShowReject(false);
  };

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="ID Verification"
        className="absolute right-0 top-0 flex h-full w-full max-w-xl flex-col border-l border-white/10 bg-[#0A0A0A] shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-white/10 px-6 py-5">
          <div>
            <h2 className="text-lg font-semibold text-white">ID Verification</h2>
            <p className="mt-1 text-xs text-[#888888]">
              {modelName}
              {modelHandle ? ' · ' + modelHandle : ''}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-2 text-[#888888] transition-colors hover:bg-white/5 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          <section className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#888888]">Submitted Details</h3>
            <InfoRow
              icon={Fingerprint}
              label="Stage Name"
              value={state?.stage_name || modelName}
            />
            <InfoRow
              icon={Clock}
              label="Submission Date"
              value={state ? fmtDdMmYyyy(state.updated_at || state.created_at) : '—'}
            />
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#888888]">
              Verification Files
            </h3>
            <FileSection label="ID Document (Front)" file={state?.id_document_front ?? null} onLightbox={setLightbox} />
            <FileSection label="ID Document (Back)" file={state?.id_document_back ?? null} onLightbox={setLightbox} />
            <FileSection label="Verification Selfie" file={state?.verification_selfie ?? null} onLightbox={setLightbox} />
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#888888]">Review Decision</h3>
            {verification.status === 'pending' ? (
              showReject ? (
                <div className="space-y-3">
                  <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    rows={2}
                    placeholder="Rejection note (optional) — shown to the model so they can re-upload"
                    className="min-h-[64px] w-full resize-none rounded-xl border border-white/10 bg-[#111111] px-4 py-2.5 text-sm text-white placeholder:text-[#555555] outline-none transition-colors focus:border-[#FF1493]/60"
                  />
                  <div className="flex gap-3">
                    <button
                      onClick={() => decide('rejected')}
                      className="min-h-[52px] flex-1 rounded-xl bg-red-500 text-sm font-bold text-white transition-opacity hover:opacity-90"
                    >
                      Confirm Reject
                    </button>
                    <button
                      onClick={() => setShowReject(false)}
                      className="min-h-[52px] rounded-xl border border-white/10 bg-[#111111] px-5 text-sm font-semibold text-[#888888] transition-colors hover:text-white"
                    >
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setShowReject(true)}
                    className="min-h-[52px] rounded-xl border border-red-400/30 bg-red-400/10 px-5 text-sm font-semibold text-red-300 transition-colors hover:border-red-400/60"
                  >
                    Reject
                  </button>
                  <button
                    onClick={() => decide('approved')}
                    className="flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#FF1493] text-sm font-bold text-white transition-opacity hover:opacity-90"
                  >
                    <BadgeCheck size={17} /> Approve ID
                  </button>
                </div>
              )
            ) : (
              <div
                className={
                  'rounded-xl border px-4 py-3 text-sm font-semibold ' +
                  MODEL_ID_BADGE_CLASS[verification.status]
                }
              >
                This ID was {MODEL_ID_STATUS_LABEL[verification.status].toLowerCase()}
                {verification.reviewedAtIso ? ' on ' + fmtDdMmYyyy(verification.reviewedAtIso) : ''}
                {verification.note ? ' — note: ' + verification.note : ''}
              </div>
            )}
          </section>
        </div>
      </aside>

      {lightbox && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setLightbox(null)}
        >
          <button
            onClick={() => setLightbox(null)}
            aria-label="Close preview"
            className="absolute right-4 top-4 rounded-lg bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
          >
            <X size={20} />
          </button>
          <img
            src={lightbox}
            alt="Verification file full view"
            className="max-h-full max-w-full rounded-2xl object-contain"
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
