import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Clock,
  FileText,
  Gift,
  Send,
  Target,
  Trophy,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import TeamGate from '@/pages/team/TeamGate';
import {
  loadExtendedCompetition,
  type ExtendedCompetition,
} from '@/lib/competitionsAwards';
import {
  fmtDdMmYyyyTeam,
  leaderboardFor,
  loadTeamCompetitions,
  loadTeamEntriesForCompetition,
  progressValueFor,
  rankOf,
  saveTeamEntry,
  type TeamCompetitionEntry,
  type TeamLeaderboardRow,
} from '@/lib/teamCompetitions';
import { loadActiveTeamMember, isSandboxTeamId } from '@/lib/teamViewing';
import { readTable } from '@/lib/snapshotStore';
import { safeObj, safeTrim } from '@/lib/strings';
import { subscribe } from '@/lib/snapshotStore';

const FILTERS = ['Active', 'Upcoming', 'Completed'] as const;
type Filter = (typeof FILTERS)[number];

const STATUS_BY_FILTER: Record<Filter, ExtendedCompetition['status']> = {
  Active: 'active',
  Upcoming: 'upcoming',
  Completed: 'completed',
};

const STATUS_LABEL: Record<ExtendedCompetition['status'], string> = {
  upcoming: 'Upcoming',
  active: 'Active',
  completed: 'Completed',
};

const METRIC_LABEL: Record<ExtendedCompetition['metricType'], string> = {
  tokens: 'Total Tokens',
  revenue_usd: 'Gross Revenue (USD)',
  stream_hours: 'Streaming Hours',
  consistent_shifts: 'Consistent Shifts',
};

function money(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function fmtValue(value: number, metricType: ExtendedCompetition['metricType']): string {
  if (metricType === 'revenue_usd') return money(value);
  if (metricType === 'stream_hours') return `${value.toLocaleString('en-US', { maximumFractionDigits: 1 })} hrs`;
  if (metricType === 'consistent_shifts') return `${Math.round(value).toLocaleString('en-US')} shifts`;
  return Math.round(value).toLocaleString('en-US');
}

function fmtTarget(target: number | null, metricType?: ExtendedCompetition['metricType']): string {
  if (target === null || !Number.isFinite(target)) return '—';
  if (!metricType) return target.toLocaleString('en-US');
  return fmtValue(target, metricType);
}

/* Resolves a leaderboard participant to a display name — models from the
   creators table, team members from team onboarding. */
function participantName(participantId: string): string {
  const id = safeTrim(participantId);
  const teamRow = readTable<Record<string, unknown>>('team_onboarding')
    .map((entry) => safeObj(entry))
    .find((entry) => safeTrim(entry.id) === id);
  if (teamRow) return safeTrim(teamRow.fullName) || 'Team member';
  const creatorRow = readTable<Record<string, unknown>>('creators')
    .map((entry) => safeObj(entry))
    .find((entry) => safeTrim(entry.id) === id);
  if (creatorRow) {
    return (
      safeTrim(creatorRow.display_name) ||
      safeTrim(creatorRow.name) ||
      safeTrim(creatorRow.stage_name) ||
      'Model'
    );
  }
  return 'Participant';
}

function StatusPill({ status }: { status: ExtendedCompetition['status'] }) {
  const isActive = status === 'active';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
        isActive
          ? 'border-[#FF1493]/40 bg-[#FF1493]/10 text-[#FF1493]'
          : 'border-white/15 bg-white/5 text-[#888888]'
      }`}
    >
      {isActive ? <Clock size={12} /> : <CalendarDays size={12} />}
      {STATUS_LABEL[status]}
    </span>
  );
}

function EmptyState({ icon: Icon, text }: { icon: typeof Trophy; text: string }) {
  return (
    <div className="flex min-h-[150px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#0A0A0A] p-8 text-center">
      <Icon size={25} className="text-[#FF1493]" />
      <p className="mt-3 text-base leading-relaxed text-[#888888]">{text}</p>
    </div>
  );
}

function SummaryTile({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className={`rounded-2xl border p-4 ${accent ? 'border-[#FF1493]/40 bg-[#FF1493]/5' : 'border-white/10 bg-[#0A0A0A]'}`}>
      <p className="text-xs text-[#888888]">{label}</p>
      <p className={`mt-1 text-xl font-bold ${accent ? 'text-[#FF1493]' : 'text-white'}`}>{value}</p>
    </div>
  );
}

/* ---------- live data hook (same sync pattern as the Model portal) ---------- */

function useTeamCompetitionData(memberId: string) {
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const unsubscribe = subscribe(reload);
    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key.startsWith('minicookies_')) reload();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', reload);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);

  return useMemo(() => {
    void tick;
    return loadTeamCompetitions(memberId);
  }, [memberId, tick]);
}

/* ---------- one competition card ---------- */

function EntryForm({
  memberId,
  competition,
  onSaved,
}: {
  memberId: string;
  competition: ExtendedCompetition;
  onSaved: () => void;
}) {
  const [note, setNote] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    const parsed = value.trim() === '' ? null : Number(value);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0)) {
      setError('Enter a valid number (or leave it empty).');
      return;
    }
    if (note.trim() === '' && parsed === null) {
      setError('Add a note or a progress number first.');
      return;
    }
    if (!saveTeamEntry(memberId, competition.id, note, parsed)) {
      setError('Storage may be full. This entry could not be saved.');
      return;
    }
    setNote('');
    setValue('');
    setError('');
    onSaved();
  };

  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-[#111111] p-4">
      <p className="text-sm font-semibold text-white">Log your entry / progress note</p>
      <textarea
        rows={2}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="How is it going? Any blockers or wins to report..."
        className="mt-2 w-full resize-none rounded-xl border border-white/10 bg-black/50 p-3 text-base text-white outline-none placeholder:text-[#555555] focus:border-[#FF1493]"
      />
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="min-w-[160px] flex-1">
          <span className="mb-1.5 block text-xs text-[#888888]">
            Progress ({METRIC_LABEL[competition.metricType]})
          </span>
          <input
            type="number"
            min="0"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="e.g. 1200"
            className="min-h-[48px] w-full rounded-xl border border-white/10 bg-black/50 px-3 text-base text-white outline-none placeholder:text-[#555555] focus:border-[#FF1493]"
          />
        </label>
        <button
          onClick={submit}
          className="flex min-h-[48px] items-center gap-2 rounded-xl bg-[#FF1493] px-4 text-sm font-bold text-black transition-opacity hover:opacity-90"
        >
          <Send size={15} /> Submit Entry
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
    </div>
  );
}

function Leaderboard({
  competition,
  memberId,
}: {
  competition: ExtendedCompetition;
  memberId: string;
}) {
  const board: TeamLeaderboardRow[] = leaderboardFor(competition);
  if (board.length === 0) {
    return (
      <p className="mt-4 flex min-h-[48px] items-center justify-center rounded-xl border border-white/10 bg-[#111111] text-center text-sm text-[#888888]">
        No progress logged yet
      </p>
    );
  }
  return (
    <div className="mt-4 space-y-2">
      {board.slice(0, 5).map((row, index) => {
        const isMe = row.participantId === memberId;
        const target = competition.ruleMode === 'milestone_target' ? competition.targetValue : null;
        const pct = target !== null && target > 0 ? Math.min(100, Math.round((row.value / target) * 100)) : null;
        return (
          <div
            key={row.participantId}
            className={`rounded-xl border p-3 ${isMe ? 'border-[#FF1493]/50 bg-[#FF1493]/5' : 'border-white/10 bg-[#111111]'}`}
          >
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    index === 0 ? 'bg-[#FF1493] text-black' : 'bg-white/10 text-[#888888]'
                  }`}
                >
                  {index + 1}
                </span>
                <span className={`truncate font-semibold ${isMe ? 'text-[#FF1493]' : 'text-white'}`}>
                  {participantName(row.participantId)}
                  {isMe ? ' (you)' : ''}
                </span>
              </span>
              <span className="shrink-0 font-bold text-white">{fmtValue(row.value, competition.metricType)}</span>
            </div>
            {pct !== null && (
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-[#FF1493] transition-all duration-500" style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        );
      })}
      {board.length > 5 && (
        <p className="text-xs text-[#666666]">Top 5 shown — {board.length} participants total.</p>
      )}
    </div>
  );
}

function CompetitionCard({
  competition,
  memberId,
  entries,
  reload,
}: {
  competition: ExtendedCompetition;
  memberId: string;
  entries: TeamCompetitionEntry[];
  reload: () => void;
}) {
  const isCash = competition.rewardKind === 'cash_bonus';
  const value = progressValueFor(memberId, competition.id);
  const rank = rankOf(memberId, competition);
  const target = competition.ruleMode === 'milestone_target' ? competition.targetValue : null;

  return (
    <article className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-bold text-white">{competition.title}</h2>
        <StatusPill status={competition.status} />
      </div>
      <p className="mt-2 text-sm text-[#888888]">
        {fmtDdMmYyyyTeam(competition.startDateIso)} – {fmtDdMmYyyyTeam(competition.endDateIso)}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-3 py-1 text-xs font-semibold text-sky-300">
          {METRIC_LABEL[competition.metricType]}
        </span>
        <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold text-[#888888]">
          {competition.ruleMode === 'highest_rank'
            ? 'Highest Rank Wins'
            : `Milestone Target · ${fmtTarget(competition.targetValue)}`}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
            isCash ? 'border-[#FF1493]/40 bg-[#FF1493]/10 text-[#FF1493]' : 'border-white/15 bg-white/5 text-[#888888]'
          }`}
        >
          {isCash ? <Wallet size={12} /> : <Gift size={12} />}
          {competition.rewardLabel}
        </span>
        {isCash && competition.rewardCashUsd > 0 && (
          <span className="rounded-full border border-[#FF1493]/40 bg-[#FF1493]/10 px-3 py-1 text-xs font-bold text-[#FF1493]">
            +{money(competition.rewardCashUsd)}
          </span>
        )}
      </div>

      {(competition.status === 'active' || competition.status === 'completed') && <Leaderboard competition={competition} memberId={memberId} />}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-white/10 bg-[#111111] p-3">
          <p className="text-xs text-[#888888]">Your Standing</p>
          <p className="mt-1 text-sm font-semibold text-white">
            {value === null
              ? 'No progress logged'
              : `${fmtValue(value, competition.metricType)}${rank !== null ? ` · Rank ${rank}` : ''}`}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111111] p-3">
          <p className="text-xs text-[#888888]">{target !== null ? 'Milestone Target' : 'Rule'}</p>
          <p className="mt-1 text-sm font-semibold text-white">
            {target !== null ? fmtTarget(target, competition.metricType) : 'Highest rank wins'}
          </p>
        </div>
      </div>

      {entries.length > 0 && (
        <div className="mt-4 border-t border-white/10 pt-3">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#888888]">Your entries</p>
          <div className="mt-2 space-y-2">
            {entries.map((entry) => (
              <div key={entry.id} className="rounded-xl border border-white/10 bg-[#111111] p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="whitespace-pre-wrap text-sm text-white">{entry.note}</p>
                  {entry.value !== null && (
                    <span className="shrink-0 rounded-full border border-[#FF1493]/40 bg-[#FF1493]/10 px-2.5 py-0.5 text-xs font-bold text-[#FF1493]">
                      {fmtValue(entry.value, competition.metricType)}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[#666666]">{fmtDdMmYyyyTeam(entry.created_at.slice(0, 10))}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {competition.allowTeamEntries && competition.status === 'active' && (
        <EntryForm memberId={memberId} competition={competition} onSaved={reload} />
      )}
    </article>
  );
}

/* ---------- gated page ---------- */

function TeamCompetitionsInner() {
  const member = loadActiveTeamMember();
  const memberId = member?.id ?? '';
  const sandbox = memberId !== '' && isSandboxTeamId(memberId);
  const [tab, setTab] = useState<Filter>('Active');
  const [, setTickReload] = useState(0);
  const reload = useCallback(() => setTickReload((t) => t + 1), []);
  const competitions = useTeamCompetitionData(memberId);

  const visible = useMemo(
    () =>
      competitions
        .filter((competition) => competition.status === STATUS_BY_FILTER[tab])
        .sort((a, b) => a.startDateIso.localeCompare(b.startDateIso) || a.title.localeCompare(b.title)),
    [competitions, tab]
  );

  if (!member) {
    return (
      <EmptyState icon={Trophy} text="No team profile found — finish onboarding to see competitions." />
    );
  }

  return (
    <div className="w-full space-y-8">
      <section className="rounded-3xl border border-white/10 bg-[#0A0A0A] p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FF1493] text-black">
            <Trophy size={23} />
          </span>
          <div className="min-w-0">
            <h1 className="text-[25px] font-bold leading-tight text-white">Competitions</h1>
            <p className="mt-2 text-base leading-relaxed text-[#888888]">
              Agency challenges for the team — track the leaderboard, your standing, and log entries when enabled.
            </p>
          </div>
        </div>
        <p className="mt-5 text-sm text-[#666666]">
          {sandbox ? 'Sandbox preview' : safeTrim(member.fullName) || 'Your private team workspace'}
        </p>
      </section>

      <section className="grid grid-cols-2 gap-3">
        <SummaryTile
          label="Active Competitions"
          value={String(competitions.filter((c) => c.status === 'active').length)}
          accent
        />
        <SummaryTile
          label="Entries Logged"
          value={String(
            competitions.reduce((sum, c) => sum + loadTeamEntriesForCompetition(memberId, c.id).length, 0)
          )}
        />
      </section>

      <div className="flex gap-2 overflow-x-auto pb-1">
        {FILTERS.map((filter) => (
          <button
            key={filter}
            onClick={() => setTab(filter)}
            className={`min-h-[48px] shrink-0 rounded-full border px-4 text-sm font-semibold transition-colors ${
              tab === filter
                ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]'
                : 'border-white/10 bg-[#0A0A0A] text-[#888888] hover:text-white'
            }`}
          >
            {filter}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={Trophy}
          text={
            competitions.length === 0
              ? 'No competitions for the team yet — when the agency opens one, it appears here automatically.'
              : `Nothing under ${tab} right now.`
          }
        />
      ) : (
        <div className="space-y-4">
          {visible.map((competition) => (
            <CompetitionCard
              key={competition.id}
              competition={competition}
              memberId={memberId}
              entries={loadTeamEntriesForCompetition(memberId, competition.id)}
              reload={reload}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function TeamCompetitions() {
  return (
    <TeamGate path="/team/competitions">
      <TeamCompetitionsInner />
    </TeamGate>
  );
}
