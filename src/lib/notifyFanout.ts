/* Multi-recipient notification fan-out for creator-facing actions.
   A NotificationItem has a single target, so routing to Admin AND every
   assigned team member means several emitNotification() calls with distinct
   dedupe keys. Team members only receive a copy when they are approved,
   assigned to the creator, and hold the delegated permission that covers
   the notification's section. */

import {
  emitNotification,
  type NotificationKind,
  type SectionKey,
} from '@/state/notificationsStore';
import { loadTeamRecords } from '@/lib/teamOnboarding';
import { delegatedAccessFrom } from '@/lib/teamRoles';
import { safeTrim } from '@/lib/strings';

/* Which delegated-access toggle covers each notification section. Sections
   without an entry are not permission-gated. */
const SECTION_PERMISSION: Partial<Record<SectionKey, string>> = {
  folders: 'view_model_profiles',
  platforms: 'view_model_profiles',
  notes: 'view_model_profiles',
  onboarding: 'view_model_profiles',
  verification: 'view_model_profiles',
  coverage: 'manage_schedules',
  tasks: 'assign_chatters',
  team: 'view_team_roster',
};

export interface CreatorActionNotice {
  actorRole: 'model' | 'team' | 'admin';
  actorId: string;
  creatorId: string;
  sectionKey: SectionKey;
  route: string;
  label: string;
  detail?: string;
  kind: NotificationKind;
  dedupeKey?: string;
}

/* Model/team action on a specific creator → Admin copy (so Admin sees which
   creator it came from) + one copy per qualifying assigned team member.
   The acting team member never receives a copy of their own action. */
export function notifyCreatorAction(input: CreatorActionNotice): void {
  const creatorId = safeTrim(input.creatorId);
  if (!creatorId) return;

  emitNotification({
    actorRole: input.actorRole,
    actorId: input.actorId,
    targetPortal: 'admin',
    targetModelId: creatorId,
    sectionKey: input.sectionKey,
    route: input.route,
    label: input.label,
    detail: input.detail,
    kind: input.kind,
    dedupeKey: (input.dedupeKey ?? '') ? input.dedupeKey + ':admin' : '',
  });

  const permission = SECTION_PERMISSION[input.sectionKey];
  const members = loadTeamRecords().filter((member) => {
    if (member.status !== 'approved') return false;
    if (member.id.startsWith('sandbox-team-')) return false;
    if (!member.assignedModels.includes(creatorId)) return false;
    if (member.id === safeTrim(input.actorId)) return false;
    if (!permission) return true;
    return delegatedAccessFrom(member.permissions)[permission] === true;
  });

  for (const member of members) {
    emitNotification({
      actorRole: input.actorRole,
      actorId: input.actorId,
      targetPortal: 'team',
      targetMemberId: member.id,
      targetModelId: creatorId,
      sectionKey: input.sectionKey,
      route: input.route,
      label: input.label,
      detail: input.detail,
      kind: input.kind,
      dedupeKey: (input.dedupeKey ?? '') ? input.dedupeKey + ':team:' + member.id : '',
    });
  }
}
