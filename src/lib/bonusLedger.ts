/* Bonus Ledger Layer — competitions, gifts, and adjustments kept as a
   SEPARATE ledger that never overwrites (and is never overwritten by) the
   base payout batches. Base payouts stay aligned to the sheet/ledger Net
   Model Payout; this layer is only added on top at display time.
   Competition cash bonuses are derived read-only from the awards ledger;
   gifts and adjustments are manual entries stored here.
   100% local-first: shared snapshot store (bonus_ledger_rows table in
   minicookies_snapshot, baselined by src/data/projectSnapshot.json) so it
   round-trips through projectSnapshot.json. Zero Supabase, zero network. */

import { readTable, writeTable } from '@/lib/snapshotStore';
import { safeObj, safeTrim } from '@/lib/strings';
import type { CompetitionAward } from '@/lib/competitionsAwards';

export const BONUS_LEDGER_TABLE = 'bonus_ledger_rows';

export const BONUS_KINDS = ['competition', 'gift', 'adjustment'] as const;
export type BonusKind = (typeof BONUS_KINDS)[number];

/* Kinds that can be added by hand — competitions come from the awards
   ledger and are never manually entered here. */
export const MANUAL_BONUS_KINDS: Exclude<BonusKind, 'competition'>[] = ['gift', 'adjustment'];

export const BONUS_KIND_LABEL: Record<BonusKind, string> = {
  competition: 'Competition Bonus',
  gift: 'Gift',
  adjustment: 'Adjustment',
};

export interface BonusLedgerEntry {
  id: string;
  creatorId: string;
  kind: BonusKind;
  title: string;
  amountUsd: number;
  /** ISO yyyy-mm-dd — displayed dd/mm/yyyy. */
  date: string;
  status: 'pending' | 'paid';
  createdAt: string;
  updatedAt: string;
}

export interface NewBonusEntryInput {
  kind: Exclude<BonusKind, 'competition'>;
  title: string;
  amountUsd: number;
  date: string;
  status?: 'pending' | 'paid';
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

function newEntryId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'bonus-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function normalizeEntry(raw: unknown): BonusLedgerEntry | null {
  const row = safeObj(raw);
  const id = safeTrim(row.id);
  const creatorId = safeTrim(row.creatorId);
  const kind = BONUS_KINDS.find((entry) => entry === row.kind);
  const amount = Number(row.amountUsd);
  if (!id || !creatorId || !kind || !Number.isFinite(amount)) return null;
  return {
    id,
    creatorId,
    kind,
    title: safeTrim(row.title) || BONUS_KIND_LABEL[kind],
    amountUsd: round2(amount),
    date: safeTrim(row.date),
    status: row.status === 'paid' ? 'paid' : 'pending',
    createdAt: safeTrim(row.createdAt),
    updatedAt: safeTrim(row.updatedAt),
  };
}

export function loadBonusEntries(creatorId: string): BonusLedgerEntry[] {
  const id = safeTrim(creatorId);
  if (!id) return [];
  return readTable<Record<string, unknown>>(BONUS_LEDGER_TABLE)
    .map(normalizeEntry)
    .filter((entry): entry is BonusLedgerEntry => entry !== null && entry.creatorId === id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

function persist(rows: BonusLedgerEntry[]): void {
  writeTable(BONUS_LEDGER_TABLE, rows as unknown as Record<string, unknown>[]);
}

export function addBonusEntry(creatorId: string, input: NewBonusEntryInput): BonusLedgerEntry | null {
  const ownerId = safeTrim(creatorId);
  const amount = Number(input.amountUsd);
  if (!ownerId || !Number.isFinite(amount) || amount === 0) return null;
  const now = new Date().toISOString();
  const entry: BonusLedgerEntry = {
    id: newEntryId(),
    creatorId: ownerId,
    kind: input.kind,
    title: safeTrim(input.title) || BONUS_KIND_LABEL[input.kind],
    amountUsd: round2(amount),
    date: safeTrim(input.date),
    status: input.status === 'paid' ? 'paid' : 'pending',
    createdAt: now,
    updatedAt: now,
  };
  persist([entry, ...loadBonusEntries(ownerId)]);
  return entry;
}

export function setBonusEntryStatus(id: string, status: 'pending' | 'paid'): boolean {
  const target = safeTrim(id);
  if (!target) return false;
  const all = readTable<Record<string, unknown>>(BONUS_LEDGER_TABLE)
    .map(normalizeEntry)
    .filter((entry): entry is BonusLedgerEntry => entry !== null);
  const index = all.findIndex((entry) => entry.id === target);
  if (index < 0 || all[index].status === status) return false;
  all[index] = { ...all[index], status, updatedAt: new Date().toISOString() };
  persist(all);
  return true;
}

export function deleteBonusEntry(id: string): boolean {
  const target = safeTrim(id);
  if (!target) return false;
  const all = readTable<Record<string, unknown>>(BONUS_LEDGER_TABLE)
    .map(normalizeEntry)
    .filter((entry): entry is BonusLedgerEntry => entry !== null);
  const kept = all.filter((entry) => entry.id !== target);
  if (kept.length === all.length) return false;
  persist(kept);
  return true;
}

/* ---------- Competition awards, mirrored read-only into the layer ---------- */

/* Competition cash bonuses are DERIVED from the awards ledger — they are never
   stored here and never edited here, so the two ledgers can never overwrite
   each other. Only cash_payout awards count; non-cash prizes are not money. */
export function competitionBonusEntries(awards: CompetitionAward[]): BonusLedgerEntry[] {
  return awards
    .filter((award) => award.payoutKind === 'cash_payout')
    .map((award) => ({
      id: 'award-' + safeTrim(award.id),
      creatorId: safeTrim(award.recipientId),
      kind: 'competition' as const,
      title: safeTrim(award.competitionTitle) || BONUS_KIND_LABEL.competition,
      amountUsd: round2(Number(award.cashPayoutUsd) || 0),
      date: safeTrim(award.awardedAtIso).slice(0, 10),
      status: award.status === 'paid' ? ('paid' as const) : ('pending' as const),
      createdAt: safeTrim(award.awardedAtIso),
      updatedAt: safeTrim(award.awardedAtIso),
    }))
    .filter((entry) => entry.creatorId !== '' && entry.amountUsd !== 0)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

/* ---------- Summary (the layer added on top of base payouts) ---------- */

export interface BonusKindTotals {
  pending: number;
  paid: number;
  total: number;
}

export interface BonusLayerSummary {
  byKind: Record<BonusKind, BonusKindTotals>;
  pending: number;
  paid: number;
  total: number;
}

function emptyKindTotals(): BonusKindTotals {
  return { pending: 0, paid: 0, total: 0 };
}

export function bonusLayerSummary(entries: BonusLedgerEntry[]): BonusLayerSummary {
  const byKind: Record<BonusKind, BonusKindTotals> = {
    competition: emptyKindTotals(),
    gift: emptyKindTotals(),
    adjustment: emptyKindTotals(),
  };
  let pending = 0;
  let paid = 0;
  for (const entry of entries) {
    const bucket = byKind[entry.kind];
    if (entry.status === 'paid') {
      bucket.paid += entry.amountUsd;
      paid += entry.amountUsd;
    } else {
      bucket.pending += entry.amountUsd;
      pending += entry.amountUsd;
    }
  }
  for (const kind of BONUS_KINDS) {
    byKind[kind].pending = round2(byKind[kind].pending);
    byKind[kind].paid = round2(byKind[kind].paid);
    byKind[kind].total = round2(byKind[kind].pending + byKind[kind].paid);
  }
  return {
    byKind,
    pending: round2(pending),
    paid: round2(paid),
    total: round2(pending + paid),
  };
}
