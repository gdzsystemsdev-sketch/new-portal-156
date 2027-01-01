/* My Team & Coverage — Step 1 data model (per model record).
   Two fields, both defaulted safely on load and persisted through the shared
   snapshot store (minicookies_snapshot in localStorage, baseline
   projectSnapshot.json) so they export/import with projectSnapshot.json:

   - realAssignments : Admin-only actual staff map per platform/account and
     shift. NEVER read by the Model portal.
   - coverageDisplay : the model-facing projection with a displayMode
     ('mirror_real' | 'universal_preset' | 'custom_override') and per-platform
     slots for Streams, Off-Platform Apps and OnlyFans & Subscription
     Platforms.

   Zero Supabase, zero network. */

import { readKV, writeKV } from '@/lib/snapshotStore';
import { safeArr, safeObj, safeTrim } from '@/lib/strings';
import { newId } from '@/lib/modelSettings';
import { loadPlatformMetrics, normalizeActivityStatus } from '@/lib/modelStatistics';

/* ---------- Types ---------- */

export type CoverageDisplayMode = 'mirror_real' | 'universal_preset' | 'custom_override';

export const COVERAGE_DISPLAY_MODES: CoverageDisplayMode[] = [
  'mirror_real',
  'universal_preset',
  'custom_override',
];

export const COVERAGE_MODE_LABEL: Record<CoverageDisplayMode, string> = {
  mirror_real: 'Mirrored from agency',
  universal_preset: 'Universal preset',
  custom_override: 'Custom coverage',
};

export type CoverageArea = 'streams' | 'off_platform' | 'subscription';

export const COVERAGE_AREA_LABEL: Record<CoverageArea, string> = {
  streams: 'Streams',
  off_platform: 'Off-Platform Apps',
  subscription: 'OnlyFans & Subscription Platforms',
};

export type CoverageSlotStatus = 'covered' | 'needs_cover' | 'hidden';

export interface CoverageSlot {
  id: string;
  area: CoverageArea;
  platform: string;
  roleLabel: string;
  memberName: string;
  status: CoverageSlotStatus;
  /* Admin toggle (default OFF): when true, ONLY the role title shows on
     /model/coverage — never a staff name, handle, email or pay detail.
     When false the assignment stays strictly on the Admin-only
     Real Operational Roster side. */
  showRole: boolean;
}

export interface CoverageDisplay {
  displayMode: CoverageDisplayMode;
  presetLabel: string;
  slots: CoverageSlot[];
  updatedAt: string;
}

export interface RealAssignmentEntry {
  id: string;
  area: CoverageArea;
  platform: string;
  /** ISO yyyy-mm-dd when tied to a shift; '' for always-on account coverage. */
  shiftDate: string;
  role: string;
  memberId: string;
  memberName: string;
  note: string;
}

export interface RealAssignments {
  entries: RealAssignmentEntry[];
  updatedAt: string;
}

/* ---------- Storage keys (per model) ---------- */

const coverageKey = (creatorId: string) => 'minicookies_coverage_display_' + safeTrim(creatorId);
const realKey = (creatorId: string) => 'minicookies_real_assignments_' + safeTrim(creatorId);

/* ---------- Normalizers (defaulted safely on load) ---------- */

function normalizeArea(value: unknown): CoverageArea {
  const raw = safeTrim(value);
  if (raw === 'off_platform' || raw === 'subscription') return raw;
  return 'streams';
}

function normalizeSlotStatus(value: unknown): CoverageSlotStatus {
  const raw = safeTrim(value);
  if (raw === 'needs_cover' || raw === 'hidden') return raw;
  return 'covered';
}

function normalizeSlot(raw: unknown): CoverageSlot | null {
  const source = safeObj(raw);
  const platform = safeTrim(source.platform);
  if (!platform) return null;
  return {
    id: safeTrim(source.id) || newId(),
    area: normalizeArea(source.area),
    platform,
    roleLabel: safeTrim(source.roleLabel) || 'Team',
    memberName: safeTrim(source.memberName),
    status: normalizeSlotStatus(source.status),
    showRole: source.showRole === true,
  };
}

export function normalizeCoverageDisplay(raw: unknown): CoverageDisplay {
  const source = safeObj(raw);
  const mode = COVERAGE_DISPLAY_MODES.find((entry) => entry === source.displayMode) ?? 'mirror_real';
  return {
    displayMode: mode,
    presetLabel: safeTrim(source.presetLabel),
    slots: safeArr(source.slots, normalizeSlot),
    updatedAt: safeTrim(source.updatedAt),
  };
}

function normalizeRealEntry(raw: unknown): RealAssignmentEntry | null {
  const source = safeObj(raw);
  const platform = safeTrim(source.platform);
  const role = safeTrim(source.role);
  if (!platform || !role) return null;
  return {
    id: safeTrim(source.id) || newId(),
    area: normalizeArea(source.area),
    platform,
    shiftDate: safeTrim(source.shiftDate),
    role,
    memberId: safeTrim(source.memberId),
    memberName: safeTrim(source.memberName),
    note: safeTrim(source.note),
  };
}

export function normalizeRealAssignments(raw: unknown): RealAssignments {
  const source = safeObj(raw);
  return {
    entries: safeArr(source.entries, normalizeRealEntry),
    updatedAt: safeTrim(source.updatedAt),
  };
}

/* ---------- Loaders ---------- */

export function loadCoverageDisplay(creatorId: string): CoverageDisplay {
  return normalizeCoverageDisplay(readKV<unknown>(coverageKey(creatorId), null));
}

export function saveCoverageDisplay(creatorId: string, display: CoverageDisplay): boolean {
  return writeKV(coverageKey(creatorId), {
    ...display,
    slots: display.slots.map((slot) => ({ ...slot, id: slot.id || newId() })),
    updatedAt: new Date().toISOString(),
  });
}

/* Admin-only — the Model portal never calls this. */
export function loadRealAssignments(creatorId: string): RealAssignments {
  return normalizeRealAssignments(readKV<unknown>(realKey(creatorId), null));
}

/* Admin-only — the Model portal never calls this. */
export function saveRealAssignments(creatorId: string, assignments: RealAssignments): boolean {
  return writeKV(realKey(creatorId), {
    ...assignments,
    entries: assignments.entries.map((entry) => ({ ...entry, id: entry.id || newId() })),
    updatedAt: new Date().toISOString(),
  });
}

/* Both fields for one model record, defaulted safely — used by any surface
   that needs the full pair without knowing whether it was saved before. */
export function coverageFieldsFor(creatorId: string): {
  realAssignments: RealAssignments;
  coverageDisplay: CoverageDisplay;
} {
  const id = safeTrim(creatorId);
  return {
    realAssignments: id ? loadRealAssignments(id) : { entries: [], updatedAt: '' },
    coverageDisplay: id
      ? loadCoverageDisplay(id)
      : { displayMode: 'mirror_real', presetLabel: '', slots: [], updatedAt: '' },
  };
}

/* ---------- Active-platform source of truth ----------
   The Platforms & Categories activity statuses (Admin Statistics) are the
   ONLY source for which platforms /model/coverage may show. Platforms whose
   status is not 'Active' never appear on the model-facing display. */

export const COVERAGE_UNIVERSAL_ROLES: Record<CoverageArea, string[]> = {
  streams: ['Coach', 'Tech Support', 'Profile Operator', 'Stream Chatter', 'Manager'],
  off_platform: ['Chatter 1 (Shift 1)', 'Chatter 2 (Shift 2)', 'Chatter 3 (Shift 3)'],
  subscription: ['Chatter 1', 'Chatter 2', 'Chatter 3', 'Profile Operator', 'Coach', 'Manager'],
};

/* Legacy lumped card from before streaming platforms were listed individually. */
const LEGACY_LUMP_PLATFORM = 'All Streaming Platforms';

export function activePlatformsFor(creatorId: string): Record<CoverageArea, string[]> {
  const result: Record<CoverageArea, string[]> = { streams: [], off_platform: [], subscription: [] };
  const id = safeTrim(creatorId);
  if (!id) return result;
  loadPlatformMetrics(id).forEach((metric) => {
    if (normalizeActivityStatus(metric.status) !== 'Active') return;
    const platform = safeTrim(metric.platform);
    if (!platform) return;
    if (metric.category === 'Streaming') result.streams.push(platform);
    else if (metric.category === 'Off-Platform') result.off_platform.push(platform);
    else if (metric.category === 'Subscriptions') result.subscription.push(platform);
  });
  return result;
}

export function countActivePlatforms(creatorId: string): number {
  const active = activePlatformsFor(creatorId);
  return active.streams.length + active.off_platform.length + active.subscription.length;
}

/* One full role set per ACTIVE platform (each streaming platform gets its own
   card — never a lumped 'All Streaming Platforms' entry). */
export function buildUniversalSlots(creatorId: string): CoverageSlot[] {
  const active = activePlatformsFor(creatorId);
  const slots: CoverageSlot[] = [];
  (Object.keys(COVERAGE_UNIVERSAL_ROLES) as CoverageArea[]).forEach((area) => {
    active[area].forEach((platform) => {
      COVERAGE_UNIVERSAL_ROLES[area].forEach((roleLabel) => {
        slots.push({ id: newId(), area, platform, roleLabel, memberName: '', status: 'covered', showRole: false });
      });
    });
  });
  return slots;
}

/* Reconciles the model-facing display with the current Active platform
   statuses: drops slots for platforms that lost Active status (plus the
   legacy lumped streaming card) and adds the full role set for platforms
   that became active without any slots. Existing slots (custom roles,
   aliases, hidden/needs_cover state) are preserved untouched. Writes
   coverageDisplay ONLY — realAssignments is never touched. No-op when
   nothing changed, so it is safe to run on every snapshot change. */
export function syncCoverageDisplayToActivePlatforms(creatorId: string): CoverageDisplay | null {
  const id = safeTrim(creatorId);
  if (!id) return null;
  const display = loadCoverageDisplay(id);
  if (display.slots.length === 0) return display;
  const active = activePlatformsFor(id);
  const activeSet = new Set([...active.streams, ...active.off_platform, ...active.subscription]);
  const surviving = display.slots.filter(
    (slot) => slot.platform !== LEGACY_LUMP_PLATFORM && activeSet.has(slot.platform)
  );
  const covered = new Set(surviving.map((slot) => slot.area + '\u0000' + slot.platform));
  const additions: CoverageSlot[] = [];
  (Object.keys(COVERAGE_UNIVERSAL_ROLES) as CoverageArea[]).forEach((area) => {
    active[area].forEach((platform) => {
      if (covered.has(area + '\u0000' + platform)) return;
      COVERAGE_UNIVERSAL_ROLES[area].forEach((roleLabel) => {
        additions.push({ id: newId(), area, platform, roleLabel, memberName: '', status: 'covered', showRole: false });
      });
    });
  });
  const slots = [...surviving, ...additions];
  if (slots.length === display.slots.length) return display;
  const next: CoverageDisplay = { ...display, slots };
  saveCoverageDisplay(id, next);
  return next;
}

/* ---------- Model-facing summary helpers ----------
   These read ONLY slot data. Never expose displayMode, needs_cover/hidden
   internals, realAssignments or staff identity to the Model portal. */

export interface CoverageModelSummary {
  /** Distinct platforms that have at least one visible (non-hidden) slot. */
  activePlatforms: number;
  /** Visible slots that are filled with a team member. */
  filledSlots: number;
  /** Total visible role slots across all areas. */
  totalSlots: number;
  /** True when every visible slot is filled and there is at least one. */
  allCovered: boolean;
  /** True when nothing has been set up yet. */
  empty: boolean;
}

/* The model-facing slot list: hidden slots and slots whose "Show Role on
   Model's Team Page" toggle is OFF never leave the admin roster side. */
export function modelVisibleSlots(display: CoverageDisplay | null): CoverageSlot[] {
  return (display?.slots ?? []).filter(
    (slot) => slot.status !== 'hidden' && slot.showRole === true
  );
}

export function coverageModelSummary(display: CoverageDisplay | null): CoverageModelSummary {
  const slots = modelVisibleSlots(display);
  const platforms = new Set(slots.map((slot) => slot.platform));
  const filledSlots = slots.filter((slot) => slot.status === 'covered').length;
  return {
    activePlatforms: platforms.size,
    filledSlots,
    totalSlots: slots.length,
    allCovered: slots.length > 0 && filledSlots === slots.length,
    empty: slots.length === 0,
  };
}

/* Model-facing summary for the dashboard pill: a short status line. */
export function coverageSummaryLine(display: CoverageDisplay | null): string {
  const summary = coverageModelSummary(display);
  if (summary.empty) return 'Team coverage being set up';
  if (summary.allCovered) return 'All Platforms Covered';
  return summary.filledSlots + ' of ' + summary.totalSlots + ' Roles Covered';
}
