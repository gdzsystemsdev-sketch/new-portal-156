import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { safeTrim } from '@/lib/strings';
import {
  getScopedNotifications,
  markAllRead,
  markRead,
  subscribeNotifications,
  type NotificationItem,
} from '@/state/notificationsStore';

type BellTab = 'all' | 'unread' | 'action';

const TABS: { key: BellTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'action', label: 'Action Required' },
];

const MAX_VISIBLE = 8;

function timeAgo(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const minutes = Math.floor((Date.now() - ts) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

interface NotificationBellProps {
  viewer: string;
}

export default function NotificationBell({ viewer }: NotificationBellProps) {
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<BellTab>('all');
  const [items, setItems] = useState<NotificationItem[]>(() => getScopedNotifications(viewer));

  useEffect(() => {
    const update = () => setItems(getScopedNotifications(viewer));
    update();
    return subscribeNotifications(update);
  }, [viewer]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const visible = items.filter((item) => {
    if (tab === 'unread') return !item.readBy.includes(viewer);
    if (tab === 'action') return item.kind === 'action_required';
    return true;
  });

  const handleItemClick = (item: NotificationItem) => {
    markRead(item.id, viewer);
    setOpen(false);
    const route = safeTrim(item.route);
    if (route) navigate(route);
  };

  const unreadFor = (item: NotificationItem) => !item.readBy.includes(viewer);

  return (
    <div ref={containerRef} className="relative">
      <button
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Notifications"
        className="relative flex items-center rounded-lg border border-white/10 bg-[#111111] p-2 text-[#888888] transition-colors hover:border-[#FF1493]/50 hover:text-white"
      >
        <Bell size={15} />
        {items.some(unreadFor) && (
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-black bg-[#FF1493]" />
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 overflow-hidden rounded-xl border border-white/10 bg-[#0A0A0A] shadow-2xl shadow-black/60 sm:w-96">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-[#888888]">
              Notifications
            </span>
            <button
              onClick={() => markAllRead(viewer)}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-[#888888] transition-colors hover:text-[#FF1493]"
            >
              <CheckCheck size={13} />
              Mark all read
            </button>
          </div>

          <div className="flex gap-1 border-b border-white/10 px-3 py-2">
            {TABS.map((entry) => (
              <button
                key={entry.key}
                onClick={() => setTab(entry.key)}
                className={
                  'flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ' +
                  (tab === entry.key
                    ? 'bg-[#FF1493] text-white'
                    : 'text-[#888888] hover:text-white')
                }
              >
                {entry.label}
              </button>
            ))}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {visible.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-[#888888]">
                Nothing here yet.
              </div>
            ) : (
              visible.slice(0, MAX_VISIBLE).map((item) => (
                <button
                  key={item.id}
                  onClick={() => handleItemClick(item)}
                  className="block w-full border-b border-white/5 px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-white/5"
                >
                  <div className="flex items-start gap-2">
                    <span
                      className={
                        'mt-1.5 h-2 w-2 shrink-0 rounded-full ' +
                        (item.kind === 'action_required'
                          ? 'bg-[#F59E0B]'
                          : unreadFor(item)
                            ? 'bg-[#22C55E]'
                            : 'bg-white/20')
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={
                          'truncate text-sm ' +
                          (unreadFor(item) ? 'font-medium text-white' : 'text-[#888888]')
                        }
                      >
                        {item.label}
                      </p>
                      {item.detail && (
                        <p className="mt-0.5 truncate text-xs text-[#888888]">{item.detail}</p>
                      )}
                      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[#888888]">
                        <span className="rounded-full border border-white/10 px-1.5 py-0.5 capitalize">
                          {item.sectionKey}
                        </span>
                        <span>{timeAgo(item.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>

          {visible.length > MAX_VISIBLE && (
            <div className="border-t border-white/10 px-4 py-2 text-center text-[11px] text-[#888888]">
              Showing {MAX_VISIBLE} of {visible.length}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
