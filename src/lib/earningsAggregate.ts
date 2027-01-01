/* Shared A–AN earnings-day aggregations for the Admin, Model and Team
   analytics views. Reads only the local earnings day store (earningsSheet.ts)
   — Day rows always carry freshly recomputed derived columns, and CSV
   Week/Month/Grand-Total subtotal rows are never stored, so nothing here can
   ever double-count. Zero Supabase, zero network. */

import { loadEarningsDayRows, type EarningsDayRow } from '@/lib/earningsSheet';
import { readKV, writeKV } from '@/lib/snapshotStore';
import { safeTrim } from '@/lib/strings';

/* ---------- Last import stats (Admin) ---------- */

const LAST_IMPORT_KV_KEY = 'minicookies_earnings_last_import';

export interface LastImportStats {
  importedCount: number;
  skippedSubtotalRows: number;
  at: string; // ISO
}

export function loadLastImportStats(): LastImportStats | null {
  const raw = readKV<unknown>(LAST_IMPORT_KV_KEY, null);
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const at = safeTrim(source.at);
  if (!at) return null;
  return {
    importedCount: Number(source.importedCount) || 0,
    skippedSubtotalRows: Number(source.skippedSubtotalRows) || 0,
    at,
  };
}

export function saveLastImportStats(importedCount: number, skippedSubtotalRows: number): void {
  writeKV(LAST_IMPORT_KV_KEY, {
    importedCount,
    skippedSubtotalRows,
    at: new Date().toISOString(),
  });
}

/* ---------- Row loading & scoping ---------- */

export function loadDayRows(): EarningsDayRow[] {
  return loadEarningsDayRows();
}

export function rowsInIsoRange(
  rows: EarningsDayRow[],
  range: { start: string; end: string } | null
): EarningsDayRow[] {
  if (!range || !range.start || !range.end) return rows;
  return rows.filter((row) => row.earning_date >= range.start && row.earning_date <= range.end);
}

/* Day rows are keyed by model_name (the CSV/ledger name), so every scoped
   view matches on the same normalized lowercase name. */
export function rowsForModelName(rows: EarningsDayRow[], modelName: string): EarningsDayRow[] {
  return rowsForModelNames(rows, [modelName]);
}

export function rowsForModelNames(rows: EarningsDayRow[], names: string[]): EarningsDayRow[] {
  const set = new Set(names.map((n) => safeTrim(n).toLowerCase()).filter(Boolean));
  if (set.size === 0) return [];
  return rows.filter((row) => set.has(safeTrim(row.model_name).toLowerCase()));
}

/* ---------- Totals (exact A–AN column sums) ---------- */

export interface SheetTotals {
  stripchatUsd: number;
  stripchatTokens: number;
  chaturbateUsd: number;
  chaturbateTokens: number;
  myfreecamsUsd: number;
  myfreecamsTokens: number;
  whatsappUsd: number;
  telegramUsd: number;
  snapchatUsd: number;
  viberUsd: number;
  onlyfansUsd: number;
  totalTokens: number;
  totalStreaming: number;
  totalOffPlatform: number;
  totalSubscription: number;
  subAgencySplit: number;
  subModelSplit: number;
  totalGross: number;
  agencySplit: number;
  netModelPayout: number;
  streamingAgencySplit: number;
  daysWorked: number;
  daysOff: number;
  dayCount: number;
}

export function emptySheetTotals(): SheetTotals {
  return {
    stripchatUsd: 0,
    stripchatTokens: 0,
    chaturbateUsd: 0,
    chaturbateTokens: 0,
    myfreecamsUsd: 0,
    myfreecamsTokens: 0,
    whatsappUsd: 0,
    telegramUsd: 0,
    snapchatUsd: 0,
    viberUsd: 0,
    onlyfansUsd: 0,
    totalTokens: 0,
    totalStreaming: 0,
    totalOffPlatform: 0,
    totalSubscription: 0,
    subAgencySplit: 0,
    subModelSplit: 0,
    totalGross: 0,
    agencySplit: 0,
    netModelPayout: 0,
    streamingAgencySplit: 0,
    daysWorked: 0,
    daysOff: 0,
    dayCount: 0,
  };
}

function addRow(totals: SheetTotals, row: EarningsDayRow): void {
  totals.stripchatUsd += row.stripchat_usd;
  totals.stripchatTokens += row.stripchat_tokens;
  totals.chaturbateUsd += row.chaturbate_usd;
  totals.chaturbateTokens += row.chaturbate_tokens;
  totals.myfreecamsUsd += row.myfreecams_usd;
  totals.myfreecamsTokens += row.myfreecams_tokens;
  totals.whatsappUsd += row.whatsapp_usd;
  totals.telegramUsd += row.telegram_usd;
  totals.snapchatUsd += row.snapchat_usd;
  totals.viberUsd += row.viber_usd;
  totals.onlyfansUsd += row.onlyfans_usd;
  totals.totalTokens += row.total_tokens;
  totals.totalStreaming += row.total_streaming_usd;
  totals.totalOffPlatform += row.total_off_platform_usd;
  totals.totalSubscription += row.total_subscription_usd;
  totals.subAgencySplit += row.sub_agency_split_usd;
  totals.subModelSplit += row.sub_model_split_usd;
  totals.totalGross += row.total_gross_usd;
  totals.agencySplit += row.agency_split_usd;
  totals.netModelPayout += row.net_model_payout_usd;
  totals.streamingAgencySplit += row.streaming_agency_split_usd;
  totals.dayCount += 1;
  if (row.streaming_day_worked) totals.daysWorked += 1;
  else totals.daysOff += 1;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

function finalizeTotals(totals: SheetTotals): SheetTotals {
  totals.stripchatUsd = round2(totals.stripchatUsd);
  totals.chaturbateUsd = round2(totals.chaturbateUsd);
  totals.myfreecamsUsd = round2(totals.myfreecamsUsd);
  totals.whatsappUsd = round2(totals.whatsappUsd);
  totals.telegramUsd = round2(totals.telegramUsd);
  totals.snapchatUsd = round2(totals.snapchatUsd);
  totals.viberUsd = round2(totals.viberUsd);
  totals.onlyfansUsd = round2(totals.onlyfansUsd);
  totals.totalStreaming = round2(totals.totalStreaming);
  totals.totalOffPlatform = round2(totals.totalOffPlatform);
  totals.totalSubscription = round2(totals.totalSubscription);
  totals.subAgencySplit = round2(totals.subAgencySplit);
  totals.subModelSplit = round2(totals.subModelSplit);
  totals.totalGross = round2(totals.totalGross);
  totals.agencySplit = round2(totals.agencySplit);
  totals.netModelPayout = round2(totals.netModelPayout);
  totals.streamingAgencySplit = round2(totals.streamingAgencySplit);
  return totals;
}

export function sumDayRows(rows: EarningsDayRow[]): SheetTotals {
  const totals = emptySheetTotals();
  for (const row of rows) addRow(totals, row);
  return finalizeTotals(totals);
}

export interface AggregatedRevenueEntry {
  id: string;
  entry_date: string;
  creator_id: string | null;
  model_name: string;
  source: 'streaming' | 'off_platform' | 'subscription';
  platform: string;
  tokens: number;
  gross_usd: number;
  agency_pct: number;
  source_file: string;
  hours: number;
  created_at: string;
}

function addAggregatedEntry(
  entries: AggregatedRevenueEntry[],
  row: EarningsDayRow,
  source: AggregatedRevenueEntry['source'],
  platform: string,
  gross: number,
  tokens: number,
  agencyPct: number,
  hours: number
): void {
  if (gross === 0 && tokens === 0 && hours === 0) return;
  entries.push({
    id: 'earnings-day:' + row.model_name + ':' + row.earning_date + ':' + source + ':' + platform,
    entry_date: row.earning_date,
    creator_id: null,
    model_name: row.model_name,
    source,
    platform,
    tokens,
    gross_usd: Math.round(gross * 100) / 100,
    agency_pct: agencyPct,
    source_file: 'Daily Input CSV',
    hours: Math.round(hours * 100) / 100,
    created_at: row.updated_at || row.earning_date,
  });
}

/* Presents imported A–AN rows in the same shape as the older revenue ledger.
   The rows remain derived in memory; the daily sheet is still the only stored
   source, so imports cannot double-count. */
export function dayRowsToRevenueEntries(rows: EarningsDayRow[] = loadDayRows()): AggregatedRevenueEntry[] {
  const entries: AggregatedRevenueEntry[] = [];
  for (const row of rows) {
    addAggregatedEntry(entries, row, 'streaming', 'Stripchat', row.stripchat_usd, row.stripchat_tokens, 50, row.stripchat_hours);
    addAggregatedEntry(entries, row, 'streaming', 'Chaturbate', row.chaturbate_usd, row.chaturbate_tokens, 50, row.chaturbate_hours);
    addAggregatedEntry(entries, row, 'streaming', 'MyFreeCams', row.myfreecams_usd, row.myfreecams_tokens, 50, row.myfreecams_hours);
    for (const [platform, cell] of Object.entries(row.optional_streaming)) {
      addAggregatedEntry(entries, row, 'streaming', platform, cell.usd, cell.tokens, 50, cell.hours);
    }

    addAggregatedEntry(entries, row, 'off_platform', 'WhatsApp', row.whatsapp_usd, 0, 75, 0);
    addAggregatedEntry(entries, row, 'off_platform', 'Telegram', row.telegram_usd, 0, 75, 0);
    addAggregatedEntry(entries, row, 'off_platform', 'Snapchat', row.snapchat_usd, 0, 75, 0);
    addAggregatedEntry(entries, row, 'off_platform', 'Viber', row.viber_usd, 0, 75, 0);
    for (const [platform, gross] of Object.entries(row.optional_off_platform)) {
      addAggregatedEntry(entries, row, 'off_platform', platform, gross, 0, 75, 0);
    }

    const optionalSubscription = Object.values(row.optional_subscription).reduce((sum, value) => sum + value, 0);
    const onlyFansGross = Math.max(0, row.total_subscription_usd - optionalSubscription);
    const subscriptionPct = row.total_subscription_usd > 0
      ? Math.max(0, Math.min(100, (row.sub_agency_split_usd / row.total_subscription_usd) * 100))
      : 50;
    addAggregatedEntry(entries, row, 'subscription', 'OnlyFans', onlyFansGross, 0, subscriptionPct, 0);
    for (const [platform, gross] of Object.entries(row.optional_subscription)) {
      addAggregatedEntry(entries, row, 'subscription', platform, gross, 0, subscriptionPct, 0);
    }
  }
  return entries;
}

/* ---------- Rollups (daily / weekly / monthly) ---------- */

export interface SheetRollup {
  key: string;
  label: string;
  totals: SheetTotals;
}

function isoAddDays(dateIso: string, days: number): string {
  const date = new Date(dateIso + 'T00:00:00Z');
  if (Number.isNaN(date.getTime())) return dateIso;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function mondayOf(dateIso: string): string {
  const date = new Date(dateIso + 'T00:00:00Z');
  if (Number.isNaN(date.getTime())) return dateIso;
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day);
  return date.toISOString().slice(0, 10);
}

export function fmtDdMm(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  if (!y || !m || !d) return dateIso;
  return String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0');
}

export function fmtDdMmYyyy(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  if (!y || !m || !d) return dateIso;
  return String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y;
}

function rollupBy(
  rows: EarningsDayRow[],
  keyOf: (row: EarningsDayRow) => { key: string; label: string }
): SheetRollup[] {
  const map = new Map<string, { label: string; totals: SheetTotals }>();
  for (const row of rows) {
    const { key, label } = keyOf(row);
    let entry = map.get(key);
    if (!entry) {
      entry = { label, totals: emptySheetTotals() };
      map.set(key, entry);
    }
    addRow(entry.totals, row);
  }
  return [...map.entries()]
    .map(([key, entry]) => ({ key, label: entry.label, totals: finalizeTotals(entry.totals) }))
    .sort((a, b) => b.key.localeCompare(a.key));
}

export function rollupDaily(rows: EarningsDayRow[]): SheetRollup[] {
  return rollupBy(rows, (row) => ({ key: row.earning_date, label: fmtDdMmYyyy(row.earning_date) }));
}

export function rollupWeekly(rows: EarningsDayRow[]): SheetRollup[] {
  return rollupBy(rows, (row) => {
    const monday = mondayOf(row.earning_date);
    return { key: monday, label: fmtDdMm(monday) + ' – ' + fmtDdMm(isoAddDays(monday, 6)) };
  });
}

export function rollupMonthly(rows: EarningsDayRow[]): SheetRollup[] {
  return rollupBy(rows, (row) => {
    const month = row.earning_date.slice(0, 7);
    return { key: month, label: month.slice(5, 7) + '/' + month.slice(0, 4) };
  });
}

/* ---------- Formatting ---------- */

export function fmtMoney(value: number): string {
  return (
    '$' +
    (Number.isFinite(value) ? value : 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export function fmtTokens(value: number): string {
  return Math.round(Number.isFinite(value) ? value : 0).toLocaleString('en-US');
}
