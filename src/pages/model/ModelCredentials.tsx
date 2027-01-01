import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Heart,
  KeyRound,
  Lock,
  MessageCircle,
  MonitorPlay,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useModelPortal } from '@/components/ModelPortalProvider';
import { SANDBOX_CREATOR_ID } from '@/lib/creatorStore';
import { isAdminRole, loadPortalRole, type PortalAccessRole } from '@/lib/roleStore';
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

const SECTIONS: { key: LoginCategory; title: string; icon: typeof MonitorPlay }[] = [
  { key: 'streaming', title: 'Streaming', icon: MonitorPlay },
  { key: 'subscription', title: 'Subscriptions', icon: Heart },
  { key: 'off_platform', title: 'Off-Platform', icon: MessageCircle },
];

function cardStatusOf(login: SavedLogin | undefined): CardStatus {
  if (!login) return 'Pending';
  if (login.status === 'Active') return 'Active';
  if (login.status === 'Pending Setup') return 'Pending';
  return 'Action Needed';
}

function CopyRow({
  icon: Icon,
  label,
  value,
  placeholder,
  masked = false,
}: {
  icon: typeof Copy;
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
    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#111111] px-3.5 py-3">
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon size={14} className="shrink-0 text-[#FF1493]" />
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
            {revealed ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        )}
        <button
          type="button"
          onClick={copy}
          disabled={!filled}
          aria-label={'Copy ' + label}
          className="rounded-lg p-2 text-[#888888] transition-colors hover:bg-white/5 hover:text-[#FF1493] disabled:opacity-30"
        >
          {copied ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}
        </button>
      </span>
    </div>
  );
}

function AccountCard({
  platform,
  login,
  canEdit,
  onEdit,
  onConfirmAccess,
}: {
  platform: string;
  login: SavedLogin | undefined;
  canEdit: boolean;
  onEdit: () => void;
  onConfirmAccess: () => void;
}) {
  const status = cardStatusOf(login);
  const canConfirm = !canEdit && !!login && login.status === 'Pending Setup';
  return (
    <article className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-bold text-white">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF1493]/15 text-[#FF1493]">
            <KeyRound size={15} />
          </span>
          {platform}
        </h3>
        <div className="flex items-center gap-2">
          <span className={'rounded-full border px-3 py-1 text-[11px] font-bold ' + STATUS_PILL_CLASS[status]}>
            {status}
          </span>
          {canEdit && (
            <button
              type="button"
              onClick={onEdit}
              aria-label={'Edit ' + platform + ' account'}
              className="rounded-lg border border-white/10 bg-[#111111] p-2 text-[#888888] transition-colors hover:border-[#FF1493]/50 hover:text-white"
            >
              {login ? <Pencil size={13} /> : <Plus size={13} />}
            </button>
          )}
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <CopyRow
          icon={MessageCircle}
          label="Username / Handle / Phone"
          value={safeTrim(login?.handle)}
          placeholder="Not set yet"
        />
        <CopyRow icon={Copy} label="Login Email" value={safeTrim(login?.email)} placeholder="Not set yet" />
        <CopyRow icon={Lock} label="Password" value={safeTrim(login?.password)} placeholder="Not set yet" masked />
      </div>

      {safeTrim(login?.note) && (
        <p className="mt-3 rounded-xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-sm leading-relaxed text-[#888888]">
          {safeTrim(login?.note)}
        </p>
      )}

      {canConfirm && (
        <button
          type="button"
          onClick={onConfirmAccess}
          className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#FF1493] text-sm font-bold text-white transition-opacity hover:opacity-90"
        >
          <Check size={16} /> Confirm Access
        </button>
      )}
    </article>
  );
}

function LoginSheet({
  category,
  platforms,
  existing,
  canChoosePlatform,
  onClose,
  onSave,
  onRemove,
}: {
  category: LoginCategory;
  platforms: string[];
  existing: SavedLogin | null;
  canChoosePlatform: boolean;
  onClose: () => void;
  onSave: (login: Omit<SavedLogin, 'id' | 'created_at' | 'category'>) => void;
  onRemove: () => void;
}) {
  const [platform, setPlatform] = useState(existing?.platform ?? platforms[0] ?? '');
  const [handle, setHandle] = useState(existing?.handle ?? '');
  const [email, setEmail] = useState(existing?.email ?? '');
  const [password, setPassword] = useState(existing?.password ?? '');
  const [status, setStatus] = useState<LoginStatus>(existing?.status ?? 'Active');
  const [note, setNote] = useState(existing?.note ?? '');

  const fieldClass =
    'mt-2 min-h-[50px] w-full rounded-xl border border-white/10 bg-[#111111] px-3 text-base font-normal text-white outline-none placeholder:text-[#555555] focus:border-[#FF1493]';

  const statusPill = (option: LoginStatus, active: boolean) =>
    'min-h-[44px] flex-1 rounded-full border px-3 text-xs font-semibold transition-colors ' +
    (active
      ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]'
      : 'border-white/10 bg-[#111111] text-[#888888] hover:text-white');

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
            <p className="mt-1.5 text-sm text-[#888888]">Saved privately on this device.</p>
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
            Platform Name
            {canChoosePlatform ? (
              <>
                <input
                  value={platform}
                  onChange={(event) => setPlatform(event.target.value)}
                  placeholder="Platform name"
                  list="credentials-platform-options"
                  className={fieldClass}
                />
                <datalist id="credentials-platform-options">
                  {platforms.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </>
            ) : (
              <select value={platform} onChange={(event) => setPlatform(event.target.value)} className={fieldClass}>
                {platforms.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            )}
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
                <button
                  key={option}
                  type="button"
                  onClick={() => setStatus(option)}
                  className={statusPill(option, status === option)}
                >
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

        <div className="mt-6 flex items-center justify-between gap-3">
          {existing ? (
            <button
              type="button"
              onClick={onRemove}
              className="flex min-h-[48px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#111111] px-3 text-sm font-semibold text-red-300 transition-colors hover:border-red-400/50"
            >
              <Trash2 size={15} /> Remove
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] rounded-xl border border-white/10 bg-[#111111] px-4 text-sm font-semibold text-[#888888] transition-colors hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() =>
                onSave({
                  platform: safeTrim(platform),
                  handle: safeTrim(handle),
                  email: safeTrim(email),
                  password,
                  status,
                  note: safeTrim(note),
                })
              }
              disabled={safeTrim(platform) === ''}
              className="min-h-[48px] rounded-xl bg-[#FF1493] px-5 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ModelCredentials() {
  const { creatorId } = useModelPortal();
  const activeCreatorId = creatorId ?? SANDBOX_CREATOR_ID;
  const [role, setRole] = useState<PortalAccessRole>(() => loadPortalRole());
  const [logins, setLogins] = useState<SavedLogin[]>([]);
  const [roster, setRoster] = useState<Record<LoginCategory, string[]>>({
    streaming: [],
    off_platform: [],
    subscription: [],
  });
  const [sheet, setSheet] = useState<{ category: LoginCategory; platform: string } | null>(null);
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    const reload = () => {
      setLogins(loadLogins(activeCreatorId));
      setRoster({
        streaming: loadPlatformRoster(activeCreatorId, 'streaming', []),
        subscription: loadPlatformRoster(activeCreatorId, 'subscription', []),
        off_platform: loadPlatformRoster(activeCreatorId, 'off_platform', []),
      });
    };
    reload();
    const unsubscribe = subscribe(reload);
    const syncRole = () => setRole(loadPortalRole());
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith('minicookies_')) {
        syncRole();
        reload();
      }
    };
    window.addEventListener('focus', syncRole);
    window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('focus', syncRole);
      window.removeEventListener('storage', onStorage);
    };
  }, [activeCreatorId]);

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

  const loginFor = (category: LoginCategory, platform: string): SavedLogin | undefined =>
    logins.find((l) => l.category === category && l.platform === platform);

  const saveLogin = (
    category: LoginCategory,
    platform: string,
    login: Omit<SavedLogin, 'id' | 'created_at' | 'category'>
  ) => {
    const target = loginFor(category, platform);
    const next = target
      ? logins.map((l) => (l.id === target.id ? { ...l, ...login } : l))
      : [...logins, { ...login, id: newId(), category, created_at: new Date().toISOString() }];
    if (!saveLogins(activeCreatorId, next)) setStorageError(true);
    setLogins(next);
    setSheet(null);
  };

  const removeLogin = (category: LoginCategory, platform: string) => {
    const target = loginFor(category, platform);
    if (!target) return;
    const next = logins.filter((l) => l.id !== target.id);
    if (!saveLogins(activeCreatorId, next)) setStorageError(true);
    setLogins(next);
    setSheet(null);
  };

  const confirmAccess = (category: LoginCategory, platform: string) => {
    const target = loginFor(category, platform);
    if (!target) return;
    const next = logins.map((l) => (l.id === target.id ? { ...l, status: 'Active' as LoginStatus } : l));
    if (!saveLogins(activeCreatorId, next)) setStorageError(true);
    setLogins(next);
  };

  const openAdd = (category: LoginCategory) => {
    const freePlatform = roster[category].find((platform) => !loginFor(category, platform));
    setSheet({ category, platform: freePlatform ?? '' });
  };

  const sheetLogin = sheet ? loginFor(sheet.category, sheet.platform) ?? null : null;

  if (role === 'team') {
    return (
      <div className="w-full">
        <section className="rounded-3xl border border-white/10 bg-[#0A0A0A] p-6 sm:p-8">
          <div className="flex flex-col items-center gap-4 py-8 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FF1493]/15 text-[#FF1493]">
              <Lock size={26} />
            </span>
            <div>
              <h1 className="text-[22px] font-bold text-white">Access Restricted</h1>
              <p className="mt-2 max-w-sm text-base leading-relaxed text-[#888888]">
                Your team role does not include access to platform credentials. Please ask an administrator if you
                believe this is a mistake.
              </p>
            </div>
          </div>
        </section>
      </div>
    );
  }

  const isAdmin = isAdminRole(role);
  const canManage = (category: LoginCategory) => isAdmin || (role === 'model' && category !== 'off_platform');

  return (
    <div className="w-full space-y-8">
      {storageError && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          Your device storage may be full — the last change might not have saved.
        </div>
      )}

      <section className="rounded-3xl border border-white/10 bg-[#0A0A0A] p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FF1493] text-black">
            <Lock size={23} />
          </span>
          <div className="min-w-0">
            <h1 className="text-[25px] font-bold leading-tight text-white">My Accounts</h1>
            <p className="mt-2 text-base leading-relaxed text-[#888888]">
              Your platform logins and access details in one place
            </p>
          </div>
        </div>
        <p className="mt-5 border-t border-white/10 pt-4 text-sm font-semibold text-[#FF1493]">
          {readyCount} of {allPlatforms.length} accounts ready
        </p>
      </section>

      {SECTIONS.map((section) => {
        const Icon = section.icon;
        const platforms = roster[section.key];
        return (
          <section key={section.key}>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-white">
                <Icon size={18} className="text-[#FF1493]" />
                {section.title}
              </h2>
              {canManage(section.key) && (
                <button
                  type="button"
                  onClick={() => openAdd(section.key)}
                  className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[#FF1493]/40 bg-[#FF1493]/10 px-3.5 text-sm font-bold text-[#FF1493] transition-colors hover:bg-[#FF1493]/20"
                >
                  <Plus size={16} /> Add Account
                </button>
              )}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {platforms.map((platform) => (
                <AccountCard
                  key={section.key + platform}
                  platform={platform}
                  login={loginFor(section.key, platform)}
                  canEdit={canManage(section.key)}
                  onEdit={() => setSheet({ category: section.key, platform })}
                  onConfirmAccess={() => confirmAccess(section.key, platform)}
                />
              ))}
            </div>
          </section>
        );
      })}

      {sheet && (
        <LoginSheet
          key={sheet.category + sheet.platform}
          category={sheet.category}
          platforms={roster[sheet.category]}
          existing={sheetLogin}
          canChoosePlatform={isAdmin}
          onClose={() => setSheet(null)}
          onSave={(login) => saveLogin(sheet.category, sheet.platform, login)}
          onRemove={() => removeLogin(sheet.category, sheet.platform)}
        />
      )}
    </div>
  );
}
