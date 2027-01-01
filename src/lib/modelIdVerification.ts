import { readKV, writeKV, deleteKVWhere } from '@/lib/snapshotStore';
import { SANDBOX_CREATOR_ID } from '@/lib/creatorStore';
import { safeTrim } from '@/lib/strings';

export type ModelIdStatus = 'pending' | 'approved' | 'rejected';

export interface ModelIdVerification {
  status: ModelIdStatus;
  note: string;
  reviewedAtIso: string;
}

const KEY_PREFIX = 'minicookies_model_id_verification_';

const DEFAULT: ModelIdVerification = { status: 'pending', note: '', reviewedAtIso: '' };

function keyFor(creatorId: string): string {
  return KEY_PREFIX + safeTrim(creatorId);
}

export function loadModelIdVerification(creatorId: string): ModelIdVerification {
  if (safeTrim(creatorId) === SANDBOX_CREATOR_ID) return { ...DEFAULT };
  const raw = readKV<Partial<ModelIdVerification> | null>(keyFor(creatorId), null);
  if (!raw || typeof raw !== 'object') return { ...DEFAULT };
  const status: ModelIdStatus =
    raw.status === 'approved' || raw.status === 'rejected' ? raw.status : 'pending';
  return {
    status,
    note: safeTrim(raw.note),
    reviewedAtIso: safeTrim(raw.reviewedAtIso),
  };
}

export function setModelIdVerification(
  creatorId: string,
  status: Exclude<ModelIdStatus, 'pending'>,
  note = ''
): ModelIdVerification | null {
  if (safeTrim(creatorId) === SANDBOX_CREATOR_ID) return null;
  const record: ModelIdVerification = {
    status,
    note: safeTrim(note),
    reviewedAtIso: new Date().toISOString(),
  };
  writeKV(keyFor(creatorId), record);
  return record;
}

export function removeModelIdVerification(creatorId: string): void {
  deleteKVWhere((key) => key === keyFor(creatorId));
}

export const MODEL_ID_STATUS_LABEL: Record<ModelIdStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const MODEL_ID_BADGE_CLASS: Record<ModelIdStatus, string> = {
  pending: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
  approved: 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300',
  rejected: 'border-red-400/40 bg-red-400/10 text-red-300',
};
