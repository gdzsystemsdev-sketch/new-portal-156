/* Admin mirror of the model's My Accounts page (/model/credentials).
   Reads and writes the exact same per-creator localStorage credentials store,
   so every change here appears instantly on the model's page and vice versa. */

import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Pencil, Plus, Trash2, X } from 'lucide-react';
import { safeTrim } from '@/lib/strings';
import { subscribe } from '@/lib/snapshotStore';
import {
  LOGIN_STATUSES,
  copyText,
  loadLogins,
  loadPlatformRoster,
  newId,
  saveLogins,
  type LoginCategory,
  type LoginStatus,
  type SavedLogin,
} from '@/lib/modelCredentials';

type CardStatus = 'Active' | 'Pending' | 'Action Needed';

const STATUS_PILL_CLASS: Record<CardStatus, string> = {
  Active: 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300',
  Pending: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
  'Action Needed': 'border-red-400/40 bg-red-400/10 text-red-300',
};

const CATEGORY_LABEL: Record<LoginCategory, string> = {
  streaming: 'Streaming',
  subscription: 'Subscriptions',
  off_platform: 'Off-Platform',
};

const SECTIONS: { key: LoginCategory; title: string }[] = [
  { key: 'streaming', title: 'Streaming' },
  { key: 'subscription', title: 'Subscriptions' },
  { key: 'off_platform', title: 'Off-Platform' },
];

function cardStatusOf(login: SavedLogin | undefined): CardStatus {
  if (!login) return 'Pending';
  if (login.status === 'Active') return 'Active';
  if (login.status === 'Pending Setup') return 'Pending';
  return 'Action Needed';
}

function CopyRow({
  label,
  value,
  placeholder,
  masked = false,
}: {
  label: string;
  value: string;
  placeholder: string;
  masked?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const filled = safeTrim(value) !== '';

  const copy = async () => {
    if (!filled) return;
    if (await copyText(value)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/40 px-3 py-2">
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0">
          <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-[#888888]">{label}</span>
          <span className={'block truncate text-sm font-semibold ' + (filled ? 'text-white' : 'text-[#555555]')}>
            {!filled ? placeholder : masked && !revealed ? '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022' : value}
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {masked && filled && (
          <button
            type="button"
            onClick={() => setRevealed((prev) => !prev)}
            aria-label={revealed ? 'Hide password' : 'Show password'}
            className="rounded-lg p-2 text-[#888888] transition-colors hover:bg-white/5 hover:text-white"
          >
            {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        )}
        <button
          type="button"
          onClick={copy}
          disabled={!filled}
          aria-label={'Copy ' + label}
          className="rounded-lg p-2 text-[#888888] transition-colors hover:bg-white/5 hover:text-[#FF1493] disabled:opacity-30"
        >
          {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
        </button>
      </span>
    </div>
  );
}

function AdminAccountCard({
  platform,
  login,
  onEdit,
  onDelete,
}: {
  platform: string;
  login: SavedLogin | undefined;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const status = cardStatusOf(login);
  return (
    <article className="rounded-xl border border-white/10 bg-[#0A0A0A] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-white">{platform}</h4>
        <div className="flex items-center gap-2">
          <span className={'rounded-full border px-2.5 py-0.5 text-[11px] font-bold ' + STATUS_PILL_CLASS[status]}>
            {status}
          </span>
          <button
            type="button"
            onClick={onEdit}
            aria-label={'Edit ' + platform + ' account'}
            className="rounded-lg border border-white/10 bg-black/40 p-2 text-[#888888] transition-colors hover:border-[#FF1493]/50 hover:text-white"
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={'Delete ' + platform + ' account'}
            className="rounded-lg border border-white/10 bg-black/40 p-2 text-[#888888] transition-colors hover:border-red-400/50 hover:text-red-300"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
      <div className="mt-3 space-y-1.5">
        <CopyRow label="Username / Handle / Phone" value={safeTrim(login?.handle)} placeholder="Not set yet" />
        <CopyRow label="Login Email" value={safeTrim(login?.email)} placeholder="Not set yet" />
        <CopyRow label="Password" value={safeTrim(login?.password)} placeholder="Not set yet" masked />
      </div>
      {safeTrim(login?.note) && (
        <p className="mt-2.5 rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm leading-relaxed text-[#888888]">
          {safeTrim(login?.note)}
        </p>
      )}
    </article>
  );
}

function AccountSheet({
  platformsByCategory,
  existing,
  onClose,
  onSave,
}: {
  platformsByCategory: Record<LoginCategory, string[]>;
  existing: SavedLogin | null;
  onClose: () => void;
  onSave: (
    category: LoginCategory,
    platform: string,
    login: Omit<SavedLogin, 'id' | 'created_at' | 'category'>,
    originalId: string | null
  ) => void;
}) {
  const [category, setCategory] = useState<LoginCategory>(existing?.category ?? 'streaming');
  const [platform, setPlatform] = useState(existing?.platform ?? '');
  const [handle, setHandle] = useState(existing?.handle ?? '');
  const [email, setEmail] = useState(existing?.email ?? '');
  const [password, setPassword] = useState(existing?.password ?? '');
  const [status, setStatus] = useState<LoginStatus>(existing?.status ?? 'Active');
  const [note, setNote] = useState(existing?.note ?? '');

  const fieldClass =
    'mt-2 min-h-[48px] w-full rounded-xl border border-white/10 bg-[#111111] px-3 text-base font-normal text-white outline-none placeholder:text-[#555555] focus:border-[#FF1493]';

  const statusPill = (option: LoginStatus, active: boolean) =>
    'min-h-[42px] flex-1 rounded-full border px-3 text-xs font-semibold transition-colors ' +
    (active
      ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]'
      : 'border-white/10 bg-[#111111] text-[#888888] hover:text-white');

  const platforms = platformsByCategory[category];

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={existing ? 'Edit account' : 'Add account'}
        className="relative max-h-[92vh] w-full overflow-y-auto rounded-3xl border border-white/10 bg-[#0A0A0A] p-6 shadow-2xl sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-2xl font-bold text-white">{existing ? 'Edit Account' : 'Add Account'}</h3>
            <p className="mt-1.5 text-sm text-[#888888]">Synced with this model's My Accounts page.</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-xl p-2.5 text-[#888888] transition-colors hover:bg-white/5 hover:text-white"
          >
            <X size={20} />
          </button>
        </div>

        <div className="mt-6 space-y-4">
          <label className="block text-sm font-semibold text-white">
            Category
            <select value={category} onChange={(event) => setCategory(event.target.value as LoginCategory)} className={fieldClass}>
              {(['streaming', 'subscription', 'off_platform'] as const).map((key) => (
                <option key={key} value={key}>
                  {CATEGORY_LABEL[key]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-white">
            Platform Name
            <input
              value={platform}
              onChange={(event) => setPlatform(event.target.value)}
              placeholder="Platform name"
              list="overview-credentials-platform-options"
              className={fieldClass}
            />
            <datalist id="overview-credentials-platform-options">
              {platforms.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="block text-sm font-semibold text-white">
            Username / Handle / Phone
            <input
              value={handle}
              onChange={(event) => setHandle(event.target.value)}
              placeholder="@yourname or +34 600 000 000"
              className={fieldClass}
            />
          </label>
          <label className="block text-sm font-semibold text-white">
            Login Email
            <input
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              className={fieldClass}
            />
          </label>
          <label className="block text-sm font-semibold text-white">
            Password
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Password"
              className={fieldClass}
            />
          </label>

          <div>
            <p className="text-sm font-semibold text-white">Status</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {LOGIN_STATUSES.map((option) => (
                <button key={option} type="button" onClick={() => setStatus(option)} className={statusPill(option, status === option)}>
                  {option === 'Active' ? 'Active' : option === 'Pending Setup' ? 'Pending' : 'Action Needed'}
                </button>
              ))}
            </div>
          </div>

          <label className="block text-sm font-semibold text-white">
            Note (optional)
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Short reminder for this account"
              className={fieldClass}
            />
          </label>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] rounded-xl border border-white/10 bg-[#111111] px-4 text-sm font-semibold text-[#888888] transition-colors hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(category, platform, { platform: safeTrim(platform), handle: safeTrim(handle), email: safeTrim(email), password, status, note: safeTrim(note) }, existing?.id ?? null)}
            disabled={safeTrim(platform) === ''}
            className="min-h-[48px] rounded-xl bg-[#FF1493] px-5 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CredentialsAdminCard({ creatorId }: { creatorId: string }) {
  const [logins, setLogins] = useState<SavedLogin[]>([]);
  const [roster, setRoster] = useState<Record<LoginCategory, string[]>>({
    streaming: [],
    off_platform: [],
    subscription: [],
  });
  const [sheet, setSheet] = useState<{ category: LoginCategory; existing: SavedLogin | null } | null>(null);
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    const reload = () => {
      setLogins(loadLogins(creatorId));
      setRoster({
        streaming: loadPlatformRoster(creatorId, 'streaming', []),
        subscription: loadPlatformRoster(creatorId, 'subscription', []),
        off_platform: loadPlatformRoster(creatorId, 'off_platform', []),
      });
    };
    reload();
    const unsubscribe = subscribe(reload);
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith('minicookies_')) reload();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, [creatorId]);

  const allPlatforms = useMemo(
    () => [...roster.streaming, ...roster.subscription, ...roster.off_platform],
    [roster]
  );
  const readyCount = useMemo(
    () =>
      allPlatforms.filter((platform) => {
        const login = logins.find((l) => l.category && l.platform === platform && safeTrim(l.handle));
        return cardStatusOf(login) === 'Active';
      }).length,
    [allPlatforms, logins]
  );

  const persist = (next: SavedLogin[]) => {
    if (!saveLogins(creatorId, next)) setStorageError(true);
    setLogins(next);
  };

  const saveSheet = (
    category: LoginCategory,
    platform: string,
    login: Omit<SavedLogin, 'id' | 'created_at' | 'category'>,
    originalId: string | null
  ) => {
    if (originalId) {
      const target = logins.find((l) => l.id === originalId);
      if (target) {
        persist(logins.map((l) => (l.id === originalId ? { ...l, ...login, platform: safeTrim(platform), category } : l)));
      } else {
        persist([...logins, { ...login, platform: safeTrim(platform), id: newId(), category, created_at: new Date().toISOString() }]);
      }
    } else {
      persist([...logins, { ...login, platform: safeTrim(platform), id: newId(), category, created_at: new Date().toISOString() }]);
    }
    setSheet(null);
  };

  const removeLogin = (login: SavedLogin) => {
    persist(logins.filter((l) => l.id !== login.id));
  };

  const loginFor = (category: LoginCategory, platform: string): SavedLogin | undefined =>
    logins.find((l) => l.category === category && l.platform === platform);

  return (
    <div>
      {storageError && (
        <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          Your device storage may be full — the last change might not have saved.
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/40 px-4 py-3">
        <span className="text-sm font-semibold text-[#FF1493]">
          {readyCount} of {allPlatforms.length} accounts ready
        </span>
        <button
          type="button"
          onClick={() => setSheet({ category: 'streaming', existing: null })}
          className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#FF1493] px-4 text-sm font-bold text-white transition-opacity hover:opacity-90"
        >
          <Plus size={16} /> Add Account
        </button>
      </div>

      <div className="space-y-6">
        {SECTIONS.map((section) => {
          const platforms = roster[section.key];
          return (
            <div key={section.key}>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-[#FF1493]">{section.title}</p>
              {platforms.length === 0 ? (
                <p className="text-sm text-[#666666]">No platforms assigned to this model yet.</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {platforms.map((platform) => (
                    <AdminAccountCard
                      key={section.key + platform}
                      platform={platform}
                      login={loginFor(section.key, platform)}
                      onEdit={() => setSheet({ category: section.key, existing: loginFor(section.key, platform) ?? null })}
                      onDelete={() => {
                        const login = loginFor(section.key, platform);
                        if (login) removeLogin(login);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {sheet && (
        <AccountSheet
          key={sheet.category + (sheet.existing?.id ?? 'new')}
          platformsByCategory={roster}
          existing={sheet.existing}
          onClose={() => setSheet(null)}
          onSave={saveSheet}
        />
      )}
    </div>
  );
}
