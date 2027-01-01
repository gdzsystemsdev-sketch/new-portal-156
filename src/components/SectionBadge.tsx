import { useEffect, useState } from 'react';
import {
  getNotificationCounts,
  subscribeNotifications,
  type NotificationCounts,
  type SectionKey,
} from '@/state/notificationsStore';

export type SectionBadgeMode = 'pill' | 'dot' | 'compact';

/* Live unread/action-required counts for a viewer, optionally narrowed to
   one section. Re-runs on any store change (same tab or cross-tab). */
export function useNotificationCounts(
  viewer: string,
  sectionKey?: SectionKey
): NotificationCounts {
  const [counts, setCounts] = useState<NotificationCounts>(() =>
    getNotificationCounts(viewer, sectionKey ? { sectionKey } : undefined)
  );

  useEffect(() => {
    const update = () =>
      setCounts(getNotificationCounts(viewer, sectionKey ? { sectionKey } : undefined));
    update();
    const unsubscribe = subscribeNotifications(update);
    const onFocus = () => update();
    window.addEventListener('focus', onFocus);
    return () => {
      unsubscribe();
      window.removeEventListener('focus', onFocus);
    };
  }, [viewer, sectionKey]);

  return counts;
}

function formatCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}

interface SectionBadgeProps {
  viewer: string;
  sectionKey?: SectionKey;
  mode?: SectionBadgeMode;
}

/* Unread badge. Amber when any unread item needs action, green for plain
   unread info. Renders nothing when there is nothing unread. */
export default function SectionBadge({ viewer, sectionKey, mode = 'pill' }: SectionBadgeProps) {
  const counts = useNotificationCounts(viewer, sectionKey);
  const section = sectionKey ? counts.bySection[sectionKey] : null;
  const unread = section ? section.unread : counts.unreadTotal;
  const actionRequired = section ? section.actionRequired : counts.actionRequiredTotal;

  if (unread <= 0) return null;

  const urgent = actionRequired > 0;
  const title = urgent
    ? `${unread} unread, ${actionRequired} action required`
    : `${unread} unread`;

  if (mode === 'dot') {
    return (
      <span
        role="status"
        title={title}
        className={`inline-block h-2 w-2 shrink-0 rounded-full ${
          urgent ? 'bg-[#F59E0B]' : 'bg-[#22C55E]'
        }`}
      />
    );
  }

  if (mode === 'compact') {
    return (
      <span
        role="status"
        title={title}
        className={`text-[11px] font-semibold leading-none ${
          urgent ? 'text-[#F59E0B]' : 'text-[#22C55E]'
        }`}
      >
        {formatCount(unread)}
      </span>
    );
  }

  return (
    <span
      role="status"
      title={title}
      className={`inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
        urgent ? 'bg-[#F59E0B] text-black' : 'bg-[#22C55E] text-white'
      }`}
    >
      {formatCount(unread)}
    </span>
  );
}
