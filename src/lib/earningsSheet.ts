/* Earnings Day store — local-only data layer matching the exact A–AN column
   layout of Mini_Cookies_2026_2027_Single_Sheet.xlsx. One row per
   (model_name, earning_date) with per-platform USD/Tokens cells, derived
   totals, split columns and a streaming_day_worked flag. Persisted in the
   shared snapshot store (earnings_day_rows table in minicookies_snapshot,
   baselined by src/data/projectSnapshot.json) so it exports/imports with
   projectSnapshot.json. Upserts are keyed on (model_name, earning_date), so
   overlapping CSV uploads REPLACE the existing day row in place instead of
   doubling totals. Zero Supabase, zero network.

   Column map (A–AN):
   A Date · B Model · C Row Type ('Day') · D/E Stripchat USD/Tokens ·
   F/G Chaturbate USD/Tokens · H/I MyFreeCams USD/Tokens · J WhatsApp ·
   K Telegram · L Snapchat · M Viber · N OnlyFans · O Total Streaming (USD) ·
   P Total Tokens · Q Total Off-Platform (USD) · R Total Subscription (USD) ·
   S Sub Agency Split (USD) · T Sub Model Split (USD) · U Total Gross (USD) ·
   V Agency Split (USD) · W Net Model Payout (USD) · AD Streaming Agency
   Split (USD) · flag streaming_day_worked · updated_at.

   Derived-column rules (recomputed on every write):
   - O total_streaming_usd   = stored value when provided, else
                               D + F + H + optional streaming platform USD
   - P total_tokens          = stored value when provided, else
                               E + G + I + optional streaming platform tokens
   - Q total_off_platform_usd= stored value when provided, else
                               J + K + L + M + optional off-platform USD
   - R total_subscription_usd= stored value when provided, else
                               N + optional subscription USD
   - S sub_agency_split_usd  = stored input (agency share of subscription)
   - T sub_model_split_usd   = stored value when provided, else R - S
   - U total_gross_usd       = stored value when provided, else O + Q + R
   - V agency_split_usd      = stored input (agency share of everything)
   - W net_model_payout_usd  = stored value when provided, else U - V
   - AD streaming_agency_split_usd = stored input (agency share of streaming
                               only); legacy rows missing the key fall back to
                               O × 50%
   - total_hours_streamed    = the stored Total Hours Streamed value — it is
                               authoritative; per-platform hours overlap on
                               simulcast and are never summed into it
   - streaming_day_worked    = O > 0 or any streamed hours logged

   Part 2A — per-platform streaming hours & dynamic optional platforms:
   Optional 1 / Optional 2 (and any named optional platform) columns resolve
   against the platforms configured in the portal (portal_config) across
   Streaming, Off-Platform and Subscription via portalOptionalPlatform().
   Unmatched optional slots fold into the provided totals. */

import { readTable, writeTable } from '@/lib/snapshotStore';
import { safeObj, safeTrim } from '@/lib/strings';
import { optionalRows, type PlatformCategoryKey } from '@/lib/platformStore';

export const EARNINGS_DAY_TABLE = 'earnings_day_rows';

/** Row Type column — every row in this store is a Day row. */
export const EARNINGS_ROW_TYPE = 'Day' as const;

/** One dynamic optional platform column (USD + streaming tokens/hours). */
export interface OptionalPlatformCell {
  usd: number;
  tokens: number;
  hours: number;
}

export interface EarningsDayRow {
  /* A */ earning_date: string; // ISO yyyy-mm-dd (display dd/mm/yyyy)
  /* B */ model_name: string;
  /* C */ row_type: typeof EARNINGS_ROW_TYPE;
  /* D */ stripchat_usd: number;
  /* E */ stripchat_tokens: number;
  /* F */ chaturbate_usd: number;
  /* G */ chaturbate_tokens: number;
  /* H */ myfreecams_usd: number;
  /* I */ myfreecams_tokens: number;
  /* J */ whatsapp_usd: number;
  /* K */ telegram_usd: number;
  /* L */ snapchat_usd: number;
  /* M */ viber_usd: number;
  /* N */ onlyfans_usd: number;
  /* O */ total_streaming_usd: number;
  /* P */ total_tokens: number;
  /* Q */ total_off_platform_usd: number;
  /* R */ total_subscription_usd: number;
  /* S */ sub_agency_split_usd: number;
  /* T */ sub_model_split_usd: number;
  /* U */ total_gross_usd: number;
  /* V */ agency_split_usd: number;
  /* W */ net_model_payout_usd: number;
  /* AD */ streaming_agency_split_usd: number;
  /* ---- Per-platform streaming hours & dynamic optional platform columns ---- */
  /** Streamed hours for the three fixed streaming platforms (decimal). */
  stripchat_hours: number;
  chaturbate_hours: number;
  myfreecams_hours: number;
  /** Optional streaming platforms keyed by platform name (portal-configured
      label when matched, else the raw sheet/CSV name). */
  optional_streaming: Record<string, OptionalPlatformCell>;
  /** Optional off-platform apps keyed by platform name (USD only). */
  optional_off_platform: Record<string, number>;
  /** Optional subscription pages keyed by platform name (USD only). */
  optional_subscription: Record<string, number>;
  /** Total Hours Streamed — provided value wins, else the sum of every
      streaming platform's hours (fixed + optional streaming). */
  total_hours_streamed: number;
  streaming_day_worked: boolean;
  updated_at: string;
}

/* Write input: platform cells + split inputs; totals may be passed for
   round-tripping exact spreadsheet values and are kept when provided. */
export type EarningsDayInput = Partial<
  Omit<EarningsDayRow, 'earning_date' | 'model_name' | 'row_type' | 'updated_at'>
> & {
  earning_date: string;
  model_name: string;
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed !== 0 ? parsed : 0;
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

/* ---------- Optional platform record sanitizing & sums ---------- */

function sanitizeOptionalCells(raw: unknown): Record<string, OptionalPlatformCell> {
  const source = asRecord(raw);
  const out: Record<string, OptionalPlatformCell> = {};
  for (const [key, value] of Object.entries(source)) {
    const name = safeTrim(key);
    if (!name) continue;
    const cell = asRecord(value);
    const usd = num(cell.usd);
    const tokens = num(cell.tokens);
    const hours = num(cell.hours);
    if (usd === 0 && tokens === 0 && hours === 0) continue;
    out[name] = { usd, tokens, hours };
  }
  return out;
}

function sanitizeNumberRecord(raw: unknown): Record<string, number> {
  const source = asRecord(raw);
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(source)) {
    const name = safeTrim(key);
    const parsed = num(value);
    if (!name || parsed === 0) continue;
    out[name] = parsed;
  }
  return out;
}

function sumOptionalCells(
  record: Record<string, OptionalPlatformCell>,
  pick: (cell: OptionalPlatformCell) => number
): number {
  let total = 0;
  for (const cell of Object.values(record)) total += pick(cell) || 0;
  return total;
}

function sumNumberRecord(record: Record<string, number>): number {
  let total = 0;
  for (const value of Object.values(record)) total += value || 0;
  return total;
}

export function roundOptionalCells(
  record: Record<string, OptionalPlatformCell>
): Record<string, OptionalPlatformCell> {
  const out: Record<string, OptionalPlatformCell> = {};
  for (const [key, cell] of Object.entries(record)) {
    const usd = round2(cell.usd || 0);
    const tokens = Math.round(cell.tokens || 0);
    const hours = round2(cell.hours || 0);
    if (usd === 0 && tokens === 0 && hours === 0) continue;
    out[key] = { usd, tokens, hours };
  }
  return out;
}

export function roundNumberRecord(record: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(record)) {
    const rounded = round2(value || 0);
    if (rounded === 0) continue;
    out[key] = rounded;
  }
  return out;
}

/* Resolves a sheet/CSV platform name to the exact label of an optional
   platform configured in the portal (portal_config), case-insensitive.
   Placeholder labels ("Optional 1") never match — they are filtered out of
   the portal config on purpose. Returns null when the name is not
   configured. */
export function portalOptionalPlatform(category: PlatformCategoryKey, name: string): string | null {
  const lower = safeTrim(name).toLowerCase();
  if (!lower) return null;
  return optionalRows(category).find((row) => row.label.toLowerCase() === lower)?.label ?? null;
}

export function dayKeyOf(modelName: string, earningDate: string): string {
  return safeTrim(modelName).toLowerCase() + '\u0000' + safeTrim(earningDate);
}

/* Recomputes every derived column from the platform cells (honoring
   explicitly provided totals so exact spreadsheet values survive). */
export function recomputeDayRowTotals(row: EarningsDayRow): EarningsDayRow {
  const optStreaming = sanitizeOptionalCells(row.optional_streaming);
  const optOff = sanitizeNumberRecord(row.optional_off_platform);
  const optSub = sanitizeNumberRecord(row.optional_subscription);

  const optStreamingUsd = round2(sumOptionalCells(optStreaming, (cell) => cell.usd));
  const optStreamingTokens = Math.round(sumOptionalCells(optStreaming, (cell) => cell.tokens));
  const optOffUsd = round2(sumNumberRecord(optOff));
  const optSubUsd = round2(sumNumberRecord(optSub));

  const fixedStreaming = round2(row.stripchat_usd + row.chaturbate_usd + row.myfreecams_usd);
  const fixedTokens = row.stripchat_tokens + row.chaturbate_tokens + row.myfreecams_tokens;
  const fixedOff = round2(row.whatsapp_usd + row.telegram_usd + row.snapchat_usd + row.viber_usd);

  const totalStreaming = round2(
    row.total_streaming_usd > 0 ? row.total_streaming_usd : fixedStreaming + optStreamingUsd
  );
  const totalTokens =
    row.total_tokens > 0 ? Math.round(row.total_tokens) : fixedTokens + optStreamingTokens;
  const totalOffPlatform = round2(
    row.total_off_platform_usd > 0 ? row.total_off_platform_usd : fixedOff + optOffUsd
  );
  const totalSubscription = round2(
    row.total_subscription_usd > 0 ? row.total_subscription_usd : row.onlyfans_usd + optSubUsd
  );
  const subAgency = round2(row.sub_agency_split_usd);
  const subModel = round2(row.sub_model_split_usd || totalSubscription - subAgency);
  const totalGross = round2(row.total_gross_usd || totalStreaming + totalOffPlatform + totalSubscription);
  const netPayout = round2(row.net_model_payout_usd || totalGross - round2(row.agency_split_usd));
  /* Streaming-only agency split is a kept-provided column; rows persisted
     before it existed fall back to the 50% streaming default. */
  const streamingAgency = round2(
    row.streaming_agency_split_usd === undefined
      ? (totalStreaming * 50) / 100
      : row.streaming_agency_split_usd
  );
  /* Total Hours Streamed is authoritative — per-platform hours overlap
     (simulcast) and are never summed into it. */
  const streamedHours = round2(row.total_hours_streamed);
  return {
    ...row,
    optional_streaming: optStreaming,
    optional_off_platform: optOff,
    optional_subscription: optSub,
    total_streaming_usd: totalStreaming,
    total_tokens: totalTokens,
    total_off_platform_usd: totalOffPlatform,
    total_subscription_usd: totalSubscription,
    sub_agency_split_usd: subAgency,
    sub_model_split_usd: subModel,
    total_gross_usd: totalGross,
    net_model_payout_usd: netPayout,
    streaming_agency_split_usd: streamingAgency,
    total_hours_streamed: streamedHours,
    streaming_day_worked: totalStreaming > 0 || streamedHours > 0,
  };
}

function normalizeDayRow(raw: unknown): EarningsDayRow | null {
  const source = safeObj(raw);
  const earningDate = safeTrim(source.earning_date);
  const modelName = safeTrim(source.model_name);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(earningDate) || !modelName) return null;
  const base: EarningsDayRow = {
    earning_date: earningDate,
    model_name: modelName,
    row_type: EARNINGS_ROW_TYPE,
    stripchat_usd: num(source.stripchat_usd),
    stripchat_tokens: num(source.stripchat_tokens),
    chaturbate_usd: num(source.chaturbate_usd),
    chaturbate_tokens: num(source.chaturbate_tokens),
    myfreecams_usd: num(source.myfreecams_usd),
    myfreecams_tokens: num(source.myfreecams_tokens),
    whatsapp_usd: num(source.whatsapp_usd),
    telegram_usd: num(source.telegram_usd),
    snapchat_usd: num(source.snapchat_usd),
    viber_usd: num(source.viber_usd),
    onlyfans_usd: num(source.onlyfans_usd),
    stripchat_hours: num(source.stripchat_hours),
    chaturbate_hours: num(source.chaturbate_hours),
    myfreecams_hours: num(source.myfreecams_hours),
    optional_streaming: sanitizeOptionalCells(source.optional_streaming),
    optional_off_platform: sanitizeNumberRecord(source.optional_off_platform),
    optional_subscription: sanitizeNumberRecord(source.optional_subscription),
    /* Provided totals are kept (exact spreadsheet values survive); zero
       falls back to the recomputed value in recomputeDayRowTotals — except
       Total Hours Streamed, which is always kept exactly as stored. */
    total_streaming_usd: num(source.total_streaming_usd),
    total_tokens: num(source.total_tokens),
    total_off_platform_usd: num(source.total_off_platform_usd),
    total_subscription_usd: num(source.total_subscription_usd),
    total_hours_streamed: num(source.total_hours_streamed),
    sub_agency_split_usd: num(source.sub_agency_split_usd),
    sub_model_split_usd: num(source.sub_model_split_usd),
    total_gross_usd: num(source.total_gross_usd),
    agency_split_usd: num(source.agency_split_usd),
    net_model_payout_usd: num(source.net_model_payout_usd),
    streaming_agency_split_usd:
      source.streaming_agency_split_usd === undefined
        ? round2(num(source.total_streaming_usd) * 0.5)
        : num(source.streaming_agency_split_usd),
    streaming_day_worked: false,
    updated_at: safeTrim(source.updated_at),
  };
  return recomputeDayRowTotals(base);
}

/* Newest-date-first read; optional model filter (case-insensitive). */
export function loadEarningsDayRows(modelName?: string): EarningsDayRow[] {
  const target = safeTrim(modelName).toLowerCase();
  return readTable<Record<string, unknown>>(EARNINGS_DAY_TABLE)
    .map((row) => normalizeDayRow(row))
    .filter((row): row is EarningsDayRow => row !== null)
    .filter((row) => !target || row.model_name.toLowerCase() === target)
    .sort((a, b) => b.earning_date.localeCompare(a.earning_date) || a.model_name.localeCompare(b.model_name));
}

export function findEarningsDayRow(modelName: string, earningDate: string): EarningsDayRow | null {
  const key = dayKeyOf(modelName, earningDate);
  return loadEarningsDayRows().find((row) => dayKeyOf(row.model_name, row.earning_date) === key) ?? null;
}

/* Batch upsert keyed on (model_name, earning_date). An incoming row whose
   key already exists REPLACES that row in place (fresh updated_at); keys
   not yet stored are appended. One snapshot write per call. Returns the
   full persisted list (newest first). */
export function upsertEarningsDayRows(inputs: EarningsDayInput[]): EarningsDayRow[] {
  const rows = loadEarningsDayRows();
  const now = new Date().toISOString();
  for (const input of inputs) {
    const incoming = normalizeDayRow({ ...input, row_type: EARNINGS_ROW_TYPE });
    if (!incoming) continue;
    const key = dayKeyOf(incoming.model_name, incoming.earning_date);
    const index = rows.findIndex((row) => dayKeyOf(row.model_name, row.earning_date) === key);
    const stamped: EarningsDayRow = { ...incoming, updated_at: now };
    if (index >= 0) rows[index] = stamped;
    else rows.unshift(stamped);
  }
  const sorted = rows.sort(
    (a, b) => b.earning_date.localeCompare(a.earning_date) || a.model_name.localeCompare(b.model_name)
  );
  writeTable(
    EARNINGS_DAY_TABLE,
    sorted.map((row) => ({ ...row, row_type: EARNINGS_ROW_TYPE }))
  );
  return sorted;
}

export function deleteEarningsDayRow(modelName: string, earningDate: string): boolean {
  const key = dayKeyOf(modelName, earningDate);
  const rows = loadEarningsDayRows();
  const kept = rows.filter((row) => dayKeyOf(row.model_name, row.earning_date) !== key);
  if (kept.length === rows.length) return false;
  writeTable(EARNINGS_DAY_TABLE, kept.map((row) => ({ ...row, row_type: EARNINGS_ROW_TYPE })));
  return true;
}

/* Strict dd/mm/yyyy display for the A column. */
export function fmtEarningsDateDdMmYyyy(dateIso: string): string {
  const [y, m, d] = safeTrim(dateIso).split('-').map(Number);
  if (!y || !m || !d) return safeTrim(dateIso);
  return String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y;
}

/* ---------- CSV draft aggregation (data-layer helper) ----------
   Folds narrow per-entry drafts (the shape parseCsv produces) into A–AN day
   rows BEFORE the upsert, so overlapping uploads collapse onto the same
   (model, date) key. Streaming gross/tokens land in the matching platform
   columns; any other streaming platform folds into the streaming totals.
   Off-platform entries land in WhatsApp/Telegram/Snapchat/Viber by name,
   other apps fold into the off-platform total. Subscription entries land
   in OnlyFans with their agency/model split in columns S/T. The overall
   V Agency Split is the sum of every entry's agency share. */

export interface EarningsCsvDraftLike {
  entry_date: string;
  model_name: string;
  source: string;
  platform: string;
  tokens?: number;
  gross_usd?: number;
  agency_pct?: number;
  hours?: number;
}

interface DayBucket {
  stripchat_usd: number;
  stripchat_tokens: number;
  chaturbate_usd: number;
  chaturbate_tokens: number;
  myfreecams_usd: number;
  myfreecams_tokens: number;
  whatsapp_usd: number;
  telegram_usd: number;
  snapchat_usd: number;
  viber_usd: number;
  onlyfans_usd: number;
  stripchat_hours: number;
  chaturbate_hours: number;
  myfreecams_hours: number;
  optional_streaming: Record<string, OptionalPlatformCell>;
  optional_off_platform: Record<string, number>;
  optional_subscription: Record<string, number>;
  subAgency: number;
  agencySplit: number;
  streamingAgencySplit: number;
}

function emptyBucket(): DayBucket {
  return {
    stripchat_usd: 0, stripchat_tokens: 0,
    chaturbate_usd: 0, chaturbate_tokens: 0,
    myfreecams_usd: 0, myfreecams_tokens: 0,
    whatsapp_usd: 0, telegram_usd: 0, snapchat_usd: 0, viber_usd: 0,
    onlyfans_usd: 0,
    stripchat_hours: 0, chaturbate_hours: 0, myfreecams_hours: 0,
    optional_streaming: {}, optional_off_platform: {}, optional_subscription: {},
    subAgency: 0, agencySplit: 0, streamingAgencySplit: 0,
  };
}

function matches(value: string, target: string): boolean {
  return safeTrim(value).toLowerCase() === target;
}

function streamingFixedKey(platform: string): 'stripchat' | 'chaturbate' | 'myfreecams' | null {
  if (matches(platform, 'stripchat')) return 'stripchat';
  if (matches(platform, 'chaturbate')) return 'chaturbate';
  if (matches(platform, 'myfreecams') || matches(platform, 'my free cams') || matches(platform, 'mfc')) {
    return 'myfreecams';
  }
  return null;
}

function offPlatformFixedKey(platform: string): 'whatsapp' | 'telegram' | 'snapchat' | 'viber' | null {
  if (matches(platform, 'whatsapp')) return 'whatsapp';
  if (matches(platform, 'telegram')) return 'telegram';
  if (matches(platform, 'snapchat')) return 'snapchat';
  if (matches(platform, 'viber')) return 'viber';
  return null;
}

function ensureOptionalCell(
  record: Record<string, OptionalPlatformCell>,
  key: string
): OptionalPlatformCell {
  const existing = record[key];
  if (existing) return existing;
  const cell: OptionalPlatformCell = { usd: 0, tokens: 0, hours: 0 };
  record[key] = cell;
  return cell;
}

export function dayRowsFromCsvDrafts(drafts: EarningsCsvDraftLike[]): EarningsDayInput[] {
  const buckets = new Map<string, { modelName: string; date: string; bucket: DayBucket }>();
  for (const draft of drafts) {
    const modelName = safeTrim(draft.model_name);
    const date = safeTrim(draft.entry_date);
    if (!modelName || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const key = dayKeyOf(modelName, date);
    const entry = buckets.get(key) ?? { modelName, date, bucket: emptyBucket() };
    buckets.set(key, entry);

    const gross = num(draft.gross_usd);
    const tokens = num(draft.tokens);
    const hours = num(draft.hours);
    const pct = num(draft.agency_pct);
    const source = safeTrim(draft.source).toLowerCase();
    const platformRaw = safeTrim(draft.platform);
    const platform = platformRaw.toLowerCase();

    if (source === 'streaming' || (!source && ['stripchat', 'chaturbate', 'myfreecams'].includes(platform))) {
      const fixed = streamingFixedKey(platform);
      if (fixed === 'stripchat') {
        entry.bucket.stripchat_usd += gross;
        entry.bucket.stripchat_tokens += tokens;
        entry.bucket.stripchat_hours += hours;
      } else if (fixed === 'chaturbate') {
        entry.bucket.chaturbate_usd += gross;
        entry.bucket.chaturbate_tokens += tokens;
        entry.bucket.chaturbate_hours += hours;
      } else if (fixed === 'myfreecams') {
        entry.bucket.myfreecams_usd += gross;
        entry.bucket.myfreecams_tokens += tokens;
        entry.bucket.myfreecams_hours += hours;
      } else {
        const optionalKey = portalOptionalPlatform('streaming', platformRaw) || platformRaw || 'Unspecified';
        const cell = ensureOptionalCell(entry.bucket.optional_streaming, optionalKey);
        cell.usd += gross;
        cell.tokens += tokens;
        cell.hours += hours;
      }
      entry.bucket.streamingAgencySplit += gross * (pct / 100);
      entry.bucket.agencySplit += gross * (pct / 100);
    } else if (source === 'subscription') {
      if (matches(platform, 'onlyfans')) {
        entry.bucket.onlyfans_usd += gross;
      } else {
        const optionalKey = portalOptionalPlatform('subscription', platformRaw) || platformRaw || 'Unspecified';
        entry.bucket.optional_subscription[optionalKey] =
          (entry.bucket.optional_subscription[optionalKey] ?? 0) + gross;
      }
      entry.bucket.subAgency += gross * (pct / 100);
      entry.bucket.agencySplit += gross * (pct / 100);
    } else {
      const fixed = offPlatformFixedKey(platform);
      if (fixed === 'whatsapp') entry.bucket.whatsapp_usd += gross;
      else if (fixed === 'telegram') entry.bucket.telegram_usd += gross;
      else if (fixed === 'snapchat') entry.bucket.snapchat_usd += gross;
      else if (fixed === 'viber') entry.bucket.viber_usd += gross;
      else {
        const optionalKey = portalOptionalPlatform('off_platform', platformRaw) || platformRaw || 'Unspecified';
        entry.bucket.optional_off_platform[optionalKey] =
          (entry.bucket.optional_off_platform[optionalKey] ?? 0) + gross;
      }
      entry.bucket.agencySplit += gross * (pct / 100);
    }
  }

  const inputs: EarningsDayInput[] = [];
  for (const { modelName, date, bucket } of buckets.values()) {
    const optStreamingUsd = round2(
      Object.values(bucket.optional_streaming).reduce((sum, cell) => sum + cell.usd, 0)
    );
    const optStreamingTokens = Object.values(bucket.optional_streaming).reduce(
      (sum, cell) => sum + cell.tokens,
      0
    );
    const optStreamingHours = round2(
      Object.values(bucket.optional_streaming).reduce((sum, cell) => sum + cell.hours, 0)
    );
    const optOffUsd = round2(
      Object.values(bucket.optional_off_platform).reduce((sum, value) => sum + value, 0)
    );
    const optSubUsd = round2(
      Object.values(bucket.optional_subscription).reduce((sum, value) => sum + value, 0)
    );

    const totalStreaming = round2(
      bucket.stripchat_usd + bucket.chaturbate_usd + bucket.myfreecams_usd + optStreamingUsd
    );
    const totalTokens =
      bucket.stripchat_tokens + bucket.chaturbate_tokens + bucket.myfreecams_tokens + optStreamingTokens;
    const totalOffPlatform = round2(
      bucket.whatsapp_usd + bucket.telegram_usd + bucket.snapchat_usd + bucket.viber_usd + optOffUsd
    );
    const totalSubscription = round2(bucket.onlyfans_usd + optSubUsd);
    const totalGross = round2(totalStreaming + totalOffPlatform + totalSubscription);
    const agencySplit = round2(bucket.agencySplit);
    const subAgency = round2(bucket.subAgency);
    const streamingAgencySplit = round2(
      bucket.streamingAgencySplit || (totalStreaming * 50) / 100
    );
    const streamedHours = round2(
      bucket.stripchat_hours + bucket.chaturbate_hours + bucket.myfreecams_hours + optStreamingHours
    );
    inputs.push({
      earning_date: date,
      model_name: modelName,
      stripchat_usd: round2(bucket.stripchat_usd),
      stripchat_tokens: bucket.stripchat_tokens,
      chaturbate_usd: round2(bucket.chaturbate_usd),
      chaturbate_tokens: bucket.chaturbate_tokens,
      myfreecams_usd: round2(bucket.myfreecams_usd),
      myfreecams_tokens: bucket.myfreecams_tokens,
      whatsapp_usd: round2(bucket.whatsapp_usd),
      telegram_usd: round2(bucket.telegram_usd),
      snapchat_usd: round2(bucket.snapchat_usd),
      viber_usd: round2(bucket.viber_usd),
      stripchat_hours: round2(bucket.stripchat_hours),
      chaturbate_hours: round2(bucket.chaturbate_hours),
      myfreecams_hours: round2(bucket.myfreecams_hours),
      optional_streaming: roundOptionalCells(bucket.optional_streaming),
      optional_off_platform: roundNumberRecord(bucket.optional_off_platform),
      optional_subscription: roundNumberRecord(bucket.optional_subscription),
      total_hours_streamed: streamedHours,
      onlyfans_usd: totalSubscription,
      total_streaming_usd: totalStreaming,
      total_tokens: totalTokens,
      total_off_platform_usd: totalOffPlatform,
      total_subscription_usd: totalSubscription,
      sub_agency_split_usd: subAgency,
      sub_model_split_usd: round2(totalSubscription - subAgency),
      total_gross_usd: totalGross,
      agency_split_usd: agencySplit,
      streaming_agency_split_usd: streamingAgencySplit,
      net_model_payout_usd: round2(totalGross - agencySplit),
      streaming_day_worked: totalStreaming > 0 || streamedHours > 0,
    });
  }
  return inputs;
}
