/* Extended team-role options + Delegated Access toggles for the
   "Promote / Manage Roles & Access" drawer. Custom roles are stored globally
   (one snapshot KV entry, mirrored to localStorage and exported with
   projectSnapshot.json) so every team member's drawer shows the same list.
   Zero Supabase, zero network. */

import { readKV, writeKV } from '@/lib/snapshotStore';
import { safeTrim } from '@/lib/strings';
import { TEAM_ROLES } from '@/lib/teamOnboarding';

/* Core roles plus the two new default chatting roles. */
export const EXTENDED_DEFAULT_ROLES: string[] = [...TEAM_ROLES, 'Chatting Manager', 'Chatting Trainer'];

export const EXTENDED_DEFAULT_SET = new Set(EXTENDED_DEFAULT_ROLES.map((role) => role.toLowerCase()));

const CUSTOM_ROLES_KEY = 'minicookies_team_custom_roles';

export function loadCustomRoles(): string[] {
  const parsed = readKV<unknown>(CUSTOM_ROLES_KEY, []);
  if (!Array.isArray(parsed)) return [];
  const seen = new Set(EXTENDED_DEFAULT_SET);
  const out: string[] = [];
  for (const raw of parsed) {
    const name = safeTrim(raw);
    const lower = name.toLowerCase();
    if (!name || seen.has(lower)) continue;
    seen.add(lower);
    out.push(name);
  }
  return out;
}

/* Adds a custom role (case-insensitive dedupe) and returns the full new list. */
export function addCustomRole(name: string): string[] {
  const trimmed = safeTrim(name);
  if (!trimmed) return loadCustomRoles();
  const current = loadCustomRoles();
  const lower = trimmed.toLowerCase();
  if (EXTENDED_DEFAULT_SET.has(lower)) return current;
  if (current.some((role) => role.toLowerCase() === lower)) return current;
  const next = [trimmed, ...current];
  writeKV(CUSTOM_ROLES_KEY, next);
  return next;
}

export function removeCustomRole(name: string): string[] {
  const target = safeTrim(name).toLowerCase();
  const current = loadCustomRoles();
  const next = current.filter((role) => role.toLowerCase() !== target);
  writeKV(CUSTOM_ROLES_KEY, next);
  return next;
}

/* Full selectable list: defaults first, then admin-invented roles. */
export function allRoleOptions(customRoles?: string[]): string[] {
  return [...EXTENDED_DEFAULT_ROLES, ...(customRoles ?? loadCustomRoles())];
}

/* ---------- Delegated Access (replaces free-text permission overrides) ---------- */

export interface DelegatedAccessItem {
  key: string;
  label: string;
  note: string;
}

export const DELEGATED_ACCESS_ITEMS: DelegatedAccessItem[] = [
  {
    key: 'assign_chatters',
    label: 'Assign Chatters to Models',
    note: 'For assigned models only',
  },
  {
    key: 'view_model_profiles',
    label: 'View Model Profiles & Info',
    note: 'Profile, setup, notes for assigned models — no passwords',
  },
  {
    key: 'view_team_roster',
    label: 'View Team Roster',
    note: 'Contact info & roles — no pay rates or compensation',
  },
  {
    key: 'manage_schedules',
    label: 'Manage Schedules & Shifts',
    note: 'Create/edit shifts for assigned models',
  },
  {
    key: 'manage_onboarding',
    label: 'Manage Onboarding Pipeline',
    note: 'View/update applicant stages on /onboarding',
  },
];

/* Toggles from a member's stored permissions — an item is ON when its label
   is present. Unknown legacy free-text values are ignored (dropped on save). */
export function delegatedAccessFrom(permissions: string[]): Record<string, boolean> {
  const stored = new Set((Array.isArray(permissions) ? permissions : []).map((p) => safeTrim(p)));
  const toggles: Record<string, boolean> = {};
  for (const item of DELEGATED_ACCESS_ITEMS) {
    toggles[item.key] = stored.has(item.label);
  }
  return toggles;
}

/* The permission strings persisted for a member: the labels of every ON item. */
export function delegatedAccessToPermissions(toggles: Record<string, boolean>): string[] {
  return DELEGATED_ACCESS_ITEMS.filter((item) => toggles[item.key] === true).map((item) => item.label);
}
