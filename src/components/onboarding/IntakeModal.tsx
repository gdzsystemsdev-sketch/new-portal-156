import { useEffect, useState } from 'react';
import { X, Loader as Loader2 } from 'lucide-react';
import type { NewApplicantInput } from '@/lib/onboarding';

interface IntakeModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: NewApplicantInput) => Promise<boolean>;
}

export default function IntakeModal({ open, onClose, onCreate }: IntakeModalProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [contact, setContact] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setEmail('');
    setContact('');
    setNotes('');
    setError(null);
  }, [open]);

  if (!open) return null;

  const fieldClass =
    'w-full rounded-lg border border-white/10 bg-black/50 px-3 py-2.5 text-sm text-white placeholder:text-[#555555] outline-none transition-colors focus:border-[#FF1493]/60';

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const ok = await onCreate({
      name: name.trim(),
      handle: '',
      email: email.trim(),
      contact: contact.trim(),
      notes: notes.trim(),
      path: 'path_a',
      discovery_status: 'Not Scheduled',
      stage: 'Applied',
    });
    setSaving(false);
    if (ok) {
      onClose();
    } else {
      setError('Could not save the applicant. Please try again.');
    }
  };

  const valid = name.trim() !== '' && email.trim() !== '' && contact.trim() !== '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add applicant"
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#0A0A0A] p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-semibold text-white">Add Applicant / Intake</h3>
            <p className="mt-1 text-xs text-[#888888]">Log a prospective creator into the intake pipeline.</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-2 text-[#888888] transition-colors hover:bg-white/5 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs text-[#888888]">
                Full Name <span className="text-[#FF1493]">*</span>
              </label>
              <input className={fieldClass} placeholder="Jessica" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#888888]">
                WhatsApp Number <span className="text-[#FF1493]">*</span>
              </label>
              <input className={fieldClass} type="tel" placeholder="+1 555 000 0000" value={contact} onChange={(e) => setContact(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-[#888888]">
              Email <span className="text-[#FF1493]">*</span>
            </label>
            <input className={fieldClass} type="email" placeholder="jessica@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-[#888888]">Optional Notes</label>
            <textarea
              className={fieldClass + ' min-h-[72px] resize-y'}
              placeholder="Anything worth flagging about this applicant (optional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        {error && <p className="mt-4 text-xs text-red-400">{error}</p>}

        <div className="mt-6 flex justify-end gap-3">
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-2.5 text-sm text-[#888888] transition-colors hover:bg-white/5 hover:text-white"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!valid || saving}
            className="flex items-center gap-2 rounded-lg bg-[#FF1493] px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {saving ? 'Saving...' : 'Add Applicant'}
          </button>
        </div>
      </div>
    </div>
  );
}
