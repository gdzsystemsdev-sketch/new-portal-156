/* Notifications store — cross-portal inbox for Admin / Team / Model.
   100% local-only: persisted in localStorage under a dedicated key so it
   never collides with the per-feature minicookies_* keys, with hydrate /
   export helpers so a projectSnapshot.json import/export round-trip keeps
   notifications without wiping anything else. Zero Supabase, zero network.

   Security guard: emitNotification() redacts credential / password / secret
   / payout-rate strings from label + detail before anything is stored, and
   blocks the emission entirely when nothing readable remains. */

import { safeTrim } from '@/lib/strings';

/* ---------- Canonical types ---------- */

export type PortalRole = 'admin' | 'team' | 'model';

export type NotificationKind = 'info' | 'action_required';

export type SectionKey =
  | 'notes'
  | 'requests'
  | 'tasks'
  | 'onboarding'
  | 'verification'
  | 'coverage'
  | 'platforms'
  | 'folders'
  | 'team'
  | 'general';

export const SECTION_KEYS: SectionKey[] = [
  'notes',
  'requests',
  'tasks',
  'onboarding',
  'verification',
  'coverage',
  'platforms',
  'folders',
  'team',
  'general',
];

export interface NotificationItem {
  id: string;
  createdAt: string; // ISO
  actorRole: PortalRole;
  actorId?: string;
  targetPortal: PortalRole;
  targetMemberId?: string;
  targetModelId?: string;
  sectionKey: SectionKey;
  route: string;
  label: string;
  detail?: string;
  kind: NotificationKind;
  dedupeKey?: string;
  readBy: string[];
  resolvedAt?: string;
}

export interface SectionCounts {
  unread: number;
  actionRequired: number;
}

export interface NotificationCounts {
  unreadTotal: number;
  actionRequiredTotal: number;
  bySection: Record<SectionKey, SectionCounts>;
}

export interface NotificationScope {
  sectionKey?: SectionKey;
  modelId?: string;
  memberId?: string;
  /** Resolved items are hidden from lists/counts unless this is true. */
  includeResolved?: boolean;
}

export type NotificationInput = Omit<NotificationItem, 'id' | 'createdAt' | 'readBy'> & {
  id?: string;
  createdAt?: string;
};

export type NotificationListener = (items: NotificationItem[]) => void;

/* ---------- Persistence ---------- */

const STORAGE_KEY = 'minicookies_notifications_v1';
const DEDUPE_WINDOW_MS = 2 * 60 * 1000;
const MAX_ITEMS = 500;

function readStore(): NotificationItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is NotificationItem =>
        !!item && typeof item === 'object' && safeTrim((item as NotificationItem).id) !== ''
    );
  } catch {
    return [];
  }
}

function writeStore(items: NotificationItem[]): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

/* In-memory mirror, loaded lazily on first access. */
let cache: NotificationItem[] | null = null;

function state(): NotificationItem[] {
  if (cache === null) cache = readStore();
  return cache;
}

function persist(items: NotificationItem[]): boolean {
  cache = items;
  return writeStore(items);
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'notif-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function normalizeSection(value: unknown): SectionKey {
  const raw = safeTrim(value);
  return (SECTION_KEYS as string[]).includes(raw) ? (raw as SectionKey) : 'general';
}

function normalizePortal(value: unknown): PortalRole {
  const raw = safeTrim(value);
  return raw === 'team' || raw === 'model' ? raw : 'admin';
}

function normalizeKind(value: unknown): NotificationKind {
  return safeTrim(value) === 'action_required' ? 'action_required' : 'info';
}

function normalizeItem(raw: unknown): NotificationItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const id = safeTrim(source.id);
  if (!id) return null;
  return {
    id,
    createdAt: safeTrim(source.createdAt) || new Date(0).toISOString(),
    actorRole: normalizePortal(source.actorRole),
    actorId: safeTrim(source.actorId) || undefined,
    targetPortal: normalizePortal(source.targetPortal),
    targetMemberId: safeTrim(source.targetMemberId) || undefined,
    targetModelId: safeTrim(source.targetModelId) || undefined,
    sectionKey: normalizeSection(source.sectionKey),
    route: safeTrim(source.route) || '/',
    label: safeTrim(source.label),
    detail: safeTrim(source.detail) || undefined,
    kind: normalizeKind(source.kind),
    dedupeKey: safeTrim(source.dedupeKey) || undefined,
    readBy: Array.isArray(source.readBy)
      ? source.readBy.map((entry) => safeTrim(entry)).filter(Boolean)
      : [],
    resolvedAt: safeTrim(source.resolvedAt) || undefined,
  };
}

/* ---------- Security / redaction guard ---------- */

/* Labeled secrets: "password: hunter2", "api_key=sk-..." etc. */
const LABELED_SECRET =
  /(\b(?:password|passwd|pwd|pass(?:word)?|secret|api[\s_-]?key|access[\s_-]?token|credential(?:s)?|wallet[\s_-]?address|private[\s_-]?key|seed[\s_-]?phrase|iban|bic|swift|cvv|card[\s_-]?number)\b\s*(?:[:=]\s*)?)(\S+)/gi;
/* Long opaque tokens / hashes / wallet-style hex strings. */
const OPAQUE_TOKEN = /\b(?:0x)?[0-9a-fA-F]{32,}\b/g;
/* Payout-rate figures: "$12/hr", "15 USD per hour", "50% commission". */
const HOURLY_RATE = /\$?\s?\d+(?:[.,]\d+)?\s*(?:usd|eur|gbp)?\s*(?:\/|per\s+)\s*h(?:r|our)s?\b/gi;
const COMMISSION_RATE = /\b\d+(?:[.,]\d+)?\s?%\s*(?:commission|split|cut|of\s+(?:the\s+)?(?:gross|revenue|sales))?/gi;
const REDACTED = '[redacted]';

export function redactSensitiveText(value: string): string {
  let text = safeTrim(value);
  if (!text) return '';
  text = text.replace(LABELED_SECRET, (_match: string, prefix: string) => prefix + REDACTED);
  text = text.replace(OPAQUE_TOKEN, REDACTED);
  text = text.replace(HOURLY_RATE, REDACTED);
  text = text.replace(COMMISSION_RATE, REDACTED);
  return text;
}

/* ---------- Viewer identity & visibility ---------- */

export interface ViewerIdentity {
  role: PortalRole;
  id: string;
}

/* "admin", "admin:jules", "team:<memberId>", "model:<modelId>". */
export function parseViewer(viewer: string): ViewerIdentity {
  const raw = safeTrim(viewer);
  if (raw.startsWith('team:')) return { role: 'team', id: raw.slice(5).trim() };
  if (raw.startsWith('model:')) return { role: 'model', id: raw.slice(6).trim() };
  return { role: 'admin', id: raw.replace(/^admin:?/, '').trim() };
}

/* True when the viewer personally performed the action that produced this
   item: same portal role, and the same model/member id when the viewer has
   one. Admin is a single actor, so any admin-portal item emitted by the
   admin role is the acting admin's own action. */
function isSelfActor(item: NotificationItem, identity: ViewerIdentity): boolean {
  if (item.actorRole !== identity.role) return false;
  if (identity.role === 'admin') return true;
  return safeTrim(item.actorId) === identity.id;
}

export function isVisibleTo(item: NotificationItem, viewer: string): boolean {
  const identity = parseViewer(viewer);
  /* Never show a viewer their own action, in any portal. */
  if (isSelfActor(item, identity)) return false;
  if (identity.role === 'admin') {
    /* Admin sees only items explicitly routed to the admin portal. */
    return item.targetPortal === 'admin';
  }
  if (identity.role === 'team') {
    if (item.targetPortal !== 'team') return false;
    if (item.targetMemberId && item.targetMemberId !== identity.id) return false;
    return true;
  }
  /* Model viewers see only items explicitly targeted at their creator id —
     untargeted model-portal items are never shown. */
  return item.targetPortal === 'model' && item.targetModelId === identity.id;
}

function inScope(item: NotificationItem, scope: NotificationScope | undefined): boolean {
  if (!scope) return true;
  if (scope.sectionKey && item.sectionKey !== scope.sectionKey) return false;
  if (scope.modelId && item.targetModelId !== scope.modelId) return false;
  if (scope.memberId && item.targetMemberId !== scope.memberId) return false;
  return true;
}

function isUnresolved(item: NotificationItem): boolean {
  return safeTrim(item.resolvedAt) === '';
}

/* ---------- Deduplication ---------- */

function findDuplicate(input: NotificationInput, items: NotificationItem[]): NotificationItem | null {
  const key = safeTrim(input.dedupeKey);
  if (!key) return null;
  const cutoff = Date.now() - DEDUPE_WINDOW_MS;
  return (
    items.find((item) => {
      if (safeTrim(item.dedupeKey) !== key) return false;
      if (!isUnresolved(item)) return false;
      const created = Date.parse(item.createdAt);
      return Number.isFinite(created) && created >= cutoff;
    }) ?? null
  );
}

/* ---------- Actions ---------- */

export function emitNotification(input: NotificationInput): NotificationItem | null {
  const label = redactSensitiveText(input.label);
  if (!label) return null; // nothing readable survived redaction — block
  const detail = redactSensitiveText(input.detail ?? '');

  const items = state();
  const duplicate = findDuplicate(input, items);
  if (duplicate) {
    /* Refresh the unresolved duplicate in place instead of stacking a new one. */
    const next = items.map((item) =>
      item.id === duplicate.id
        ? {
            ...item,
            label,
            detail: detail || item.detail,
            kind: normalizeKind(input.kind),
            route: safeTrim(input.route) || item.route,
          }
        : item
    );
    persist(next);
    notifyListeners();
    return next.find((item) => item.id === duplicate.id) ?? null;
  }

  const item = normalizeItem({
    ...input,
    id: safeTrim(input.id) || newId(),
    createdAt: safeTrim(input.createdAt) || new Date().toISOString(),
    label,
    detail,
    readBy: [],
  });
  if (!item) return null;

  const next = trimToCap([item, ...items]);
  persist(next);
  notifyListeners();
  return item;
}

export function markRead(id: string, viewerKey: string): boolean {
  const target = safeTrim(id);
  const viewer = safeTrim(viewerKey);
  if (!target || !viewer) return false;
  const items = state();
  const item = items.find((entry) => entry.id === target);
  if (!item || item.readBy.includes(viewer)) return false;
  const next = items.map((entry) =>
    entry.id === target ? { ...entry, readBy: [...entry.readBy, viewer] } : entry
  );
  persist(next);
  notifyListeners();
  return true;
}

export function markSectionRead(viewerKey: string, sectionKey: SectionKey, modelId?: string): boolean {
  const viewer = safeTrim(viewerKey);
  const section = normalizeSection(sectionKey);
  if (!viewer) return false;
  const items = state();
  let changed = false;
  const next = items.map((item) => {
    if (item.sectionKey !== section) return item;
    if (!isVisibleTo(item, viewer)) return item;
    if (modelId && item.targetModelId !== safeTrim(modelId)) return item;
    if (item.readBy.includes(viewer)) return item;
    changed = true;
    return { ...item, readBy: [...item.readBy, viewer] };
  });
  if (!changed) return false;
  persist(next);
  notifyListeners();
  return true;
}

export function markAllRead(viewerKey: string, scope?: NotificationScope): boolean {
  const viewer = safeTrim(viewerKey);
  if (!viewer) return false;
  const items = state();
  let changed = false;
  const next = items.map((item) => {
    if (!isVisibleTo(item, viewer) || !inScope(item, scope)) return item;
    if (item.readBy.includes(viewer)) return item;
    changed = true;
    return { ...item, readBy: [...item.readBy, viewer] };
  });
  if (!changed) return false;
  persist(next);
  notifyListeners();
  return true;
}

export function resolveNotification(id: string): NotificationItem | null {
  const target = safeTrim(id);
  if (!target) return null;
  const items = state();
  const index = items.findIndex((entry) => entry.id === target);
  if (index < 0 || !isUnresolved(items[index])) return null;
  const next = [...items];
  next[index] = { ...next[index], resolvedAt: new Date().toISOString() };
  persist(next);
  notifyListeners();
  return next[index];
}

export function clearResolved(): number {
  const items = state();
  const kept = items.filter((item) => isUnresolved(item));
  const removed = items.length - kept.length;
  if (removed === 0) return 0;
  persist(kept);
  notifyListeners();
  return removed;
}

/* ---------- Selectors ---------- */

export function getScopedNotifications(
  viewer: string,
  scope?: NotificationScope
): NotificationItem[] {
  return state()
    .filter((item) => isVisibleTo(item, viewer))
    .filter((item) => inScope(item, scope))
    .filter((item) => scope?.includeResolved === true || isUnresolved(item))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

export function getNotificationCounts(
  viewer: string,
  scope?: NotificationScope
): NotificationCounts {
  const bySection = {} as Record<SectionKey, SectionCounts>;
  for (const key of SECTION_KEYS) bySection[key] = { unread: 0, actionRequired: 0 };

  let unreadTotal = 0;
  let actionRequiredTotal = 0;

  for (const item of state()) {
    if (!isVisibleTo(item, viewer) || !inScope(item, scope)) continue;
    if (!isUnresolved(item)) continue;
    const unread = !item.readBy.includes(safeTrim(viewer));
    if (!unread) continue;
    unreadTotal += 1;
    bySection[item.sectionKey].unread += 1;
    if (item.kind === 'action_required') {
      actionRequiredTotal += 1;
      bySection[item.sectionKey].actionRequired += 1;
    }
  }
  return { unreadTotal, actionRequiredTotal, bySection };
}

export function subscribeNotifications(listener: NotificationListener): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key && event.key !== STORAGE_KEY) return;
    cache = readStore();
    listener(state());
  };
  window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

const listeners = new Set<NotificationListener>();

function notifyListeners(): void {
  const items = state();
  listeners.forEach((listener) => listener(items));
}

/* ---------- Snapshot round-trip helpers ---------- */

const SNAPSHOT_SLICE_KEY = 'notifications';

/* Merge notifications found inside a projectSnapshot.json (or a previously
   exported slice) into the live store. Existing items are never wiped —
   unknown ids are appended, known ids are left untouched. Accepts any of:
   the exported slice, a raw NotificationItem[], or a full snapshot with a
   `notifications` slice or a kv entry under the storage key. Returns how
   many items were imported. */
export function hydrateFromSnapshot(snapshot: unknown): number {
  let source: unknown = snapshot;
  if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    const container = snapshot as Record<string, unknown>;
    if (container[SNAPSHOT_SLICE_KEY] !== undefined) source = container[SNAPSHOT_SLICE_KEY];
    else if (
      container.kv &&
      typeof container.kv === 'object' &&
      (container.kv as Record<string, unknown>)[STORAGE_KEY] !== undefined
    ) {
      source = (container.kv as Record<string, unknown>)[STORAGE_KEY];
    } else if (container.items !== undefined) {
      source = container.items;
    }
  }
  const raw = Array.isArray(source) ? source : [];
  const incoming = raw
    .map((entry) => normalizeItem(entry))
    .filter((item): item is NotificationItem => item !== null);
  if (incoming.length === 0) return 0;

  const items = state();
  const knownIds = new Set(items.map((item) => item.id));
  const additions = incoming
    .filter((item) => !knownIds.has(item.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (additions.length === 0) return 0;

  persist(trimToCap([...additions, ...items]));
  notifyListeners();
  return additions.length;
}

/* The slice embedded into projectSnapshot.json on export — a plain object
   so it drops into the snapshot JSON without touching any other key. */
export function exportToSnapshotSlice(): { notifications: NotificationItem[] } {
  return { [SNAPSHOT_SLICE_KEY]: state() };
}

/* ---------- Housekeeping ---------- */

/* Keeps the newest MAX_ITEMS, protecting unread items from eviction: fully
   read items drop first, then resolved ones, then the oldest remainder. */
function trimToCap(items: NotificationItem[]): NotificationItem[] {
  if (items.length <= MAX_ITEMS) return items;
  const sortNewestFirst = (a: NotificationItem, b: NotificationItem) =>
    b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
  const unread = items.filter((item) => !item.readBy.length || isUnresolved(item));
  const droppable = items
    .filter((item) => item.readBy.length > 0 && !isUnresolved(item))
    .sort(sortNewestFirst);
  const keep = Math.max(0, MAX_ITEMS - unread.length);
  return [...unread, ...droppable.slice(0, keep)].sort(sortNewestFirst);
}
