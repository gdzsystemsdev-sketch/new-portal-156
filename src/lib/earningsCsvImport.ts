/* Daily Input CSV importer — parses the exact A–AN column layout of
   Mini_Cookies_2026_2027_Single_Sheet.xlsx and folds each 'Day' row into
   the local earnings day store (upsert keyed on model + date).

   Rules:
   - Rows whose Row Type is not 'Day' (Week Total, Month Total, Grand Total)
     are skipped and counted, never imported.
   - Money cells are stripped of $, commas and whitespace; empty cells are 0,
     so a streaming day off keeps its 0 streaming values while off-platform
     and subscription earnings still land.
   - Splits: when a row carries explicit split/payout columns (Agency Split
     (USD), Agency Split %, Sub Agency/Model Split, Net Model Payout) those
     exact values are stored; otherwise defaults are applied — Streaming
     50/50, Off-Platform 75/25, Subscription 50/50.
   - Commit upserts by (model_name, earning_date), so re-uploading the same
     day replaces in place instead of doubling totals.

   Part 2A — per-platform streaming hours & dynamic optional platforms:
   - Stripchat / Chaturbate / MyFreeCams hours columns ("<Platform> Hours")
     are parsed alongside USD and Tokens.
   - The "Total Hours Streamed" column is the single hours source when the
     sheet has one — it is imported exactly as written (even when blank),
     because per-platform hours overlap on simulcast and are never summed.
     Only a sheet with no Total Hours Streamed column at all derives its
     totals from platform hours.
   - Any other column header is matched against the optional platforms
     configured in the portal (portal_config) across Streaming, Off-Platform
     and Subscription — case-insensitively, with metric suffixes stripped
     ("Bonga Tokens", "Bonga Hours", "CamSoda (USD)"…). Literal "Optional 1"
     / "Optional 2" headers resolve to the portal optional platform holding
     that slot number in each category. Unmatched headers import under their
     own header-derived name (never merged into a fixed platform). */

import {
  dayKeyOf,
  portalOptionalPlatform,
  roundOptionalCells,
  roundNumberRecord,
  upsertEarningsDayRows,
  type EarningsDayInput,
  type OptionalPlatformCell,
} from '@/lib/earningsSheet';
import { optionalRows, type PlatformCategoryKey } from '@/lib/platformStore';

export const EARNINGS_SHEET_SPLITS = {
  streamingAgencyPct: 50,
  offPlatformAgencyPct: 75,
  subscriptionAgencyPct: 50,
} as const;

export interface EarningsSheetPreview {
  isDailyInput: boolean;
  dayInputs: EarningsDayInput[];
  skippedSubtotalRows: number;
  invalidRows: number;
  error: string | null;
}

export interface EarningsSheetImportResult {
  importedCount: number;
  skippedSubtotalRows: number;
}

interface SheetHeaderMap {
  date: number;
  model: number;
  rowType: number;
  stripchatUsd: number;
  stripchatTokens: number;
  stripchatHours: number;
  chaturbateUsd: number;
  chaturbateTokens: number;
  chaturbateHours: number;
  myfreecamsUsd: number;
  myfreecamsTokens: number;
  myfreecamsHours: number;
  whatsapp: number;
  telegram: number;
  snapchat: number;
  viber: number;
  onlyfans: number;
  totalHours: number;
  /* Exact split/payout columns from the sheet — read & stored verbatim when
     present; category defaults only apply when they are absent. */
  agencySplitUsd: number;
  agencySplitPct: number;
  netModelPayoutUsd: number;
  subAgencySplitUsd: number;
  subModelSplitUsd: number;
  streamingAgencySplitUsd: number;
}

interface ResolvedOptionalColumn {
  category: PlatformCategoryKey;
  /** Canonical portal label when matched, else the header-derived name. */
  platform: string;
  metric: 'usd' | 'tokens' | 'hours';
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const CATEGORY_ORDER: PlatformCategoryKey[] = ['streaming', 'off_platform', 'subscription'];

const FIXED_PLATFORM_KEYS: Record<PlatformCategoryKey, string[]> = {
  streaming: ['stripchat', 'chaturbate', 'myfreecams', 'my free cams', 'mfc'],
  off_platform: ['whatsapp', 'telegram', 'snapchat', 'viber'],
  subscription: ['onlyfans', 'only fans', 'fansly'],
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

const normHeader = (h: string): string => h.trim().toLowerCase().replace(/[_\s]+/g, ' ');

/* Quote-aware CSV cell split (money values like "$1,234.50" may be quoted).
   Exported for the generic statistics CSV parser. */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function findHeader(headers: string[], test: (h: string) => boolean): number {
  return headers.findIndex(test);
}

function hasSheetPlatformColumn(headers: string[]): boolean {
  return headers.some(
    (h) =>
      h.includes('stripchat') ||
      h.includes('chaturbate') ||
      h.includes('myfreecams') ||
      h.includes('my free cams') ||
      h === 'mfc' ||
      h.includes('whatsapp') ||
      h.includes('telegram') ||
      h.includes('snapchat') ||
      h.includes('viber') ||
      h.includes('onlyfans') ||
      h.includes('only fans')
  );
}

/* requireRowType=false accepts Daily Input exports missing the Row Type
   column, as long as a recognizable platform column is present so generic
   revenue CSVs are never misrouted into the sheet path. */
function mapSheetHeaders(headers: string[], requireRowType = true): SheetHeaderMap | null {
  const map: SheetHeaderMap = {
    date: findHeader(
      headers,
      (h) => h === 'date' || h === 'earning date' || h === 'day date' || h === 'day' || h === 'entry date'
    ),
    model: findHeader(
      headers,
      (h) => h === 'model' || h === 'model name' || h === 'model_name' || h === 'model display name' || h === 'creator'
    ),
    rowType: findHeader(headers, (h) => h === 'row type' || h === 'rowtype' || h === 'entry type'),
    stripchatUsd: findHeader(headers, (h) => h.includes('stripchat') && !h.includes('token') && !/\bhours?\b|\bhrs?\b/.test(h)),
    stripchatTokens: findHeader(headers, (h) => h.includes('stripchat') && h.includes('token')),
    stripchatHours: findHeader(headers, (h) => h.includes('stripchat') && /\b(hours?|hrs?)\b/.test(h)),
    chaturbateUsd: findHeader(headers, (h) => h.includes('chaturbate') && !h.includes('token') && !/\bhours?\b|\bhrs?\b/.test(h)),
    chaturbateTokens: findHeader(headers, (h) => h.includes('chaturbate') && h.includes('token')),
    chaturbateHours: findHeader(headers, (h) => h.includes('chaturbate') && /\b(hours?|hrs?)\b/.test(h)),
    myfreecamsUsd: findHeader(
      (headers),
      (h) =>
        (h.includes('myfreecams') || h.includes('my free cams') || h === 'mfc') &&
        !h.includes('token') &&
        !/\b(hours?|hrs?)\b/.test(h)
    ),
    myfreecamsTokens: findHeader(
      headers,
      (h) => (h.includes('myfreecams') || h.includes('my free cams') || h === 'mfc') && h.includes('token')
    ),
    myfreecamsHours: findHeader(
      headers,
      (h) => (h.includes('myfreecams') || h.includes('my free cams') || h === 'mfc') && /\b(hours?|hrs?)\b/.test(h)
    ),
    whatsapp: findHeader(headers, (h) => h.includes('whatsapp')),
    telegram: findHeader(headers, (h) => h.includes('telegram')),
    snapchat: findHeader(headers, (h) => h.includes('snapchat')),
    viber: findHeader(headers, (h) => h.includes('viber')),
    onlyfans: findHeader(headers, (h) => h.includes('onlyfans') || h.includes('only fans')),
    totalHours: findHeader(headers, (h) => /\btotal\b/.test(h) && /\bhours?\b|\bhrs?\b/.test(h) && /\bstreamed\b/.test(h)),
    agencySplitUsd: findHeader(
      headers,
      (h) =>
        /\bagency\b/.test(h) &&
        /\bsplit\b/.test(h) &&
        !/%/.test(h) &&
        !/\bsub\b/.test(h) &&
        !/\bstreaming\b/.test(h)
    ),
    agencySplitPct: findHeader(headers, (h) => (/\bagency\b/.test(h) && /%/.test(h)) || h === 'agency split %' || h === 'split %'),
    netModelPayoutUsd: findHeader(headers, (h) => /\bnet\b/.test(h) && (/\bmodel\b/.test(h) || /\bpayout\b/.test(h))),
    subAgencySplitUsd: findHeader(headers, (h) => /\bsub\b/.test(h) && /\bagency\b/.test(h)),
    subModelSplitUsd: findHeader(headers, (h) => /\bsub\b/.test(h) && /\bmodel\b/.test(h)),
    streamingAgencySplitUsd: findHeader(
      headers,
      (h) => /\bstreaming\b/.test(h) && /\bagency\b/.test(h) && /\bsplit\b/.test(h) && !/%/.test(h)
    ),
  };
  if (map.date < 0 || map.model < 0) return null;
  if (map.rowType < 0) {
    if (requireRowType) return null;
    if (!hasSheetPlatformColumn(headers)) return null;
  }
  return map;
}

/* Money/percent readers for optional explicit split columns: blank or
   unparseable cells yield null so the category default is used instead. */
function maybeMoney(value: string): number | null {
  const cleaned = value.replace(/[$,\s]/g, '');
  if (!cleaned || cleaned === '-') return null;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? round2(parsed) : null;
}

function maybePct(value: string): number | null {
  const parsed = Number.parseFloat(value.trim().replace(/[%\s]/g, ''));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : null;
}

function money(value: string): number {
  const cleaned = value.replace(/[$,\s]/g, '');
  if (!cleaned || cleaned === '-') return 0;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? round2(parsed) : 0;
}

function tokenCount(value: string): number {
  const cleaned = value.replace(/[,\s]/g, '');
  if (!cleaned) return 0;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

/* Duration cell → decimal hours: "HH:MM(:SS)" clock values and plain decimal
   hours are both accepted. */
function hoursCount(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  const clock = trimmed.match(/^(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (clock) {
    const h = Number(clock[1]);
    const m = Number(clock[2]);
    const s = clock[3] ? Number(clock[3]) : 0;
    return round2(h + m / 60 + s / 3600);
  }
  const cleaned = trimmed.replace(/[,\s]/g, '');
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) && parsed > 0 ? round2(parsed) : 0;
}

/* Strips a metric suffix from a header so the platform name can be matched
   against the portal's optional platforms. */
function splitMetric(header: string): { base: string; metric: 'usd' | 'tokens' | 'hours' } {
  const h = header;
  if (/\btokens?\b/.test(h)) {
    return { base: h.replace(/\btokens?\b/g, ' ').replace(/[()]/g, ' '), metric: 'tokens' };
  }
  if (/\b(hours?|hrs?)\b/.test(h)) {
    return {
      base: h.replace(/\b(hours?|hrs?)\b/g, ' ').replace(/\bstreamed\b/g, ' ').replace(/[()]/g, ' '),
      metric: 'hours',
    };
  }
  return {
    base: h.replace(/\b(usd|usd earned|revenue|gross|earnings)\b/g, ' ').replace(/[()]/g, ' '),
    metric: 'usd',
  };
}

/* Resolves any non-reserved header to a portal-configured optional platform
   across Streaming, Off-Platform and Subscription. Reserved fixed-platform
   and total columns return null. Literal "Optional N" headers resolve to the
   portal optional platform holding slot N in the first category that has
   one (falling back to a streaming bucket named after the header). */
function resolveOptionalColumn(header: string): ResolvedOptionalColumn | null {
  const { base, metric } = splitMetric(header);
  const clean = base.replace(/[_\s]+/g, ' ').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();

  for (const category of CATEGORY_ORDER) {
    if (FIXED_PLATFORM_KEYS[category].includes(lower)) return null;
  }
  if (/^total\b/.test(lower)) return null;

  for (const category of CATEGORY_ORDER) {
    const label = portalOptionalPlatform(category, clean);
    if (label) return { category, platform: label, metric };
  }

  const slotMatch = lower.match(/^optional\s*(\d+)$/);
  if (slotMatch) {
    const slot = Number(slotMatch[1]);
    for (const category of CATEGORY_ORDER) {
      const row = optionalRows(category).find((entry) => entry.slot === slot);
      if (row) return { category, platform: row.label, metric };
    }
    return { category: 'streaming', platform: clean, metric };
  }

  return null;
}

/* Indexes already claimed by the fixed column map (date/model/rowType/fixed
   platforms/totals) must never be re-resolved as optional columns. */
function buildOptionalColumns(
  headers: string[],
  map: SheetHeaderMap
): Map<number, ResolvedOptionalColumn> {
  const claimed = new Set<number>();
  for (const value of Object.values(map)) {
    if (value >= 0) claimed.add(value);
  }
  const columns = new Map<number, ResolvedOptionalColumn>();
  headers.forEach((header, index) => {
    if (claimed.has(index)) return;
    const resolved = resolveOptionalColumn(header);
    if (resolved) columns.set(index, resolved);
  });
  return columns;
}

function isoDate(value: string): string | null {
  const t = value.trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const dmy = t.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
  if (dmy) return dmy[3] + '-' + dmy[2].padStart(2, '0') + '-' + dmy[1].padStart(2, '0');
  const dMonY = t.match(/^(\d{1,2})[ -]([A-Za-z]{3,})[ -](\d{4})$/);
  if (dMonY) {
    const month = MONTHS[dMonY[2].slice(0, 3).toLowerCase()];
    if (month) return dMonY[3] + '-' + String(month).padStart(2, '0') + '-' + dMonY[1].padStart(2, '0');
  }
  return null;
}

interface OptionalAccumulator {
  streaming: Record<string, OptionalPlatformCell>;
  off_platform: Record<string, number>;
  subscription: Record<string, number>;
}

function emptyOptionalAccumulator(): OptionalAccumulator {
  return { streaming: {}, off_platform: {}, subscription: {} };
}

/* Dry run: parses a Daily Input export without writing anything. */
export function previewEarningsSheetCsv(content: string): EarningsSheetPreview {
  const notSheet: EarningsSheetPreview = {
    isDailyInput: false,
    dayInputs: [],
    skippedSubtotalRows: 0,
    invalidRows: 0,
    error: null,
  };
  const lines = content.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length < 2) return notSheet;
  /* Preamble-tolerant header detection: title/notes rows exported above the
     real header row are skipped (scan capped at the first 30 lines). */
  const scanLimit = Math.min(lines.length - 1, 30);
  let headerIndex = -1;
  let headers: string[] = [];
  let map: SheetHeaderMap | null = null;
  for (let i = 0; i <= scanLimit; i++) {
    const candidate = splitCsvLine(lines[i]).map(normHeader);
    const candidateMap = mapSheetHeaders(candidate) ?? mapSheetHeaders(candidate, false);
    if (candidateMap) {
      headerIndex = i;
      headers = candidate;
      map = candidateMap;
      break;
    }
  }
  if (!map) return notSheet;
  const optionalColumns = buildOptionalColumns(headers, map);

  const dayInputs: EarningsDayInput[] = [];
  let skippedSubtotalRows = 0;
  let invalidRows = 0;
  for (let i = headerIndex + 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const pick = (index: number): string => (index >= 0 && index < cells.length ? cells[index].trim() : '');

    const rowType = pick(map.rowType).toLowerCase();
    if (rowType && rowType !== 'day') {
      skippedSubtotalRows++;
      continue;
    }
    const modelName = pick(map.model);
    const date = isoDate(pick(map.date));
    if (!modelName || !date) {
      invalidRows++;
      continue;
    }

    /* ---- Optional platform columns (dynamic, portal-matched) ---- */
    const optional = emptyOptionalAccumulator();
    let optStreamingUsd = 0;
    let optStreamingTokens = 0;
    let optStreamingHours = 0;
    let optOffUsd = 0;
    let optSubUsd = 0;
    for (const [index, column] of optionalColumns) {
      const raw = pick(index);
      if (!raw) continue;
      if (column.metric === 'tokens' && column.category === 'streaming') {
        const tokens = tokenCount(raw);
        if (!tokens) continue;
        const cell = (optional.streaming[column.platform] ??= { usd: 0, tokens: 0, hours: 0 });
        cell.tokens += tokens;
        optStreamingTokens += tokens;
      } else if (column.metric === 'hours' && column.category === 'streaming') {
        const hours = hoursCount(raw);
        if (!hours) continue;
        const cell = (optional.streaming[column.platform] ??= { usd: 0, tokens: 0, hours: 0 });
        cell.hours += hours;
        optStreamingHours += hours;
      } else {
        const value = money(raw);
        if (!value) continue;
        if (column.category === 'streaming') {
          const cell = (optional.streaming[column.platform] ??= { usd: 0, tokens: 0, hours: 0 });
          cell.usd += value;
          optStreamingUsd += value;
        } else if (column.category === 'off_platform') {
          optional.off_platform[column.platform] = (optional.off_platform[column.platform] ?? 0) + value;
          optOffUsd += value;
        } else {
          optional.subscription[column.platform] = (optional.subscription[column.platform] ?? 0) + value;
          optSubUsd += value;
        }
      }
    }

    const stripchatUsd = money(pick(map.stripchatUsd));
    const chaturbateUsd = money(pick(map.chaturbateUsd));
    const myfreecamsUsd = money(pick(map.myfreecamsUsd));
    const stripchatHours = hoursCount(pick(map.stripchatHours));
    const chaturbateHours = hoursCount(pick(map.chaturbateHours));
    const myfreecamsHours = hoursCount(pick(map.myfreecamsHours));
    const whatsappUsd = money(pick(map.whatsapp));
    const telegramUsd = money(pick(map.telegram));
    const snapchatUsd = money(pick(map.snapchat));
    const viberUsd = money(pick(map.viber));
    const onlyfansUsd = money(pick(map.onlyfans));

    const totalStreaming = round2(stripchatUsd + chaturbateUsd + myfreecamsUsd + optStreamingUsd);
    const totalTokens =
      tokenCount(pick(map.stripchatTokens)) +
      tokenCount(pick(map.chaturbateTokens)) +
      tokenCount(pick(map.myfreecamsTokens)) +
      optStreamingTokens;
    const totalOffPlatform = round2(whatsappUsd + telegramUsd + snapchatUsd + viberUsd + optOffUsd);
    const totalSubscription = round2(onlyfansUsd + optSubUsd);
    const totalGross = round2(
      totalStreaming + totalOffPlatform + totalSubscription
    );

    /* Exact split/payout values from the row win when present; category
       defaults (Streaming 50/50, Off-Platform 75/25, Subscription 50/50)
       only apply when those columns are absent/blank. */
    const explicitAgencySplit = map.agencySplitUsd >= 0 ? maybeMoney(pick(map.agencySplitUsd)) : null;
    const explicitAgencyPct = map.agencySplitPct >= 0 ? maybePct(pick(map.agencySplitPct)) : null;
    const explicitNetPayout = map.netModelPayoutUsd >= 0 ? maybeMoney(pick(map.netModelPayoutUsd)) : null;
    const explicitSubAgency = map.subAgencySplitUsd >= 0 ? maybeMoney(pick(map.subAgencySplitUsd)) : null;
    const explicitSubModel = map.subModelSplitUsd >= 0 ? maybeMoney(pick(map.subModelSplitUsd)) : null;
    const explicitStreamingAgency =
      map.streamingAgencySplitUsd >= 0 ? maybeMoney(pick(map.streamingAgencySplitUsd)) : null;

    const defaultAgencySplit = round2(
      (totalStreaming * EARNINGS_SHEET_SPLITS.streamingAgencyPct) / 100 +
        (totalOffPlatform * EARNINGS_SHEET_SPLITS.offPlatformAgencyPct) / 100 +
        (totalSubscription * EARNINGS_SHEET_SPLITS.subscriptionAgencyPct) / 100
    );
    const agencySplit =
      explicitAgencySplit !== null
        ? explicitAgencySplit
        : explicitAgencyPct !== null
          ? round2((totalGross * explicitAgencyPct) / 100)
          : defaultAgencySplit;
    const subAgency =
      explicitSubAgency !== null
        ? explicitSubAgency
        : round2((totalSubscription * EARNINGS_SHEET_SPLITS.subscriptionAgencyPct) / 100);
    const subModel = explicitSubModel !== null ? explicitSubModel : round2(totalSubscription - subAgency);
    const streamingAgencySplit =
      explicitStreamingAgency !== null
        ? explicitStreamingAgency
        : round2((totalStreaming * EARNINGS_SHEET_SPLITS.streamingAgencyPct) / 100);
    const netPayout =
      explicitNetPayout !== null
        ? explicitNetPayout
        : round2(totalGross - agencySplit);

    /* Total Hours Streamed: the sheet's column is the single source of truth
       when present — per-platform hours overlap (simulcast) and are never
       summed. Derived platform-hours apply only when the file has no Total
       Hours Streamed column at all. */
    const derivedHours = round2(
      stripchatHours + chaturbateHours + myfreecamsHours + optStreamingHours
    );
    const totalHoursStreamed =
      map.totalHours >= 0 ? hoursCount(pick(map.totalHours)) : derivedHours;

    /* Fully blank Day rows (no money, tokens or hours anywhere) are ignored
       so zero rows never dilute the per-day averages. */
    if (totalGross === 0 && totalTokens === 0 && totalHoursStreamed === 0) continue;

    dayInputs.push({
      earning_date: date,
      model_name: modelName,
      stripchat_usd: stripchatUsd,
      stripchat_tokens: tokenCount(pick(map.stripchatTokens)),
      stripchat_hours: stripchatHours,
      chaturbate_usd: chaturbateUsd,
      chaturbate_tokens: tokenCount(pick(map.chaturbateTokens)),
      chaturbate_hours: chaturbateHours,
      myfreecams_usd: myfreecamsUsd,
      myfreecams_tokens: tokenCount(pick(map.myfreecamsTokens)),
      myfreecams_hours: myfreecamsHours,
      optional_streaming: roundOptionalCells(optional.streaming),
      optional_off_platform: roundNumberRecord(optional.off_platform),
      optional_subscription: roundNumberRecord(optional.subscription),
      whatsapp_usd: whatsappUsd,
      telegram_usd: telegramUsd,
      snapchat_usd: snapchatUsd,
      viber_usd: viberUsd,
      onlyfans_usd: totalSubscription,
      total_streaming_usd: totalStreaming,
      total_tokens: totalTokens,
      total_off_platform_usd: totalOffPlatform,
      total_subscription_usd: totalSubscription,
      total_hours_streamed: totalHoursStreamed,
      sub_agency_split_usd: subAgency,
      sub_model_split_usd: subModel,
      total_gross_usd: totalGross,
      agency_split_usd: agencySplit,
      streaming_agency_split_usd: streamingAgencySplit,
      net_model_payout_usd: netPayout,
      streaming_day_worked: totalStreaming > 0 || totalHoursStreamed > 0,
    });
  }

  return {
    isDailyInput: true,
    dayInputs,
    skippedSubtotalRows,
    invalidRows,
    error:
      dayInputs.length === 0 && invalidRows > 0
        ? 'No readable Day rows found — check the Date and Model columns.'
        : null,
  };
}

/* Commit: upserts the Day rows into the local earnings store. Re-uploading
   the same (model, date) replaces the existing row in place. */
export function importEarningsSheetCsv(content: string): EarningsSheetImportResult {
  const preview = previewEarningsSheetCsv(content);
  if (!preview.isDailyInput || preview.dayInputs.length === 0) {
    return { importedCount: 0, skippedSubtotalRows: preview.skippedSubtotalRows };
  }
  const unique = new Map<string, EarningsDayInput>();
  for (const input of preview.dayInputs) {
    unique.set(dayKeyOf(input.model_name, input.earning_date), input);
  }
  upsertEarningsDayRows(Array.from(unique.values()));
  return { importedCount: unique.size, skippedSubtotalRows: preview.skippedSubtotalRows };
}
