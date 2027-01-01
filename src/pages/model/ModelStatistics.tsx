import { useEffect, useMemo, useState, Component, type ErrorInfo, type ReactNode } from 'react';
import {
  ArrowLeft,
  Banknote,
  Calendar,
  ChartBar as BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Gift,
  Goal,
  ChartLine as LineChart,
  Pencil,
  Plus,
  ScrollText,
  Trash2,
  Trophy,
  Wallet,
  WalletCards,
  X,
} from 'lucide-react';
import { useModelPortal } from '@/components/ModelPortalProvider';
import { SANDBOX_CREATOR_ID } from '@/lib/creatorStore';
import { platformRosterForModel } from '@/lib/platformStore';
import { loadEarningsDayRows, type EarningsDayRow } from '@/lib/earningsSheet';
import {
  dayRowsToRevenueEntries,
  rowsForModelNames,
  type AggregatedRevenueEntry,
} from '@/lib/earningsAggregate';
import { loadPlatformConfig, type CategoryKey, type PlatformConfig } from '@/lib/statistics';
import {
  PAYOUT_STAGES,
  STAGE_LABELS,
  buildLedger,
  ddMmYyyyToIso,
  isoToDdMmYyyy,
  loadPayouts as loadAdminPayouts,
  periodBadge,
  requestPayout,
  type LedgerRow,
  type Payout,
  type PayoutStage,
} from '@/lib/payouts';
import { subscribe, readTable } from '@/lib/snapshotStore';
import { loadMyAwards, cashBonusSummary } from '@/lib/modelCompetitionsData';
import {
  BONUS_KIND_LABEL,
  addBonusEntry,
  bonusLayerSummary,
  competitionBonusEntries,
  deleteBonusEntry,
  loadBonusEntries,
  setBonusEntryStatus,
  type BonusLedgerEntry,
} from '@/lib/bonusLedger';
import type { CompetitionAward } from '@/lib/competitionsAwards';
import { supabase, type Creator } from '@/lib/supabase';
import { ensureModelBatches } from '@/lib/modelPlatformRegistry';
import { ProofBadges, ProofLightbox } from '@/components/payouts/ProofUploadSlot';
import type { ProofAttachment } from '@/lib/proofScreenshot';
import { loadUnifiedBookings } from '@/lib/modelStreaming';
import { safeTrim } from '@/lib/strings';
import {
  hoursByPlatformDeduped,
  rowInRange,
  thisMonthRange,
  thisWeekRange,
  type EarningsCategoryFilter,
  type EarningsDateRange,
} from '@/lib/earningsView';
import {
  formatCurrency,
  loadGoals,
  loadNotes,
  loadPayoutMethod,
  newId,
  saveGoals,
  saveNotes,
  type GoalType,
  type PersonalGoal,
  type StatisticsCategory,
  type StatisticsNote,
  type StatisticsNoteCategory,
} from '@/lib/modelStatistics';

const CATEGORY_LABEL: Record<CategoryKey, string> = {
  streaming: 'Streaming App',
  off_platform: 'Off-Platform App',
  subscription: 'Subscription App',
};

const CATEGORY_GROUP: Record<CategoryKey, StatisticsCategory> = {
  streaming: 'Streaming',
  off_platform: 'Off-Platform',
  subscription: 'Subscriptions',
};

interface DisplayPayoutMethod {
  method: string;
  detail: string;
}

export function loadDisplayPayoutMethod(creatorId: string): DisplayPayoutMethod | null {
  const own = loadPayoutMethod(creatorId);
  if (own) return own;
  const rows = readTable<Record<string, unknown>>('payment_configs').map(safeObj);
  const config = rows.find((row) => safeTrim(row.creator_id) === creatorId);
  if (!config) return null;
  const method = safeTrim(config.method);
  if (!method) return null;
  return { method, detail: safeTrim(config.account_details) };
}

function safeObj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

type Panel = 'platforms' | 'payouts' | 'goals' | 'notes' | 'bonuses' | null;

const QUICK_LINKS: Array<{ key: Exclude<Panel, null>; title: string; subtitle: string; icon: typeof BarChart3 }> = [
  { key: 'platforms', title: 'Earnings by Platform', subtitle: 'Periods, splits & live payout stage per platform', icon: BarChart3 },
  { key: 'payouts', title: 'Payout Tracker', subtitle: 'Per-platform payout cards, request & issued history', icon: WalletCards },
  { key: 'goals', title: 'My Goals & Milestones', subtitle: 'Personal income, hour & milestone targets', icon: Goal },
  { key: 'bonuses', title: 'Competition Bonuses', subtitle: 'Won challenge bonuses & their payout status', icon: Trophy },
  { key: 'notes', title: 'Earnings Notes', subtitle: 'Questions or notes about your numbers & payouts', icon: ScrollText },
];

const NOTE_CATEGORIES: StatisticsNoteCategory[] = ['Payout Questions', 'Rate & Split Notes', 'General Notes'];
const GOAL_TYPES: GoalType[] = ['Monthly Net Goal', 'Weekly Stream Hours Goal', 'Custom Savings Goal'];

export default function ModelStatistics() {
  return (
    <StatisticsErrorBoundary>
      <ModelStatisticsInner />
    </StatisticsErrorBoundary>
  );
}

function ModelStatisticsInner() {
  const { creatorId } = useModelPortal();
  const effectiveCreatorId = creatorId ?? SANDBOX_CREATOR_ID;

  const [panel, setPanel] = useState<Panel>(null);
  const [creators, setCreators] = useState<Creator[]>([]);
  const [payoutRows, setPayoutRows] = useState<Payout[]>([]);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>({ streaming: [], off_platform: [], subscription: [] });
  const [bookings, setBookings] = useState<ReturnType<typeof loadUnifiedBookings>>([]);
  const [goals, setGoals] = useState<PersonalGoal[]>([]);
  const [notes, setNotes] = useState<StatisticsNote[]>([]);
  const [awards, setAwards] = useState<CompetitionAward[]>([]);
  const [bonusRows, setBonusRows] = useState<BonusLedgerEntry[]>([]);
  const [payoutMethod, setPayoutMethod] = useState<DisplayPayoutMethod | null>(null);
  const [storageError, setStorageError] = useState('');

  const reloadLocal = (id: string) => {
    setBookings(loadUnifiedBookings(id));
    setGoals(loadGoals(id));
    setNotes(loadNotes(id));
    setAwards(loadMyAwards(id));
    setBonusRows(loadBonusEntries(id));
    setPayoutMethod(loadDisplayPayoutMethod(id));
  };

  /* One shared day-row binding: the same local A–AN store the admin
     /statistics and /payouts pages read, scoped to the active model by the
     display name / handle the CSV importer writes. KPIs, charts and the
     ledger all derive from this single source. */
  const dayEntriesFor = (creatorList: Creator[]): AggregatedRevenueEntry[] => {
    const me = creatorList.find((c) => c.id === effectiveCreatorId);
    const names = [safeTrim(me?.display_name), safeTrim(me?.handle)].filter(Boolean);
    const rows = rowsForModelNames(loadEarningsDayRows(), names.length > 0 ? names : [effectiveCreatorId]);
    return dayRowsToRevenueEntries(rows);
  };

  const loadRemote = async () => {
    const [creatorsRes, payoutRows, config] = await Promise.all([
      supabase.from('creators').select('*'),
      loadAdminPayouts(),
      loadPlatformConfig(),
    ]);
    const data = Array.isArray(creatorsRes.data) ? (creatorsRes.data as Creator[]) : [];
    /* Create-on-demand: platforms with earnings or an assigned custom slot get
       a persistent unrequested batch the first time this model is viewed, so
       their tracker cards survive archive + reload on the same key the admin
       Issues Payments against. */
    await ensureModelBatches(effectiveCreatorId, payoutRows, dayEntriesFor(data));
    const refreshed = await loadAdminPayouts();
    setCreators(data);
    setPayoutRows(refreshed);
    setPlatformConfig(config);
  };

  useEffect(() => {
    let cancelled = false;
    let loadQueued = false;
    let loadRunning = false;

    /* Coalesced reload: overlapping notifications collapse into one follow-up
       run, so a burst of snapshot writes can never stack concurrent loads or
       re-enter batch creation. */
    const runLoadRemote = async () => {
      if (loadRunning) {
        loadQueued = true;
        return;
      }
      loadRunning = true;
      try {
        await loadRemote();
      } finally {
        loadRunning = false;
      }
      if (loadQueued && !cancelled) {
        loadQueued = false;
        await runLoadRemote();
      }
    };

    (async () => {
      await runLoadRemote();
      if (!cancelled) reloadLocal(effectiveCreatorId);
    })();
    /* Snapshot writes made through this page's own handlers already updated
       the affected state directly — the subscription only mirrors writes made
       elsewhere (admin portal, other tabs) and never re-runs batch creation,
       which would feed a write→notify→write loop. */
    const unsubscribe = subscribe(() => {
      reloadLocal(effectiveCreatorId);
    });
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith('minicookies_')) {
        reloadLocal(effectiveCreatorId);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveCreatorId]);

  /* Day-row derived entries for the active model — the same aggregation the
     admin statistics view consumes, so KPIs and charts can never drift. */
  const modelEntries = useMemo(() => dayEntriesFor(creators), [creators, effectiveCreatorId]);

  /* The model's raw A–AN day rows (scoped by display name / handle) — the
     Working Hours tile reads their Total Hours Streamed column directly,
     since per-platform hours overlap on simulcast and are never summed. */
  const modelDayRows = useMemo(() => {
    const me = creators.find((c) => c.id === effectiveCreatorId);
    const names = [safeTrim(me?.display_name), safeTrim(me?.handle)].filter(Boolean);
    return rowsForModelNames(loadEarningsDayRows(), names.length > 0 ? names : [effectiveCreatorId]);
  }, [creators, effectiveCreatorId]);

  const ledger = useMemo(
    () =>
      buildLedger({
        creators,
        entries: modelEntries,
        payouts: payoutRows,
        modelKey: effectiveCreatorId,
        platforms: [],
        config: platformConfig,
        includeEmptySlots: true,
      }),
    [creators, modelEntries, payoutRows, platformConfig, effectiveCreatorId]
  );

  /* Booking hours and CSV-logged hours are deduplicated per platform and
     date (the larger source counts once), and same-date bookings merge into
     a wall-clock union so simulcast blocks never stack — the single source
     for both the total and the per-platform split. */
  const hoursByPlatform = useMemo(
    () => hoursByPlatformDeduped(bookings, modelEntries, null),
    [bookings, modelEntries]
  );
  const totalHours = useMemo(
    () => [...hoursByPlatform.values()].reduce((sum, hours) => sum + hours, 0),
    [hoursByPlatform]
  );

  /* Landing cards read the same day-row-derived platform cards as the
     Earnings by Platform view (no filter), so both never drift apart. */
  const summary = useMemo(() => {
    const cards = scopedPlatformCards(modelEntries, null, 'All');
    return {
      net: round2(cards.reduce((sum, card) => sum + card.net, 0)),
      hours: round2(cards.reduce((sum, card) => sum + card.hours, 0)),
    };
  }, [modelEntries]);

  /* Separate bonus layer: competition cash awards (read-only mirror of the
     awards ledger) plus locally stored gifts and adjustments. Never mutates
     the base ledger rows above. */
  const bonusEntries = useMemo(
    () => [...competitionBonusEntries(awards), ...bonusRows],
    [awards, bonusRows]
  );

  const saveGoalList = (next: PersonalGoal[]) => {
    if (!saveGoals(effectiveCreatorId, next)) setStorageError('Storage may be full. This goal could not be saved.');
    setGoals(next);
  };
  const saveNoteList = (next: StatisticsNote[]) => {
    if (!saveNotes(effectiveCreatorId, next)) setStorageError('Storage may be full. This note could not be saved.');
    setNotes(next);
  };

  const reloadLedger = async () => {
    await loadRemote();
  };

  if (panel === 'platforms')
    return (
      <EarningsByPlatform ledger={ledger} entries={modelEntries} dayRows={modelDayRows} onBack={() => setPanel(null)} />
    );
  if (panel === 'payouts')
    return (
      <PayoutTracker
        creatorId={effectiveCreatorId}
        ledger={ledger}
        method={payoutMethod}
        bonusEntries={bonusEntries}
        onBonusChanged={() => setBonusRows(loadBonusEntries(effectiveCreatorId))}
        onBack={() => setPanel(null)}
        onLedgerChanged={reloadLedger}
      />
    );
  if (panel === 'goals') return <GoalsView goals={goals} netTotal={summary.net} hours={totalHours} onBack={() => setPanel(null)} onSave={saveGoalList} />;
  if (panel === 'notes') return <NotesView notes={notes} onBack={() => setPanel(null)} onSave={saveNoteList} />;
  if (panel === 'bonuses') return <BonusesView awards={awards} onBack={() => setPanel(null)} onGoPayouts={() => setPanel('payouts')} />;

  return (
    <div className="w-full space-y-8">
      {storageError && (
        <button onClick={() => setStorageError('')} className="flex w-full items-center justify-between rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-left text-sm text-amber-200">
          <span>{storageError}</span>
          <X size={17} />
        </button>
      )}
      <section className="rounded-3xl border border-white/10 bg-[#0A0A0A] p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FF1493] text-black"><LineChart size={23} /></span>
          <div className="min-w-0">
            <h1 className="text-[25px] font-bold leading-tight text-white">Statistics &amp; Earnings</h1>
            <p className="mt-2 text-base leading-relaxed text-[#888888]">Track your earnings, payout status, stream hours, and personal goals — all synced with your agency.</p>
          </div>
        </div>
        <p className="mt-5 text-sm text-[#666666]">{effectiveCreatorId === SANDBOX_CREATOR_ID ? 'Sandbox preview' : 'Your private creator workspace'}</p>
      </section>
      <SummaryCard net={summary.net} hours={summary.hours} onGoPayouts={() => setPanel('payouts')} />
      <section>
        <p className="mb-4 text-xs font-bold uppercase tracking-[0.24em] text-[#888888]">Quick Links</p>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {QUICK_LINKS.map((link) => {
            const Icon = link.icon;
            return (
              <button key={link.key} onClick={() => setPanel(link.key)} className="group flex min-h-[142px] flex-col items-start justify-between rounded-2xl border border-white/10 bg-[#0A0A0A] p-4 text-left transition-all hover:-translate-y-0.5 hover:border-[#FF1493]/60 hover:bg-[#111111] sm:min-h-[154px] sm:p-5">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FF1493] text-black transition-transform group-hover:scale-105"><Icon size={20} /></span>
                <span className="mt-5 block">
                  <span className="block text-base font-bold leading-tight text-white sm:text-[17px]">{link.title}</span>
                  <span className="mt-1 block line-clamp-2 text-sm leading-snug text-[#888888]">{link.subtitle}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function SummaryCard({ net, hours, onGoPayouts }: { net: number; hours: number; onGoPayouts: () => void }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
      <div className="grid grid-cols-2 gap-3">
        <Metric label="My Net Earnings" value={formatCurrency(net)} />
        <Metric label="Hours Streamed" value={`${hours}h`} />
      </div>
      <button onClick={onGoPayouts} className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#FF1493] text-sm font-bold text-black hover:opacity-90">
        Open Payout Tracker <ChevronRight size={17} />
      </button>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#888888]">{label}</p>
      <p className="mt-2 truncate text-xl font-bold text-white sm:text-2xl">{value}</p>
    </div>
  );
}

interface StatisticsErrorBoundaryState {
  error: Error | null;
}

/* Page-level boundary: a render error in any statistics sub-view shows a
   friendly panel here instead of falling through to the global boundary and
   its Reload button (which made the preview look like it was auto-reloading). */
class StatisticsErrorBoundary extends Component<{ children: ReactNode }, StatisticsErrorBoundaryState> {
  state: StatisticsErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): StatisticsErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Statistics view error', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="w-full space-y-4 rounded-3xl border border-white/10 bg-[#0A0A0A] p-8 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FF1493] text-black"><LineChart size={23} /></span>
          <h1 className="text-[22px] font-bold text-white">Statistics could not be displayed</h1>
          <p className="mx-auto max-w-md text-base leading-relaxed text-[#888888]">Something in your earnings data confused this view. Your records are safe — the page itself just hit an error showing them.</p>
          <button onClick={() => this.setState({ error: null })} className="mx-auto flex min-h-[50px] items-center justify-center rounded-xl bg-[#FF1493] px-6 text-sm font-bold text-black hover:opacity-90">
            Try Again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function SubViewShell({ title, subtitle, onBack, children, action }: { title: string; subtitle: string; onBack: () => void; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="w-full space-y-6">
      <button onClick={onBack} className="flex min-h-[48px] items-center gap-2 rounded-xl px-1 text-base font-semibold text-[#FF1493] transition-colors hover:text-white">
        <ArrowLeft size={20} /> Back to Statistics &amp; Earnings
      </button>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[25px] font-bold leading-tight text-white">{title}</h1>
          <p className="mt-2 max-w-2xl text-base leading-relaxed text-[#888888]">{subtitle}</p>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function StagePill({ stage }: { stage: PayoutStage }) {
  const index = PAYOUT_STAGES.indexOf(stage);
  const pillClass =
    stage === 'payment_issued'
      ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
      : stage === 'payout_requested'
        ? 'border-[#FF1493]/30 bg-[#FF1493]/10 text-[#FF1493]'
        : stage === 'ready_for_request'
          ? 'border-sky-400/30 bg-sky-400/10 text-sky-300'
          : stage === 'funds_processing'
            ? 'border-amber-400/30 bg-amber-400/10 text-amber-300'
            : 'border-white/10 bg-black/40 text-[#888888]';
  return <span className={'rounded-full border px-3 py-1 text-xs font-semibold ' + pillClass}>{index + 1}. {STAGE_LABELS[stage]}</span>;
}

/* The model's share of gross, fixed per category: 50/50 on Streaming and
   Subscriptions, 75 agency / 25 model on Off-Platform. Net is always gross
   × the model's share — never derived from admin-locked payout periods. */
const MODEL_SHARE_PCT: Record<CategoryKey, number> = {
  streaming: 50,
  off_platform: 25,
  subscription: 50,
};

interface PlatformCard {
  platform: string;
  category: CategoryKey;
  gross: number;
  net: number;
  splitPct: number;
  hours: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/* Aggregates the model's CSV-imported day-row entries into one card per
   (category, platform) — including dynamic optional platform headers —
   scoped by the category chip and the dd/mm/yyyy date range. Hours are
   counted for Streaming cards only. */
function scopedPlatformCards(
  entries: AggregatedRevenueEntry[],
  range: EarningsDateRange | null,
  active: EarningsCategoryFilter
): PlatformCard[] {
  const fromIso = range ? ddMmYyyyToIso(range.from) : '';
  const toIso = range ? ddMmYyyyToIso(range.to) : '';
  const map = new Map<string, PlatformCard>();
  for (const entry of entries) {
    if (active !== 'All' && entry.source !== active) continue;
    const date = safeTrim(entry.entry_date);
    if (fromIso && toIso && !(date >= fromIso && date <= toIso)) continue;
    const category = entry.source as CategoryKey;
    const platform = safeTrim(entry.platform) || 'Unspecified';
    const key = category + '\u0000' + platform;
    let card = map.get(key);
    if (!card) {
      card = { platform, category, gross: 0, net: 0, splitPct: MODEL_SHARE_PCT[category], hours: 0 };
      map.set(key, card);
    }
    const gross = Number(entry.gross_usd) || 0;
    card.gross += gross;
    card.net += gross * (card.splitPct / 100);
    if (category === 'streaming') card.hours += Number(entry.hours) || 0;
  }
  return [...map.values()]
    .map((card) => ({ ...card, gross: round2(card.gross), net: round2(card.net), hours: round2(card.hours) }))
    .sort((a, b) => b.gross - a.gross || a.platform.localeCompare(b.platform));
}

function EarningsByPlatform({ ledger, entries, dayRows, onBack }: { ledger: LedgerRow[]; entries: AggregatedRevenueEntry[]; dayRows: EarningsDayRow[]; onBack: () => void }) {
  const [active, setActive] = useState<EarningsCategoryFilter>('All');
  const [range, setRange] = useState<EarningsDateRange | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);

  const cards = useMemo(() => scopedPlatformCards(entries, range, active), [entries, range, active]);
  const totals = useMemo(
    () => ({
      gross: round2(cards.reduce((sum, card) => sum + card.gross, 0)),
      net: round2(cards.reduce((sum, card) => sum + card.net, 0)),
      hours: round2(cards.reduce((sum, card) => sum + card.hours, 0)),
    }),
    [cards]
  );
  /* Paid out follows the active category chip and date range too, counting
     every issued batch (incl. archived history) whose locked period overlaps
     the selected range. */
  const paidOut = useMemo(
    () =>
      round2(
        ledger
          .filter((row) => row.stage === 'payment_issued')
          .filter((row) => (active === 'All' ? true : row.category === active))
          .filter((row) => rowInRange(row, range))
          .reduce((sum, row) => sum + row.net, 0)
      ),
    [ledger, active, range]
  );

  /* Working Hours: the sheet's Total Hours Streamed column for the active
     model and date range — the authoritative hours figure, never summed
     from per-platform hours (they overlap on simulcast). Category chips
     don't apply: each Day row carries the day's total across platforms. */
  const workingHours = useMemo(() => {
    const fromIso = range ? ddMmYyyyToIso(range.from) : '';
    const toIso = range ? ddMmYyyyToIso(range.to) : '';
    return round2(
      dayRows
        .filter((row) => !fromIso || !toIso || (row.earning_date >= fromIso && row.earning_date <= toIso))
        .reduce((sum, row) => sum + (Number(row.total_hours_streamed) || 0), 0)
    );
  }, [dayRows, range]);

  const groups: CategoryKey[] = ['streaming', 'off_platform', 'subscription'];
  const rangeLabel = range ? `${range.from} – ${range.to}` : 'All Time';
  return (
    <SubViewShell title="Earnings by Platform" subtitle="Gross revenue, your commission split, net share, and the live payout stage for every platform you earn on." onBack={onBack}>
      <div className="relative">
        <Tabs
          items={[{ key: 'All', label: 'All Platforms' }, ...groups.map((key) => ({ key, label: CATEGORY_GROUP[key] }))]}
          active={active}
          onChange={(value) => setActive(value as EarningsCategoryFilter)}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={() => setPickerOpen((open) => !open)}
            className={`flex min-h-[48px] items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors ${range ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]' : 'border-white/10 bg-[#0A0A0A] text-[#888888] hover:text-white'}`}
          >
            <Calendar size={17} />
            {rangeLabel}
          </button>
          {pickerOpen && (
            <RangeCalendarPopover
              initial={range}
              onApply={(next) => {
                setRange(next);
                setPickerOpen(false);
              }}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3">
        <SummaryTile label="Gross Revenue" value={formatCurrency(totals.gross)} />
        <SummaryTile label="Net Model Share" value={formatCurrency(totals.net)} accent />
        <SummaryTile label="Multi-Stream Hours" value={`${totals.hours}h`} />
        <SummaryTile label="Working Hours" value={`${workingHours}h`} />
        <SummaryTile label="Total Paid Out Till Now" value={formatCurrency(paidOut)} green />
      </section>

      <div className="space-y-6">
        {groups.map((group) => {
          const rows = cards.filter((card) => card.category === group);
          if (rows.length === 0 && !showEmpty) return null;
          return (
            <section key={group}>
              <h2 className="mb-3 text-lg font-bold text-white">{CATEGORY_GROUP[group]}</h2>
              <div className="space-y-3">
                {rows.length === 0 ? (
                  <EmptyState icon={BarChart3} text={active === 'All' || active === group ? 'No recorded revenue for these platforms yet' : ''} />
                ) : (
                  rows.map((card) => <PlatformLedgerCard key={card.category + card.platform} card={card} />)
                )}
              </div>
            </section>
          );
        })}
        {cards.length === 0 && (
          <label className="flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0A0A0A] text-sm font-semibold text-[#888888] hover:text-white">
            <input type="checkbox" checked={showEmpty} onChange={(event) => setShowEmpty(event.target.checked)} className="h-4 w-4 accent-[#FF1493]" />
            Show empty categories
          </label>
        )}
      </div>
    </SubViewShell>
  );
}

const CATEGORY_DOT: Record<CategoryKey, string> = {
  streaming: 'bg-[#FF1493]',
  off_platform: 'bg-sky-400',
  subscription: 'bg-emerald-400',
};

const CALENDAR_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CALENDAR_DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function RangeCalendarPopover({ initial, onApply, onClose }: { initial: EarningsDateRange | null; onApply: (range: EarningsDateRange | null) => void; onClose: () => void }) {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [from, setFrom] = useState(initial?.from || '');
  const [to, setTo] = useState(initial?.to || '');

  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | null> = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  const isoAt = (day: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const ddmmyyyyAt = (day: number) => isoToDdMmYyyy(isoAt(day));

  const pickDay = (day: number) => {
    const picked = ddmmyyyyAt(day);
    if (!from || (from && to)) {
      setFrom(picked);
      setTo('');
    } else if (ddMmYyyyToIso(picked) < ddMmYyyyToIso(from)) {
      setTo(from);
      setFrom(picked);
    } else {
      setTo(picked);
    }
  };

  const inSelectedSpan = (day: number) => {
    if (!from || !to) return false;
    const iso = isoAt(day);
    return iso >= ddMmYyyyToIso(from) && iso <= ddMmYyyyToIso(to);
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(year, month + delta, 1);
    setMonth(next.getMonth());
    setYear(next.getFullYear());
  };

  return (
    <div className="absolute left-0 top-full z-30 mt-2 w-[320px] rounded-2xl border border-white/10 bg-[#111111] p-4 shadow-2xl shadow-black/60 sm:w-[360px]">
      <div className="flex items-center justify-between">
        <button onClick={() => shiftMonth(-1)} className="flex h-10 w-10 items-center justify-center rounded-xl text-[#888888] hover:bg-black/40 hover:text-white" aria-label="Previous month"><ChevronLeft size={18} /></button>
        <p className="text-sm font-bold text-white">{CALENDAR_MONTHS[month]} {year}</p>
        <button onClick={() => shiftMonth(1)} className="flex h-10 w-10 items-center justify-center rounded-xl text-[#888888] hover:bg-black/40 hover:text-white" aria-label="Next month"><ChevronRight size={18} /></button>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1 text-center">
        {CALENDAR_DAYS.map((day) => (
          <span key={day} className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#666666]">{day}</span>
        ))}
        {cells.map((day, index) =>
          day === null ? (
            <span key={`empty-${index}`} />
          ) : (
            <button
              key={day}
              onClick={() => pickDay(day)}
              className={`h-9 rounded-lg text-sm font-semibold transition-colors ${
                (from === ddmmyyyyAt(day) || to === ddmmyyyyAt(day))
                  ? 'bg-[#FF1493] text-black'
                  : inSelectedSpan(day)
                    ? 'bg-[#FF1493]/15 text-[#FF1493]'
                    : 'text-white hover:bg-black/40'
              }`}
            >
              {day}
            </button>
          )
        )}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#888888]">From</p>
          <p className="mt-1 min-h-[44px] rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm font-bold text-white">{from || 'dd/mm/yyyy'}</p>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#888888]">To</p>
          <p className="mt-1 min-h-[44px] rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm font-bold text-white">{to || 'dd/mm/yyyy'}</p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={() => onApply(thisWeekRange())} className="min-h-[44px] rounded-xl border border-white/10 bg-black/40 text-xs font-semibold text-[#888888] hover:text-white">This Week</button>
        <button onClick={() => onApply(thisMonthRange())} className="min-h-[44px] rounded-xl border border-white/10 bg-black/40 text-xs font-semibold text-[#888888] hover:text-white">This Month</button>
        <button onClick={() => onApply(null)} className="min-h-[44px] rounded-xl border border-white/10 bg-black/40 text-xs font-semibold text-[#888888] hover:text-white">All Time</button>
        <button onClick={() => { setFrom(''); setTo(''); onApply(null); }} className="min-h-[44px] rounded-xl border border-white/10 bg-black/40 text-xs font-semibold text-[#888888] hover:text-white">Clear</button>
      </div>
      <button
        onClick={() => onApply(from && to ? { from, to } : null)}
        disabled={!from || !to}
        className="mt-3 flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#FF1493] text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        Apply Range
      </button>
    </div>
  );
}

/* Separate add-on layer over the base payout ledger: competition cash
   bonuses (read-only, derived from the awards ledger) plus locally stored
   gifts and adjustments. Adding, settling, or deleting entries here never
   touches the platform payout batches above. */
function BonusLayerSection({ creatorId, bonusEntries, onChanged }: { creatorId: string; bonusEntries: BonusLedgerEntry[]; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<'gift' | 'adjustment'>('gift');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState('');

  const totals = bonusLayerSummary(bonusEntries);

  const save = () => {
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount === 0) {
      setError('Enter an amount other than zero.');
      return;
    }
    if (!date) {
      setError('Pick a date.');
      return;
    }
    const saved = addBonusEntry(creatorId, {
      kind,
      title: title.trim(),
      amountUsd: numericAmount,
      date,
    });
    if (!saved) {
      setError('This entry could not be saved. Please try again.');
      return;
    }
    setError('');
    setTitle('');
    setAmount('');
    setDate('');
    setAdding(false);
    onChanged();
  };

  const toggleStatus = (entry: BonusLedgerEntry) => {
    setBonusEntryStatus(entry.id, entry.status === 'paid' ? 'pending' : 'paid');
    onChanged();
  };

  const remove = (entry: BonusLedgerEntry) => {
    deleteBonusEntry(entry.id);
    onChanged();
  };

  return (
    <section className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-white"><Trophy size={17} className="text-[#FF1493]" /> Bonuses, Gifts &amp; Adjustments</h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-[#888888]">A separate layer added on top of your platform payouts. Competition bonuses, agency gifts, and adjustments never change the platform batch totals above.</p>
        </div>
        <button onClick={() => setAdding((value) => !value)} className="flex min-h-[48px] items-center gap-2 rounded-xl bg-[#FF1493] px-4 text-sm font-bold text-black hover:opacity-90">
          <Plus size={17} /> {adding ? 'Close' : 'Add Entry'}
        </button>
      </div>

      <div className="mt-5 grid grid-cols-3 gap-3">
        <SummaryTile label="Layer Pending" value={formatCurrency(totals.pending)} />
        <SummaryTile label="Layer Paid" value={formatCurrency(totals.paid)} />
        <SummaryTile label="Layer Total" value={formatCurrency(totals.total)} accent />
      </div>

      {adding && (
        <div className="mt-5 rounded-2xl border border-white/10 bg-[#111111] p-4">
          <SelectField
            label="Entry type"
            value={BONUS_KIND_LABEL[kind]}
            options={['Gift', 'Adjustment']}
            onChange={(value) => setKind(value === 'Adjustment' ? 'adjustment' : 'gift')}
          />
          <Field label="Title" value={title} onChange={setTitle} placeholder="Example: Holiday gift, rate correction" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (USD)" value={amount} onChange={setAmount} placeholder="Example: 150" type="number" />
            <label className="mt-4 block text-sm font-semibold text-white">
              Date
              <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="mt-2 min-h-[50px] w-full rounded-xl border border-white/10 bg-[#111111] px-3 text-base font-normal text-white outline-none focus:border-[#FF1493]" />
            </label>
          </div>
          {error && <p className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</p>}
          <button onClick={save} disabled={!amount || !date} className="mt-4 min-h-[50px] rounded-xl bg-[#FF1493] px-5 text-sm font-bold text-black disabled:opacity-40">Save Entry</button>
        </div>
      )}

      {bonusEntries.length === 0 ? (
        <div className="mt-5">
          <EmptyState icon={Trophy} text="Nothing on this layer yet — competition bonuses, gifts, and adjustments appear here" />
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {bonusEntries.map((entry) => (
            <article key={entry.id} className="rounded-2xl border border-white/10 bg-[#111111] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 rounded-full border border-[#FF1493]/30 bg-[#FF1493]/10 px-2.5 py-1 text-xs font-semibold text-[#FF1493]">
                      {entry.kind === 'competition' ? <Trophy size={12} /> : <Gift size={12} />}
                      {BONUS_KIND_LABEL[entry.kind]}
                    </span>
                    <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${entry.status === 'paid' ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-amber-400/30 bg-amber-400/10 text-amber-300'}`}>
                      {entry.status === 'paid' ? 'Paid' : 'Pending'}
                    </span>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-white">{entry.title}</h3>
                  <p className="mt-1 text-sm text-[#888888]">{isoToDdMmYyyy(entry.date) || '—'}</p>
                </div>
                <p className="text-lg font-bold text-[#FF1493]">+{formatCurrency(entry.amountUsd)}</p>
              </div>
              {entry.kind !== 'competition' && (
                <div className="mt-3 flex gap-2">
                  <button onClick={() => toggleStatus(entry)} className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0A0A0A] text-sm font-semibold text-[#888888] transition-colors hover:text-white">
                    <Check size={16} /> {entry.status === 'paid' ? 'Mark Pending' : 'Mark Paid'}
                  </button>
                  <button onClick={() => remove(entry)} className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0A0A0A] px-4 text-sm font-semibold text-[#888888] transition-colors hover:text-red-300" aria-label="Delete entry">
                    <Trash2 size={16} /> Delete
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <p className="mt-5 text-sm leading-relaxed text-[#666666]">Entries on this layer are settled separately from your platform payouts and are added on top of them in your overall earnings.</p>
    </section>
  );
}

function PlatformLedgerCard({ card }: { card: PlatformCard }) {
  return (
    <article className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
      <div>
        <h3 className="text-base font-bold text-white">{card.platform}</h3>
        <p className="mt-1 text-xs font-semibold uppercase tracking-[0.12em] text-[#888888]">{CATEGORY_LABEL[card.category]}</p>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Figure label="Gross Revenue" value={formatCurrency(card.gross)} />
        <Figure label="Commission Split" value={`${card.splitPct.toFixed(0)}%`} />
        <Figure label="Net Model Share" value={formatCurrency(card.net)} accent />
        {card.category === 'streaming' && <Figure label="Hours Streamed" value={`${card.hours}h`} />}
      </div>
    </article>
  );
}

function Figure({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#666666]">{label}</p>
      <p className={'mt-1 text-lg font-bold ' + (accent ? 'text-[#FF1493]' : 'text-white')}>{value}</p>
    </div>
  );
}

function Tabs({ items, active, onChange }: { items: Array<{ key: string; label: string }>; active: string; onChange: (key: string) => void }) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {items.map((item) => (
        <button key={item.key} onClick={() => onChange(item.key)} className={`min-h-[48px] shrink-0 rounded-full border px-4 text-sm font-semibold transition-colors ${active === item.key ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]' : 'border-white/10 bg-[#0A0A0A] text-[#888888] hover:text-white'}`}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

const READY_STAGE: PayoutStage = 'ready_for_request';

function PayoutTracker({ creatorId, ledger, method, bonusEntries, onBonusChanged, onBack, onLedgerChanged }: { creatorId: string; ledger: LedgerRow[]; method: DisplayPayoutMethod | null; bonusEntries: BonusLedgerEntry[]; onBonusChanged: () => void; onBack: () => void; onLedgerChanged: () => void }) {
  const [requestingPlatform, setRequestingPlatform] = useState('');
  const [requestError, setRequestError] = useState('');

  const readyNet = ledger.filter((row) => row.stage === READY_STAGE).reduce((total, row) => total + row.net, 0);
  const processingNet = ledger
    .filter((row) => row.stage === 'unrequested' || row.stage === 'funds_processing' || row.stage === 'payout_requested')
    .reduce((total, row) => total + row.net, 0);
  /* Lifetime issued figure counts archived batches too, so nothing disappears
     from accounting once the agency archives a payout. */
  const issuedNet = ledger.filter((row) => row.stage === 'payment_issued').reduce((total, row) => total + row.net, 0);
  const activeRows = ledger.filter((row) => !row.archived);

  const handleRequest = async (platform: string) => {
    setRequestError('');
    setRequestingPlatform(platform);
    const saved = await requestPayout(creatorId, platform);
    setRequestingPlatform('');
    if (saved) {
      onLedgerChanged();
    } else {
      setRequestError('The payout request could not be saved. Please try again.');
    }
  };

  /* Issuing archives a batch immediately, so the issued history reads the
     archived copies too — otherwise every paid payout would vanish here. */
  const issuedRows = ledger
    .filter((row) => row.stage === 'payment_issued')
    .sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || ''));

  const archivedRows = ledger
    .filter((row) => row.archived)
    .sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || ''));

  const [lightbox, setLightbox] = useState<{ attachment: ProofAttachment; title: string } | null>(null);
  const proofBadges = (row: LedgerRow) => (
    <ProofBadges
      payment={row.proofPaymentScreenshot}
      transaction={row.proofTransactionScreenshot}
      onOpen={(attachment, title) => setLightbox({ attachment, title })}
    />
  );

  return (
    <SubViewShell title="Payout Tracker" subtitle="Every platform payout follows five simple stages — request your money the moment it is ready." onBack={onBack}>
      {requestError && (
        <p className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{requestError}</p>
      )}
      <div className="grid grid-cols-3 gap-3">
        <SummaryTile label="Ready to Request" value={formatCurrency(readyNet)} accent />
        <SummaryTile label="Processing / Unrequested" value={formatCurrency(processingNet)} />
        <SummaryTile label="Total Issued" value={formatCurrency(issuedNet)} />
      </div>

      <BonusLayerSection creatorId={creatorId} bonusEntries={bonusEntries} onChanged={onBonusChanged} />

      <section className="space-y-6">
        {activeRows.length === 0 ? (
          <EmptyState icon={WalletCards} text="No payout batches yet — batches appear once your agency records revenue for you" />
        ) : (
          /* Every resolved platform renders inside its category subsection with
             identical card layout and actions — defaults and custom/additional
             platforms alike. */
          (['streaming', 'off_platform', 'subscription'] as CategoryKey[]).map((group) => {
            const rows = activeRows.filter((row) => row.category === group);
            if (rows.length === 0) return null;
            return (
              <div key={group}>
                <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-white">
                  <span className={`h-2 w-2 rounded-full ${CATEGORY_DOT[group]}`} />
                  {CATEGORY_GROUP[group]} Platforms
                  <span className="rounded-full border border-white/10 bg-[#111111] px-2 py-0.5 text-xs font-semibold text-[#888888]">{rows.length}</span>
                </h2>
                <div className="space-y-4">
                  {rows.map((row) => (
                    <PayoutBatchCard
                      key={row.platform + row.payoutId}
                      row={row}
                      requesting={requestingPlatform === row.platform}
                      onRequest={() => handleRequest(row.platform)}
                    />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </section>

      <section className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FF1493]/15 text-[#FF1493]"><Banknote size={19} /></span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#888888]">Saved payout method</p>
            <p className="mt-1 text-base font-bold text-white">{method ? method.method : 'No payout method added yet'}</p>
            {method?.detail && <p className="mt-1 break-words text-sm text-[#888888]">{method.detail}</p>}
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-white">Issued Payouts</h2>
        {issuedRows.length === 0 ? (
          <EmptyState icon={WalletCards} text="No payouts issued yet" />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-white/10">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 bg-[#111111]">
                  {['Platform', 'Period', 'Gross', 'Net Amount Paid', 'Requested', 'Issued', 'Payment Method', 'Receipt ID', 'Proof'].map((header) => (
                    <th key={header} className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.12em] text-[#888888]">{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {issuedRows.map((row) => (
                  <tr key={row.platform + row.payoutId} className="border-b border-white/5 last:border-0">
                    <td className="px-4 py-3 font-bold text-white">{row.platform}</td>
                    <td className="px-4 py-3 text-[#888888]">{periodBadge(row) || 'Select Dates'}</td>
                    <td className="px-4 py-3 text-white">{formatCurrency(row.gross)}</td>
                    <td className="px-4 py-3 font-bold text-[#FF1493]">{formatCurrency(row.net)}</td>
                    <td className="px-4 py-3 text-[#888888]">{row.requestedAt || '—'}</td>
                    <td className="px-4 py-3 text-[#888888]">{row.issuedAt || '—'}</td>
                    <td className="px-4 py-3 text-[#888888]">{method ? method.method : '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs text-[#888888]">{row.receiptId || '—'}</td>
                    <td className="px-4 py-3">{proofBadges(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-white">Archived Payouts</h2>
          <span className="rounded-full border border-white/10 bg-[#111111] px-3 py-1 text-xs font-semibold text-[#888888]">
            {archivedRows.length} archived
          </span>
        </div>
        <p className="mb-3 text-sm leading-relaxed text-[#666666]">Payouts your agency has closed and archived. They stay here for your records and still count toward your lifetime totals.</p>
        {archivedRows.length === 0 ? (
          <EmptyState icon={WalletCards} text="No archived payouts yet" />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-white/10">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 bg-[#111111]">
                  {['Platform', 'Period', 'Gross', 'Split', 'Net Amount', 'Requested', 'Issued', 'Payment Method', 'Receipt ID', 'Proof', 'Status'].map((header) => (
                    <th key={header} className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.12em] text-[#888888]">{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {archivedRows.map((row) => (
                  <tr key={row.platform + row.payoutId} className="border-b border-white/5 last:border-0">
                    <td className="px-4 py-3 font-bold text-white">{row.platform}</td>
                    <td className="px-4 py-3 text-[#888888]">{periodBadge(row) || 'Select Dates'}</td>
                    <td className="px-4 py-3 text-white">{formatCurrency(row.gross)}</td>
                    <td className="px-4 py-3 text-[#888888]">{row.modelSplitPct.toFixed(1)}%</td>
                    <td className="px-4 py-3 font-bold text-[#FF1493]">{formatCurrency(row.net)}</td>
                    <td className="px-4 py-3 text-[#888888]">{row.requestedAt || '—'}</td>
                    <td className="px-4 py-3 text-[#888888]">{row.issuedAt || '—'}</td>
                    <td className="px-4 py-3 text-[#888888]">{method ? method.method : '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs text-[#888888]">{row.receiptId || '—'}</td>
                    <td className="px-4 py-3">{proofBadges(row)}</td>
                    <td className="px-4 py-3">
                      <span className="rounded-full border border-white/10 bg-black/40 px-3 py-1 text-xs font-semibold text-[#888888]">Archived</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {lightbox && (
        <ProofLightbox
          attachment={lightbox.attachment}
          title={lightbox.title}
          onClose={() => setLightbox(null)}
        />
      )}
    </SubViewShell>
  );
}

function SummaryTile({ label, value, accent, green }: { label: string; value: string; accent?: boolean; green?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl border border-white/10 bg-[#0A0A0A] p-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#888888]">{label}</p>
      <p className={'mt-2 truncate text-lg font-bold sm:text-xl ' + (green ? 'text-[#25D366]' : accent ? 'text-[#FF1493]' : 'text-white')}>{value}</p>
    </div>
  );
}

function PayoutBatchCard({ row, requesting, onRequest }: { row: LedgerRow; requesting: boolean; onRequest: () => void }) {
  const currentIndex = Math.max(PAYOUT_STAGES.indexOf(row.stage), 0);
  const agencyKeep = Math.max(0, 100 - row.modelSplitPct);
  return (
    <article className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-white">{row.platform} <span className="text-sm font-semibold text-[#888888]">· {CATEGORY_LABEL[row.category]}</span></h3>
          <p className="mt-1 text-sm font-semibold text-[#888888]">Payout Period: <span className="font-bold text-white">{periodBadge(row) || 'Select Dates'}</span></p>
        </div>
        <StagePill stage={row.stage} />
      </div>

      <div className="mt-5 space-y-2 rounded-xl border border-white/10 bg-[#111111] p-4">
        <div className="flex items-center justify-between gap-4 text-sm">
          <span className="text-[#888888]">Gross</span>
          <span className="font-bold text-white">{formatCurrency(row.gross)}</span>
        </div>
        <div className="flex items-center justify-between gap-4 text-sm">
          <span className="text-[#888888]">Your Split ({row.modelSplitPct.toFixed(1)}%)</span>
          <span className="font-bold text-white">{formatCurrency(row.net)}</span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-2">
          <span className="text-sm font-bold text-white">Net Payout You Will Receive</span>
          <span className="text-lg font-bold text-[#FF1493]">{formatCurrency(row.net)}</span>
        </div>
        {agencyKeep > 0 && <p className="text-xs text-[#666666]">Agency commission ({agencyKeep.toFixed(1)}%) is deducted before your net payout.</p>}
      </div>

      <div className="mt-5 grid grid-cols-5 gap-2">
        {PAYOUT_STAGES.map((stage, index) => (
          <div key={stage} className="relative text-center">
            <div className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold ${index < currentIndex ? 'bg-emerald-400/20 text-emerald-300' : index === currentIndex ? 'bg-[#FF1493] text-black' : 'border border-white/15 bg-[#111111] text-[#666666]'}`}>
              {index < currentIndex ? <Check size={17} /> : index + 1}
            </div>
            <p className={`mt-2 text-[10px] leading-tight sm:text-xs ${index === currentIndex ? 'font-semibold text-[#FF1493]' : 'text-[#666666]'}`}>
              {index + 1}. {STAGE_LABELS[stage]}
            </p>
            {index < PAYOUT_STAGES.length - 1 && <span className="absolute left-[calc(50%+20px)] right-[calc(-50%+20px)] top-4 h-px bg-white/10" />}
          </div>
        ))}
      </div>

      {row.stage === READY_STAGE ? (
        <button onClick={onRequest} disabled={requesting} className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#FF1493] text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-50">
          <Wallet size={18} />
          {requesting ? 'Sending request…' : `Request Payout (${formatCurrency(row.net)})`}
        </button>
      ) : row.stage === 'payout_requested' ? (
        <p className="mt-5 rounded-xl border border-[#FF1493]/30 bg-[#FF1493]/10 px-4 py-3 text-sm text-[#FF1493]">Payout requested{row.requestedAt ? ` on ${row.requestedAt}` : ''} — your agency will review and issue payment.</p>
      ) : row.stage === 'payment_issued' ? (
        <p className="mt-5 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-300">Payment issued{row.issuedAt ? ` on ${row.issuedAt}` : ''} — see the Issued Payouts history below.</p>
      ) : (
        <p className="mt-5 rounded-xl border border-white/10 bg-[#111111] px-4 py-3 text-sm text-[#888888]">{STAGE_LABELS[row.stage]} — the Request Payout button unlocks once your agency marks the funds ready.</p>
      )}
    </article>
  );
}

function BonusesView({ awards, onBack, onGoPayouts }: { awards: CompetitionAward[]; onBack: () => void; onGoPayouts: () => void }) {
  const [tab, setTab] = useState('Cash Bonuses');
  const totals = cashBonusSummary(awards);
  const cashAwards = awards.filter((award) => award.payoutKind === 'cash_payout');
  const nonCashAwards = awards.filter((award) => award.payoutKind === 'non_cash_prize');
  const isCashTab = tab === 'Cash Bonuses';
  const visible = isCashTab ? cashAwards : nonCashAwards;

  return (
    <SubViewShell
      title="Competition Bonuses"
      subtitle="Every bonus you have won in agency competitions, with its settlement status. Bonuses are separate from your platform earnings."
      onBack={onBack}
    >
      <div className="grid grid-cols-3 gap-3">
        <SummaryTile label="Paid Bonuses" value={formatCurrency(totals.paidCash)} />
        <SummaryTile label="Pending Bonuses" value={formatCurrency(totals.pendingCash)} />
        <SummaryTile label="Total Bonuses" value={formatCurrency(totals.paidCash + totals.pendingCash)} accent />
      </div>

      <Tabs
        items={[
          { key: 'Cash Bonuses', label: `Cash Bonuses (${cashAwards.length})` },
          { key: 'Non-Cash Prizes', label: `Non-Cash Prizes (${nonCashAwards.length})` },
        ]}
        active={tab}
        onChange={setTab}
      />

      {visible.length === 0 ? (
        <EmptyState
          icon={Trophy}
          text={
            isCashTab
              ? 'No competition cash bonuses yet — win a challenge and the agency records your bonus here'
              : 'No non-cash prizes yet — won prizes appear here with their fulfillment status'
          }
        />
      ) : (
        <div className="space-y-3">
          {visible.map((award) => {
            const isPending = award.status === 'pending';
            return (
              <article key={award.id} className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-bold text-white">{award.competitionTitle}</h2>
                    <p className="mt-1 text-sm text-[#888888]">
                      {isCashTab ? `+${formatCurrency(award.cashPayoutUsd)}` : award.rewardLabel}
                      {' · '}
                      {isoToDdMmYyyy(award.awardedAtIso) || '—'}
                    </p>
                  </div>
                  <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${isPending ? 'border-amber-400/30 bg-amber-400/10 text-amber-300' : isCashTab ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-[#FF1493]/30 bg-[#FF1493]/10 text-[#FF1493]'}`}>
                    {award.status === 'pending' ? 'Pending' : award.status === 'paid' ? 'Paid' : 'Fulfilled'}
                  </span>
                </div>
                {isCashTab && (
                  <button
                    onClick={onGoPayouts}
                    className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#FF1493]/40 bg-[#FF1493]/10 text-sm font-bold text-[#FF1493] transition-colors hover:bg-[#FF1493]/20"
                  >
                    Open Payout Tracker <ChevronRight size={16} />
                  </button>
                )}
                {!isCashTab && (
                  <p className="mt-3 text-sm leading-relaxed text-[#666666]">
                    Non-cash prizes are arranged and delivered by your agency — they are not added to your cash balance.
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}

      <p className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-4 text-sm leading-relaxed text-[#666666]">
        Competition bonuses are settled separately from your platform payouts and never change your platform ledger totals.
      </p>
    </SubViewShell>
  );
}

function GoalsView({ goals, netTotal, hours, onBack, onSave }: { goals: PersonalGoal[]; netTotal: number; hours: number; onBack: () => void; onSave: (goals: PersonalGoal[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [type, setType] = useState<GoalType>(GOAL_TYPES[0]);
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('');
  const currentFor = (goal: PersonalGoal) => (goal.type === 'Weekly Stream Hours Goal' ? hours : netTotal);
  const save = () => {
    const numericTarget = Number(target);
    if (!title.trim() || !Number.isFinite(numericTarget) || numericTarget <= 0) return;
    const nextGoal: PersonalGoal = { id: editingId ?? newId(), type, title: title.trim(), target: numericTarget, unit: type === 'Weekly Stream Hours Goal' ? 'hours' : '$', createdAt: new Date().toISOString() };
    onSave(editingId ? goals.map((goal) => (goal.id === editingId ? nextGoal : goal)) : [nextGoal, ...goals]);
    setAdding(false);
    setEditingId(null);
    setTitle('');
    setTarget('');
  };
  const edit = (goal: PersonalGoal) => {
    setEditingId(goal.id);
    setType(goal.type);
    setTitle(goal.title);
    setTarget(String(goal.target));
    setAdding(true);
  };
  return (
    <SubViewShell
      title="My Goals & Milestones"
      subtitle="Set personal targets for income, hours, or savings and check progress against your real earnings."
      onBack={onBack}
      action={
        <button onClick={() => { setEditingId(null); setTitle(''); setTarget(''); setType(GOAL_TYPES[0]); setAdding((value) => !value); }} className="flex min-h-[50px] items-center gap-2 rounded-xl bg-[#FF1493] px-4 text-sm font-bold text-black">
          <Plus size={17} /> Set a Goal
        </button>
      }
    >
      {adding && (
        <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Goal type" value={type} options={GOAL_TYPES} onChange={(value) => setType(value as GoalType)} />
            <Field label="Goal title" value={title} onChange={setTitle} placeholder="A target to work toward" />
          </div>
          <Field label={type === 'Weekly Stream Hours Goal' ? 'Target hours' : 'Target amount'} value={target} onChange={setTarget} placeholder={type === 'Weekly Stream Hours Goal' ? 'Example: 20' : 'Example: 500'} type="number" />
          <button onClick={save} disabled={!title.trim() || !target || Number(target) <= 0} className="mt-4 min-h-[50px] rounded-xl bg-[#FF1493] px-5 text-sm font-bold text-black disabled:opacity-40">
            {editingId ? 'Save Changes' : 'Save Goal'}
          </button>
        </div>
      )}
      {goals.length === 0 ? (
        <EmptyState icon={Goal} text="No personal goals set yet" />
      ) : (
        <div className="space-y-3">
          {goals.map((goal) => {
            const current = currentFor(goal);
            const progress = goal.target > 0 ? Math.min(100, Math.round((current / goal.target) * 100)) : 0;
            return (
              <article key={goal.id} className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <span className="rounded-full border border-[#FF1493]/30 bg-[#FF1493]/10 px-2 py-1 text-xs font-semibold text-[#FF1493]">{goal.type}</span>
                    <h2 className="mt-3 text-base font-bold text-white">{goal.title}</h2>
                  </div>
                  <div className="flex gap-1">
                    <button onClick={() => edit(goal)} className="rounded-xl p-2 text-[#888888] hover:text-white" aria-label="Edit goal"><Pencil size={16} /></button>
                    <button onClick={() => onSave(goals.filter((entry) => entry.id !== goal.id))} className="rounded-xl p-2 text-[#888888] hover:text-red-300" aria-label="Delete goal"><Trash2 size={16} /></button>
                  </div>
                </div>
                <div className="mt-5 flex items-center justify-between text-sm">
                  <span className="text-[#888888]">{goal.unit === '$' ? formatCurrency(current) : `${current}h`} of {goal.unit === '$' ? formatCurrency(goal.target) : `${goal.target}h`}</span>
                  <span className="font-bold text-[#FF1493]">{progress}%</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#111111]">
                  <div className="h-full rounded-full bg-[#FF1493] transition-all" style={{ width: `${progress}%` }} />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </SubViewShell>
  );
}

function NotesView({ notes, onBack, onSave }: { notes: StatisticsNote[]; onBack: () => void; onSave: (notes: StatisticsNote[]) => void }) {
  const [active, setActive] = useState<StatisticsNoteCategory>(NOTE_CATEGORIES[0]);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const visible = notes.filter((note) => note.category === active);
  const add = () => {
    if (!title.trim() || !body.trim()) return;
    onSave([{ id: newId(), category: active, title: title.trim(), body: body.trim(), createdAt: new Date().toISOString() }, ...notes]);
    setTitle('');
    setBody('');
    setAdding(false);
  };
  return (
    <SubViewShell
      title="Earnings Notes"
      subtitle="Keep questions for your manager, split reminders, and payout notes organized by category."
      onBack={onBack}
      action={
        <button onClick={() => setAdding((value) => !value)} className="flex min-h-[50px] items-center gap-2 rounded-xl bg-[#FF1493] px-4 text-sm font-bold text-black">
          <Plus size={17} /> Add Note
        </button>
      }
    >
      <Tabs items={NOTE_CATEGORIES.map((c) => ({ key: c, label: c }))} active={active} onChange={(value) => setActive(value as StatisticsNoteCategory)} />
      {adding && (
        <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
          <Field label="Note title" value={title} onChange={setTitle} placeholder="A question to remember" />
          <label className="mt-4 block text-sm font-semibold text-white">
            Details
            <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={4} placeholder="Write the note here" className="mt-2 w-full resize-none rounded-xl border border-white/10 bg-[#111111] p-3 text-base font-normal text-white outline-none placeholder:text-[#555555] focus:border-[#FF1493]" />
          </label>
          <button onClick={add} disabled={!title.trim() || !body.trim()} className="mt-4 min-h-[50px] rounded-xl bg-[#FF1493] px-5 text-sm font-bold text-black disabled:opacity-40">Save Note</button>
        </div>
      )}
      {visible.length === 0 ? (
        <EmptyState icon={FileText} text="No notes added yet" />
      ) : (
        <div className="space-y-3">
          {visible.map((note) => (
            <article key={note.id} className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-white">{note.title}</h2>
                  <p className="mt-2 whitespace-pre-wrap text-base leading-relaxed text-[#888888]">{note.body}</p>
                  <p className="mt-3 text-xs text-[#666666]">{new Date(note.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
                </div>
                <button onClick={() => onSave(notes.filter((entry) => entry.id !== note.id))} className="rounded-xl p-2 text-[#888888] hover:text-red-300" aria-label="Delete note"><Trash2 size={17} /></button>
              </div>
            </article>
          ))}
        </div>
      )}
    </SubViewShell>
  );
}

function Field({ label, value, onChange, placeholder, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: 'text' | 'number' }) {
  return (
    <label className="mt-4 block text-sm font-semibold text-white">
      {label}
      <input type={type} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} min={type === 'number' ? 0 : undefined} className="mt-2 min-h-[50px] w-full rounded-xl border border-white/10 bg-[#111111] px-3 text-base font-normal text-white outline-none placeholder:text-[#555555] focus:border-[#FF1493]" />
    </label>
  );
}

function SelectField({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <label className="text-sm font-semibold text-white">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)} className="mt-2 min-h-[50px] w-full rounded-xl border border-white/10 bg-[#111111] px-3 text-base font-normal text-white outline-none focus:border-[#FF1493]">
        {options.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    </label>
  );
}

function EmptyState({ icon: Icon, text }: { icon: typeof WalletCards; text: string }) {
  if (!text) return null;
  return (
    <div className="flex min-h-[150px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#0A0A0A] p-8 text-center">
      <Icon size={25} className="text-[#FF1493]" />
      <p className="mt-3 text-base leading-relaxed text-[#888888]">{text}</p>
    </div>
  );
}

