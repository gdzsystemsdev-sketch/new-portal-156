import { useEffect, useMemo, useState } from 'react';
import { ChartBar as BarChart3, ChevronsDownUp, ChevronsUpDown, Download, FileText, Loader as Loader2, ChartPie as PieChart, Plus, Settings2, FileDown } from 'lucide-react';
import { supabase, type Creator } from '@/lib/supabase';import {
  CATEGORIES,
  DEFAULT_PLATFORM_CONFIG,
  SOURCE_DOT_CLASS,
  SOURCE_TITLE,
  deleteOptionalPlatform,
  downloadCsvFile,
  insertEntry,
  insertCsvFile,
  loadCsvFiles,
  loadEntries,
  loadPlatformConfig,
  modelDisplayName,
  saveOptionalPlatform,
  type CategoryKey,
  type CsvFile,
  type PlatformConfig,
  type RevenueEntry,
} from '@/lib/statistics';
import { subscribe } from '@/lib/snapshotStore';
import { safeTrim } from '@/lib/strings';
import { loadEarningsDayRows, type EarningsDayRow } from '@/lib/earningsSheet';
import {
  fmtDdMmYyyy,
  rowsForModelNames,
  rowsInIsoRange,
  sumDayRows,
} from '@/lib/earningsAggregate';
import { reconcileDayRows } from '@/lib/earningsReconcile';
import { loadCompetitionAwards, type CompetitionAward } from '@/lib/competitionsAwards';
import FilterBar from '@/components/statistics/FilterBar';
import OptionalPlatformsModal from '@/components/statistics/OptionalPlatformsModal';
import ImportModal from '@/components/statistics/ImportModal';
import StreamEfficiency, { type StreamSectionState } from '@/components/statistics/StreamEfficiency';
import SectionAccordion from '@/components/statistics/SectionAccordion';
import RevenueTrendRow from '@/components/statistics/RevenueTrendRow';
import { fmtRangeLabel } from '@/components/payouts/DateRangeFilter';
import type { NewEntryInput } from '@/lib/statistics';

/* All analytics sections below the filter bar, each a collapsible accordion.
   Open/closed state persists locally so the preferred layout sticks. */
type SectionKey =
  | 'ledgerKpis'
  | 'revenueOverTime'
  | 'categoryPlatforms'
  | 'streamKpis'
  | 'dailySheet';

const ACCORDION_KEY = 'minicookies_statistics_accordions';

const DEFAULT_SECTIONS: Record<SectionKey, boolean> = {
  ledgerKpis: false,
  revenueOverTime: false,
  categoryPlatforms: false,
  streamKpis: true,
  dailySheet: true,
};

function loadAccordionState(): Record<SectionKey, boolean> {
  try {
    const raw = localStorage.getItem(ACCORDION_KEY);
    if (!raw) return { ...DEFAULT_SECTIONS };
    const parsed = JSON.parse(raw) as Partial<Record<SectionKey, boolean>>;
    return { ...DEFAULT_SECTIONS, ...parsed };
  } catch {
    return { ...DEFAULT_SECTIONS };
  }
}

function inRange(entryDate: string, range: { start: string; end: string } | null): boolean {
  if (!range) return true;
  return entryDate >= range.start && entryDate <= range.end;
}

function fmtUsd(value: number): string {
  return '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtInt(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export default function Statistics() {
  const [creators, setCreators] = useState<Creator[]>([]);
  const [entries, setEntries] = useState<RevenueEntry[]>([]);
  const [csvFiles, setCsvFiles] = useState<CsvFile[]>([]);
  const [dayRows, setDayRows] = useState<EarningsDayRow[]>([]);
  const [awards, setAwards] = useState<CompetitionAward[]>([]);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);

  const [configOpen, setConfigOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [sections, setSections] = useState<Record<SectionKey, boolean>>(loadAccordionState);

  useEffect(() => {
    try {
      localStorage.setItem(ACCORDION_KEY, JSON.stringify(sections));
    } catch {
      // storage unavailable — accordions simply reset on next load
    }
  }, [sections]);

  const toggleSection = (key: SectionKey) =>
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const expandAll = () =>
    setSections((prev) => {
      const next = {} as Record<SectionKey, boolean>;
      (Object.keys(prev) as SectionKey[]).forEach((key) => (next[key] = true));
      return next;
    });
  const collapseAll = () =>
    setSections((prev) => {
      const next = {} as Record<SectionKey, boolean>;
      (Object.keys(prev) as SectionKey[]).forEach((key) => (next[key] = false));
      return next;
    });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [creatorsRes, entriesRes, configRes, filesRes] = await Promise.all([
        supabase.from('creators').select('*').order('created_at', { ascending: true }),
        loadEntries(),
        loadPlatformConfig(),
        loadCsvFiles(),
      ]);
      if (cancelled) return;
      setCreators(creatorsRes.data ?? []);
      setEntries(entriesRes.entries);
      setLoadError(entriesRes.error);
      if (configRes) setPlatformConfig(configRes);
      setCsvFiles(filesRes);
      setAwards(loadCompetitionAwards());
      setDayRows(loadEarningsDayRows());
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep filter pills in sync when platforms change elsewhere (e.g. model overview).
  useEffect(() => {
    const unsubscribe = subscribe(() => {
      loadEntries().then((result) => {
        setEntries(result.entries);
        setLoadError(result.error);
      });
      loadPlatformConfig().then((cfg) => setPlatformConfig(cfg));
      setAwards(loadCompetitionAwards());
      setDayRows(loadEarningsDayRows());
    });
    return unsubscribe;
  }, []);

  const handleSaveOptional = async (category: CategoryKey, slot: number, label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const targetSlot = slot >= 1 ? slot : Date.now();
    await saveOptionalPlatform(category, targetSlot, trimmed);
    setPlatformConfig(await loadPlatformConfig());
  };

  const handleDeleteOptional = async (category: CategoryKey, slot: number) => {
    await deleteOptionalPlatform(category, slot);
    setPlatformConfig(await loadPlatformConfig());
  };

  const handleImportRows = async (
    rows: NewEntryInput[],
    files: { name: string; content: string }[]
  ): Promise<{ inserted: number; failed: number }> => {
    let inserted = 0;
    let failed = 0;
    const savedRows: RevenueEntry[] = [];
    for (const row of rows) {
      const saved = await insertEntry(row);
      if (saved) {
        savedRows.push(saved);
        inserted++;
      } else {
        failed++;
      }
    }
    const newFiles: CsvFile[] = [];
    for (const file of files) {
      const savedFile = await insertCsvFile(file.name, file.content);
      if (savedFile) newFiles.push(savedFile);
    }
    setEntries((prev) => [...savedRows, ...prev]);
    if (newFiles.length > 0) setCsvFiles((prev) => [...newFiles, ...prev]);
    return { inserted, failed };
  };

  const filtered = useMemo(() => {
    /* Multi-select model matching: creator id, or display-name/handle fallback
       for entries not yet linked to a creator (incl. 'unassigned'). */
    const selectedCreators = creators.filter((c) => selectedModels.includes(c.id));
    const matchNames = new Set(
      selectedCreators.flatMap((c) =>
        [
          safeTrim(c.display_name).toLowerCase(),
          safeTrim(c.handle).toLowerCase().replace(/^@+/, ''),
        ].filter(Boolean)
      )
    );
    return entries.filter((entry) => {
      if (!inRange(entry.entry_date, range)) return false;
      if (selectedPlatforms.length > 0 && !selectedPlatforms.includes(entry.platform)) return false;
      if (selectedModels.length === 0) return true;
      const id = safeTrim(entry.creator_id);
      if (id) return selectedModels.includes(id);
      const name = safeTrim(modelDisplayName(entry, creators)).toLowerCase().replace(/^@+/, '');
      return name === 'unassigned' ? false : matchNames.has(name);
    });
  }, [entries, range, selectedPlatforms, selectedModels, creators]);

  const totals = useMemo(() => {
    let tokens = 0;
    let gross = 0;
    let agency = 0;
    let model = 0;
    for (const entry of filtered) {
      const g = Number(entry.gross_usd);
      const a = (g * Number(entry.agency_pct)) / 100;
      tokens += entry.source === 'streaming' ? Number(entry.tokens) : 0;
      gross += g;
      agency += a;
      model += g - a;
    }
    return { tokens, gross, agency, model };
  }, [filtered]);

  /* Competition & Rewards Expense: every issued award's agencyCostUsd
     (cash bonuses + non-cash prize costs) scoped to the active From–To
     range. Read-only over the awards ledger — CSV rows are never touched. */
  const awardsExpense = useMemo(
    () =>
      awards
        .filter((award) => inRange(safeTrim(award.awardedAtIso).slice(0, 10), range))
        .reduce((sum, award) => sum + (Number(award.agencyCostUsd) || 0), 0),
    [awards, range]
  );

  const chartData = useMemo(() => {
    const byDate = new Map<string, { gross: number; agency: number; model: number }>();
    filtered.forEach((entry) => {
      const current = byDate.get(entry.entry_date) ?? { gross: 0, agency: 0, model: 0 };
      const g = Number(entry.gross_usd);
      const a = (g * Number(entry.agency_pct)) / 100;
      current.gross += g;
      current.agency += a;
      current.model += g - a;
      byDate.set(entry.entry_date, current);
    });
    return Array.from(byDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, values]) => ({ date, ...values }));
  }, [filtered]);

  /* Header badge: the actual active timeframe / date span, never a bar count. */
  const activeRangeLabel = useMemo(() => {
    if (!range) {
      if (selectedPlatforms.length > 0 || selectedModels.length > 0) return 'All Time (filtered)';
      return 'All Time';
    }
    return fmtRangeLabel(range);
  }, [range, selectedPlatforms.length, selectedModels.length]);

  const platformRows = useMemo(() => {
    const rows: {
      category: CategoryKey;
      title: string;
      platforms: {
        platform: string;
        tokens: number;
        gross: number;
        agency: number;
        model: number;
      }[];
    }[] = [];
    CATEGORIES.forEach(({ key, title }) => {
      const byPlatform = new Map<string, { tokens: number; gross: number; agency: number; model: number }>();
      filtered.forEach((entry) => {
        if (entry.source !== key) return;
        const current = byPlatform.get(entry.platform) ?? { tokens: 0, gross: 0, agency: 0, model: 0 };
        const g = Number(entry.gross_usd);
        const a = (g * Number(entry.agency_pct)) / 100;
        current.tokens += entry.source === 'streaming' ? Number(entry.tokens) : 0;
        current.gross += g;
        current.agency += a;
        current.model += g - a;
        byPlatform.set(entry.platform, current);
      });
      rows.push({
        category: key,
        title,
        platforms: Array.from(byPlatform.entries())
          .map(([platform, values]) => ({ platform, ...values }))
          .sort((a, b) => b.gross - a.gross),
      });
    });
    return rows;
  }, [filtered]);

  /* Daily earnings sheet (A–AN): the exact per-day breakdown imported from the
     daily input CSV, scoped by the same range/model filters. Platform filters
     don't apply here — each day row already carries all platform columns. */
  const sheetScoped = useMemo(() => {
    const selectedCreators = creators.filter((c) => selectedModels.includes(c.id));
    const names = selectedCreators
      .map((c) => safeTrim(c.display_name))
      .filter(Boolean);
    const base = names.length > 0 ? rowsForModelNames(dayRows, names) : dayRows;
    return rowsInIsoRange(base, range);
  }, [dayRows, creators, selectedModels, range]);

  const sheetTotals = useMemo(() => sumDayRows(sheetScoped), [sheetScoped]);

  /* Reconciliation: stored Day rows vs the sheet's own totals — gross vs
     category sums, subscription splits, payout split and Total Hours
     Streamed vs per-platform hours. */
  const sheetRecon = useMemo(() => reconcileDayRows(sheetScoped), [sheetScoped]);

  const totalGrossForShare = totals.gross;

  if (loading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center rounded-2xl border border-white/10 bg-[#0A0A0A]">
        <Loader2 size={20} className="animate-spin text-[#888888]" />
      </div>
    );
  }

  const kpis: { label: string; value: string; subtitle?: string }[] = [
    { label: 'GROSS REVENUE', value: fmtUsd(totals.gross) },
    { label: 'AGENCY EARNINGS', value: fmtUsd(totals.agency) },
    { label: "MODELS' EARNINGS", value: fmtUsd(totals.model) },
    { label: 'COMPETITION & REWARDS EXPENSE', value: fmtUsd(awardsExpense), subtitle: 'Award costs in the active range' },
    {
      label: 'NET AGENCY PROFIT (AFTER REWARDS)',
      value: fmtUsd(totals.agency - awardsExpense),
      subtitle: 'Agency earnings minus award costs',
    },
  ];

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-white">Statistics</h1>
          <p className="mt-2 text-sm text-[#888888]">The financial ledger for revenue and spend.</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setConfigOpen(true)}
            className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#111111] px-4 py-2.5 text-sm text-[#888888] transition-colors hover:border-white/25 hover:text-white"
          >
            <Settings2 size={15} />
            Edit Optional Platforms
          </button>
          <button
            onClick={() => setImportOpen(true)}
            className="flex items-center gap-2 rounded-lg bg-[#FF1493] px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90"
          >
            <Plus size={15} />
            Import CSV / Log Entry
          </button>
        </div>
      </div>

      {loadError && (
        <div className="mb-6 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">
          Could not load saved entries. Please refresh the page.
        </div>
      )}

      <FilterBar
        range={range}
        onRangeChange={setRange}
        selectedPlatforms={selectedPlatforms}
        onTogglePlatform={(platform) =>
          setSelectedPlatforms((prev) =>
            prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform]
          )
        }
        onClearPlatforms={() => setSelectedPlatforms([])}
        platformConfig={platformConfig}
        models={creators}
        selectedModels={selectedModels}
        onToggleModel={(modelId) =>
          setSelectedModels((prev) =>
            prev.includes(modelId) ? prev.filter((m) => m !== modelId) : [...prev, modelId]
          )
        }
        onAllModels={() => setSelectedModels([])}
      />

      <div className="mt-6 flex items-center justify-end gap-2">
        <button
          onClick={expandAll}
          className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111111] px-3 py-2 text-xs font-medium text-[#888888] transition-colors hover:border-[#FF1493]/50 hover:text-white"
        >
          <ChevronsUpDown size={13} />
          Expand All
        </button>
        <button
          onClick={collapseAll}
          className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111111] px-3 py-2 text-xs font-medium text-[#888888] transition-colors hover:border-[#FF1493]/50 hover:text-white"
        >
          <ChevronsDownUp size={13} />
          Collapse All
        </button>
      </div>

      <div className="mt-4 space-y-4">
        <SectionAccordion
          title="Revenue Ledger KPIs"
          subtitle="Totals across every entry type in the active filters."
          icon={<FileText size={17} />}
          summary={fmtUsd(totals.gross)}
          open={sections.ledgerKpis}
          onToggle={() => toggleSection('ledgerKpis')}
        >
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {kpis.map((kpi) => (
              <div key={kpi.label} className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
                <p className="text-[11px] tracking-wide text-[#888888]">{kpi.label}</p>
                <p className="mt-3 text-2xl font-semibold text-white">{kpi.value}</p>
                {kpi.subtitle && <p className="mt-2 text-xs text-[#666666]">{kpi.subtitle}</p>}
              </div>
            ))}
          </div>
        </SectionAccordion>

        <SectionAccordion
          title="Revenue Over Time"
          subtitle="Daily gross, agency cut and models' take across the selected range."
          icon={<BarChart3 size={17} />}
          summary={activeRangeLabel}
          open={sections.revenueOverTime}
          onToggle={() => toggleSection('revenueOverTime')}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold tracking-tight text-white">Revenue Over Time</h2>
            <div className="flex items-center gap-4 text-xs text-[#888888]">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-white" /> Gross
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#FF1493]" /> Agency Cut
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#666666]" /> Models' Take
              </span>
            </div>
          </div>
          <div className="mt-6">
            <RevenueTrendRow data={chartData} />
          </div>
        </SectionAccordion>

        <SectionAccordion
          title="Category Platform Breakdown"
          subtitle="Tokens, gross and splits per platform across streaming, off-platform and subscription entries."
          icon={<PieChart size={17} />}
          summary={fmtUsd(totalGrossForShare)}
          open={sections.categoryPlatforms}
          onToggle={() => toggleSection('categoryPlatforms')}
        >
          <div className="grid gap-4 lg:grid-cols-3">
        {platformRows.map((group) => (
          <div key={group.category} className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
            <h3 className="text-sm font-medium text-white">{group.title}</h3>
            {group.platforms.length === 0 ? (
              <div className="mt-4 flex min-h-[100px] items-center justify-center rounded-xl border border-white/5 bg-[#111111]">
                <p className="text-xs text-[#666666]">No entries recorded yet</p>
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                {group.platforms.map((row) => {
                  const share = totalGrossForShare > 0 ? (row.gross / totalGrossForShare) * 100 : 0;
                  return (
                    <div key={group.category + row.platform} className="rounded-xl border border-white/5 bg-[#111111] p-3">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-2 text-sm font-medium text-white">
                          <span className={'h-2 w-2 rounded-full ' + SOURCE_DOT_CLASS[group.category]} />
                          {row.platform}
                        </span>
                        <span className="text-xs text-[#FF1493]">{share.toFixed(1)}%</span>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-[#888888] sm:grid-cols-4">
                        <span>
                          Tokens <span className="text-white">{fmtInt(row.tokens)}</span>
                        </span>
                        <span>
                          Gross <span className="text-white">{fmtUsd(row.gross)}</span>
                        </span>
                        <span>
                          Agency <span className="text-white">{fmtUsd(row.agency)}</span>
                        </span>
                        <span>
                          Model <span className="text-white">{fmtUsd(row.model)}</span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
          </div>
        </SectionAccordion>

        <SectionAccordion
          title="Reconciliation"
          subtitle="Reconciliation of the exact per-day sheet against its own totals."
          icon={<FileDown size={17} />}
          summary={sheetTotals.dayCount + ' day' + (sheetTotals.dayCount === 1 ? '' : 's') + ' · ' + fmtUsd(sheetTotals.netModelPayout) + ' net'}
          open={sections.dailySheet}
          onToggle={() => toggleSection('dailySheet')}
        >
          <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">Reconciliation Check</h3>
              <span
                className={
                  'rounded-full border px-3 py-1 text-xs font-semibold ' +
                  (sheetRecon.issues.length === 0
                    ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                    : 'border-amber-400/30 bg-amber-400/10 text-amber-300')
                }
              >
                {sheetRecon.issues.length === 0
                  ? 'All rows balance'
                  : sheetRecon.issues.length + ' flagged row' + (sheetRecon.issues.length === 1 ? '' : 's')}
              </span>
            </div>
            <p className="mt-2 text-xs text-[#888888]">
              {sheetRecon.checkedRows} day row{sheetRecon.checkedRows === 1 ? '' : 's'} checked against the
              sheet's own totals: gross = streaming + off-platform + subscription and sub agency + sub model =
              subscription total. Imported Agency Share, Net Model Payout and Agency Split % are trusted as-is —
              never compared against default formulas. Hours are never checked either — Total Hours Streamed is
              the single hours source (per-platform hours overlap on simulcast).
            </p>
            {sheetRecon.issues.length > 0 && (
              <div className="mt-4 space-y-2">
                {sheetRecon.issues.slice(0, 8).map((iss, index) => (
                  <div
                    key={iss.model + iss.date + iss.check + index}
                    className="rounded-xl border border-white/5 bg-[#111111] p-3 text-xs text-[#888888]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        {fmtDdMmYyyy(iss.date)} · {iss.model}
                      </span>
                      <span className="text-amber-300">
                        {iss.check === 'gross'
                          ? 'Total Gross'
                          : 'Subscription splits'}
                      </span>
                    </div>
                    <p className="mt-1">
                      Expected <span className="text-white">{fmtUsd(iss.expected)}</span>
                      {' · '}
                      sheet shows <span className="text-white">{fmtUsd(iss.actual)}</span>
                      {' · '}
                      off by <span className="text-amber-300">{fmtUsd(iss.difference)}</span>
                    </p>
                  </div>
                ))}
                {sheetRecon.issues.length > 8 && (
                  <p className="text-xs text-[#666666]">
                    + {sheetRecon.issues.length - 8} more flagged row{sheetRecon.issues.length - 8 === 1 ? '' : 's'}
                  </p>
                )}
              </div>
            )}
          </div>
        </SectionAccordion>

        <StreamEfficiency
          entries={entries}
          creators={creators}
          range={range}
          selectedModels={selectedModels}
          selectedPlatforms={selectedPlatforms}
          open={{ kpis: sections.streamKpis }}
          onToggle={() => toggleSection('streamKpis')}
        />

      </div>

      <div className="mt-4">
        {csvFiles.length > 0 && (
          <div className="mt-4 rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
            <h3 className="text-sm font-medium text-white">Imported Files</h3>
            <p className="mt-1 text-xs text-[#888888]">Original uploads kept for audit. Click to download.</p>
            <ul className="mt-3 space-y-2">
              {csvFiles.map((file) => (
                <li key={file.id}>
                  <button
                    onClick={() => downloadCsvFile(file)}
                    className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-[#111111] px-3 py-2 text-left text-sm text-white transition-colors hover:border-[#FF1493]/50"
                  >
                    <span className="truncate">{file.file_name}</span>
                    <Download size={13} className="shrink-0 text-[#888888]" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <OptionalPlatformsModal
        open={configOpen}
        config={platformConfig}
        onClose={() => setConfigOpen(false)}
        onSave={handleSaveOptional}
        onDelete={handleDeleteOptional}
      />
      <ImportModal
        open={importOpen}
        creators={creators}
        platformConfig={platformConfig}
        defaultAgencyPct={50}
        onClose={() => setImportOpen(false)}
        onImportRows={handleImportRows}
      />
    </div>
  );
}
