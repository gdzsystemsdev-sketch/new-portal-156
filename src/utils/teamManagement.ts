/* Admin-only team-member removal — 100% local-first (snapshot store +
   localStorage). Removing a member deletes ONLY their team_onboarding
   record. Every historical row that references the member (schedule shifts,
   payouts, time off, ID docs, awards, revenue & CSV data) is left
   untouched, so past totals and attribution always survive. Removed members
   are remembered in a small registry so read-only history views can show
   "[Name] (Removed)". Zero Supabase, zero network. */

import { readKV, writeKV, writeTable } from '@/lib/snapshotStore';
import { safeTrim } from '@/lib/strings';
import { todayDdMmYyyy, type TeamOnboardingRecord } from '@/lib/teamOnboarding';

export const REMOVED_TEAM_MEMBERS_KEY = 'minicookies_removed_team_members';

export interface RemovedTeamMemberRecord {
  id: string;
  fullName: string;
  roles: string[];
  requestedRole: string;
  /** Strict dd/mm/yyyy. */
  removedAt: string;
}

export type RemoveMemberRejection = 'self' | 'not_found';

export interface RemoveMemberResult {
  ok: boolean;
  rejected: RemoveMemberRejection | null;
  /** The next list with the member removed (unchanged input on rejection). */
  members: TeamOnboardingRecord[];
  removed: TeamOnboardingRecord | null;
}

/* The admin portal acts as a single admin identity; this id can never match
   a real team_onboarding record id, but the self-deletion guard is enforced
   end-to-end anyway. */
export const CURRENT_ADMIN_ID = 'admin';

/* Pure removal helper: validates the guardrails and returns the next list
   without mutating anything. Rejections:
   - 'self'      → the target id is the currently signed-in admin account
   - 'not_found' → no member with that id exists in the active list */
export function removeTeamMember(
  members: TeamOnboardingRecord[],
  memberId: string,
  currentUserId: string
): RemoveMemberResult {
  const targetId = safeTrim(memberId);
  const actingId = safeTrim(currentUserId);
  if (actingId !== '' && targetId === actingId) {
    return { ok: false, rejected: 'self', members, removed: null };
  }
  const index = members.findIndex((member) => safeTrim(member.id) === targetId);
  if (index < 0) return { ok: false, rejected: 'not_found', members, removed: null };
  const removed = members[index];
  return {
    ok: true,
    rejected: null,
    members: members.filter((member) => safeTrim(member.id) !== targetId),
    removed,
  };
}

/* Writes the active team list. Nothing else is ever written. */
export function persistTeamMembers(members: TeamOnboardingRecord[]): boolean {
  writeTable('team_onboarding', members as unknown as Record<string, unknown>[]);
  return true;
}

/* ---------- Removed-member registry (attribution only) ---------- */

export function loadRemovedMembers(): RemovedTeamMemberRecord[] {
  const parsed = readKV<unknown>(REMOVED_TEAM_MEMBERS_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((raw): RemovedTeamMemberRecord | null => {
      if (!raw || typeof raw !== 'object') return null;
      const row = raw as Record<string, unknown>;
      const id = safeTrim(row.id);
      if (!id) return null;
      return {
        id,
        fullName: safeTrim(row.fullName),
        roles: Array.isArray(row.roles)
          ? row.roles.map((role) => safeTrim(role)).filter(Boolean)
          : [],
        requestedRole: safeTrim(row.requestedRole),
        removedAt: safeTrim(row.removedAt),
      };
    })
    .filter((row): row is RemovedTeamMemberRecord => row !== null);
}

function rememberRemovedMember(member: TeamOnboardingRecord): void {
  const id = safeTrim(member.id);
  if (!id) return;
  const registry = loadRemovedMembers();
  if (registry.some((row) => row.id === id)) return;
  registry.unshift({
    id,
    fullName: safeTrim(member.fullName),
    roles: member.roles ?? [],
    requestedRole: safeTrim(member.requestedRole),
    removedAt: todayDdMmYyyy(),
  });
  writeKV(REMOVED_TEAM_MEMBERS_KEY, registry);
}

/* Full removal flow for the admin page: validates, records the attribution
   entry, then persists the new list. Use removeTeamMember() directly for a
   pure / dry-run removal. */
export function deleteTeamMember(
  members: TeamOnboardingRecord[],
  memberId: string,
  currentUserId: string
): RemoveMemberResult {
  const result = removeTeamMember(members, memberId, currentUserId);
  if (!result.ok || !result.removed) return result;
  rememberRemovedMember(result.removed);
  persistTeamMembers(result.members);
  return result;
}

/* "[Name] (Removed)" for read-only history views; null when the id is not in
   the registry (still an active member, or never existed). */
export function removedMemberLabel(memberId: string): string | null {
  const id = safeTrim(memberId);
  if (!id) return null;
  const record = loadRemovedMembers().find((row) => row.id === id);
  if (!record) return null;
  const name = record.fullName || record.requestedRole || 'Team member';
  return name + ' (Removed)';
}
