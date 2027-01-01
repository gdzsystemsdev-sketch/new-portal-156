import { useEffect, useState } from 'react';
import { X, Loader as Loader2, Trash2, CircleCheck as CheckCircle2 } from 'lucide-react';
import {
  APPLICANT_STAGES,
  DISCOVERY_STATUSES,
  STAGE_PILL_CLASS,
  type Applicant,
  type ApplicantStage,
  type DiscoveryStatus,
} from '@/lib/onboarding';
import { deleteApplicant, updateApplicant } from '@/lib/onboarding';

interface ApplicantDrawerProps {
  applicant: Applicant;
  onClose: () => void;
  onUpdate: (id: string, patch: Parameters<typeof updateApplicant>[1]) => Promise<boolean>;
  onCreateCreator: (applicant: Applicant) => Promise<boolean>;
}

export default function ApplicantDrawer({ applicant, onClose, onUpdate, onCreateCreator }: ApplicantDrawerProps) {
  const [contact, setContact] = useState({
    name: applicant.name,
    whatsapp: applicant.whatsapp,
    email: applicant.email,
  });
  const [callSlot, setCallSlot] = useState({ date: applicant.call_date, time: applicant.call_time });
  const [callNotes, setCallNotes] = useState(applicant.notes);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setContact({
      name: applicant.name,
      whatsapp: applicant.whatsapp,
      email: applicant.email,
    });
    setCallSlot({ date: applicant.call_date, time: applicant.call_time });
    setCallNotes(applicant.notes);
  }, [applicant]);

  const handleContactSave = async () => {
    const next = {
      name: (contact.name ?? '').trim(),
      whatsapp: (contact.whatsapp ?? '').trim(),
      email: (contact.email ?? '').trim(),
    };
    if (!next.name || !next.email || !next.whatsapp) return;
    setSavingKey('contact');
    const ok = await onUpdate(applicant.id, next);
    if (!ok) setError('Could not save the contact details.');
    setSavingKey(null);
  };

  const handleCallSlotSave = async () => {
    setSavingKey('call-slot');
    const ok = await onUpdate(applicant.id, {
      call_date: (callSlot.date ?? '').trim(),
      call_time: (callSlot.time ?? '').trim(),
    });
    if (!ok) setError('Could not save the call date and time.');
    setSavingKey(null);
  };

  const handleDiscoveryChange = async (next: DiscoveryStatus) => {
    setSavingKey('discovery');
    const ok = await onUpdate(applicant.id, { discovery_status: next });
    if (!ok) setError('Could not update the discovery call status.');
    setSavingKey(null);
  };

  const handleNotesSave = async () => {
    setSavingKey('notes');
    const ok = await onUpdate(applicant.id, { notes: (callNotes ?? '').trim() });
    if (!ok) setError('Could not save the notes.');
    setSavingKey(null);
  };

  const handleStageChange = async (next: ApplicantStage) => {
    setSavingKey('stage');
    const ok = await onUpdate(applicant.id, { stage: next });
    if (!ok) setError('Could not advance the stage.');
    setSavingKey(null);
  };

  const handleCreateCreator = async () => {
    if (creatingAccount) return;
    setCreatingAccount(true);
    setError(null);
    const ok = await onCreateCreator(applicant);
    if (!ok) setError('Could not create the creator account. Please try again.');
    setCreatingAccount(false);
  };

  const handleDelete = async () => {
    const ok = await deleteApplicant(applicant.id);
    if (ok) onClose();
  };

  const chipClass = (active: boolean) =>
    'rounded-full border px-3 py-1.5 text-xs transition-colors ' +
    (active
      ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]'
      : 'border-white/10 bg-black/40 text-[#888888] hover:border-white/25 hover:text-white');

  const fieldClass =
    'w-full rounded-lg border border-white/10 bg-black/50 px-3 py-2.5 text-sm text-white placeholder:text-[#555555] outline-none transition-colors focus:border-[#FF1493]/60';

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={'Applicant review for ' + applicant.name}
        className="absolute right-0 top-0 flex h-full w-full max-w-xl flex-col border-l border-white/10 bg-[#0A0A0A] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#FF1493]/15 text-base font-semibold text-[#FF1493]">
              {applicant.name.charAt(0).toUpperCase() || '?'}
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">{applicant.name || 'Unnamed'}</h2>
              {(applicant.handle ?? '') !== '' && <p className="text-xs text-[#888888]">{applicant.handle}</p>}
            </div>
            <span
              className={
                'ml-2 inline-block rounded-full border px-3 py-1 text-[10px] ' + STAGE_PILL_CLASS[applicant.stage]
              }
            >
              {applicant.stage}
            </span>
          </div>
          <button
            onClick={onClose}
            aria-label="Close review drawer"
            className="rounded-lg p-2 text-[#888888] transition-colors hover:bg-white/5 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-8 overflow-y-auto p-6">
          <section>
            <h3 className="text-sm font-medium text-white">Pipeline Stage</h3>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {APPLICANT_STAGES.map((s, index) => (
                <button
                  key={s}
                  onClick={() => handleStageChange(s)}
                  className={
                    'flex items-center gap-1.5 rounded-lg border px-2 py-2 text-xs transition-colors ' +
                    (applicant.stage === s
                      ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]'
                      : 'border-white/10 bg-black/40 text-[#888888] hover:border-white/25 hover:text-white')
                  }
                >
                  <span className="text-[10px] text-[#666666]">{index + 1}</span>
                  {s}
                </button>
              ))}
            </div>
          </section>

          <section>
            <h3 className="text-sm font-medium text-white">Contact Info</h3>
            <div className="mt-3 space-y-3 rounded-xl border border-white/10 bg-[#111111] p-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs text-[#888888]">Full Name</label>
                  <input
                    className={fieldClass}
                    value={contact.name}
                    onChange={(e) => setContact({ ...contact, name: e.target.value })}
                    onBlur={handleContactSave}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-[#888888]">WhatsApp</label>
                  <input
                    className={fieldClass}
                    type="tel"
                    placeholder="+1 555 000 0000"
                    value={contact.whatsapp}
                    onChange={(e) => setContact({ ...contact, whatsapp: e.target.value })}
                    onBlur={handleContactSave}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-[#888888]">Email</label>
                <input
                  className={fieldClass}
                  type="email"
                  placeholder="jessica@example.com"
                  value={contact.email}
                  onChange={(e) => setContact({ ...contact, email: e.target.value })}
                  onBlur={handleContactSave}
                />
              </div>
              {savingKey === 'contact' && <p className="text-xs text-[#666666]">Saving...</p>}
            </div>
          </section>

          <section>
            <h3 className="text-sm font-medium text-white">Discovery Call</h3>
            <div className="mt-3 rounded-xl border border-white/10 bg-[#111111] p-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs text-[#888888]">Call Date</label>
                  <input
                    className={fieldClass}
                    type="date"
                    value={callSlot.date}
                    onChange={(e) => setCallSlot({ ...callSlot, date: e.target.value })}
                    onBlur={handleCallSlotSave}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-[#888888]">Call Time</label>
                  <input
                    className={fieldClass}
                    type="time"
                    value={callSlot.time}
                    onChange={(e) => setCallSlot({ ...callSlot, time: e.target.value })}
                    onBlur={handleCallSlotSave}
                  />
                </div>
              </div>
              <label className="mb-1.5 mt-4 block text-xs text-[#888888]">Call Status</label>
              <div className="grid grid-cols-2 gap-2">
                {DISCOVERY_STATUSES.map((s) => (
                  <button
                    key={s}
                    onClick={() => handleDiscoveryChange(s)}
                    className={
                      'rounded-lg border px-2 py-2 text-xs transition-colors ' +
                      (applicant.discovery_status === s
                        ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]'
                        : 'border-white/10 bg-black/40 text-[#888888] hover:border-white/25 hover:text-white')
                    }
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-medium text-white">Notes</h3>
            <p className="mt-1 text-xs text-[#888888]">Call notes, review thoughts, or decline reason.</p>
            <div className="mt-3 rounded-xl border border-white/10 bg-[#111111] p-4">
              <textarea
                className={fieldClass + ' mt-1 min-h-[90px] resize-y'}
                placeholder="Call notes, review notes, or decline reason"
                value={callNotes}
                onChange={(e) => setCallNotes(e.target.value)}
                onBlur={handleNotesSave}
              />
              {savingKey === 'notes' && <p className="mt-2 text-xs text-[#666666]">Saving...</p>}
            </div>
          </section>

          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-6 py-4">
          <button
            onClick={handleDelete}
            className="flex items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-sm text-red-300 transition-colors hover:border-red-400/60"
          >
            <Trash2 size={14} />
            Delete Applicant
          </button>
          {applicant.stage === 'Accepted' ? (
            applicant.creator_created ? (
              <span className="flex items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-sm text-emerald-300">
                <CheckCircle2 size={15} />
                Account Created
              </span>
            ) : (
              <button
                onClick={handleCreateCreator}
                disabled={creatingAccount}
                className="flex items-center gap-2 rounded-lg bg-[#FF1493] px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {creatingAccount && <Loader2 size={14} className="animate-spin" />}
                {creatingAccount ? 'Creating...' : 'Create Creator Account'}
              </button>
            )
          ) : (
            <span />
          )}
        </div>
      </aside>
    </div>
  );
}
