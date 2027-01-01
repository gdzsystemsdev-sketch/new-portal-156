/* Current portal role, shared so individual pages can enforce their own
   access guard (e.g. Admin Onboarding is admin-only). Persisted through the
   shared snapshot KV. */

import { readKV, writeKV } from '@/lib/snapshotStore';

export type PortalAccessRole = 'admin' | 'junior_admin' | 'model' | 'team';

const ROLE_KEY = 'minicookies_portal_role';

export function loadPortalRole(): PortalAccessRole {
  const saved = readKV<unknown>(ROLE_KEY, 'admin');
  return saved === 'junior_admin' || saved === 'model' || saved === 'team' ? saved : 'admin';
}

export function savePortalRole(role: PortalAccessRole): boolean {
  return writeKV(ROLE_KEY, role);
}

export function isAdminRole(role: PortalAccessRole): boolean {
  return role === 'admin' || role === 'junior_admin';
}
