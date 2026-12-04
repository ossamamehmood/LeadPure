import { useEffect, useRef, useState } from 'react';
import type { HistoryItem } from '../types';
import { planFollow, diffAnswers, describeDiff, nextRecheckMs, type LiveRow } from '../utils/liveRechecks';

// v16.4: follow UNKNOWN re-checks while the page is open, for every saved check (single
// emails and sheets). The page asks the server only right after a re-check should have
// finished (see planFollow), then tells the person what changed: a message on the page,
// a count in the tab title, and a browser notification if they allowed it.

const rowsOf = (item: HistoryItem): LiveRow[] => [...(item.processedData || []), ...(item.eliminatedData || [])] as LiveRow[];

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function useNotificationPermission() {
  const [permission, setPermission] = useState<string>(() => (notificationsSupported() ? Notification.permission : 'unsupported'));
  const request = async () => {
    if (!notificationsSupported()) return;
    try {
      const p = await Notification.requestPermission();
      setPermission(p);
    } catch {
      /* some browsers throw outside a click; the button is a click */
    }
  };
  return { permission, request };
}

function notify(body: string) {
  try {
    if (!notificationsSupported() || Notification.permission !== 'granted') return;
    if (typeof document !== 'undefined' && !document.hidden) return; // the on-page message is enough
    const n = new Notification('LeadPure', { body, icon: '/favicon.svg', tag: 'leadpure-recheck' });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    /* notifications are a bonus; never break the page */
  }
}

// "(2) LeadPure ..." while the tab is in the background and answers arrived.
function bumpTitle(by: number) {
  if (typeof document === 'undefined' || !document.hidden || by <= 0) return;
  const m = document.title.match(/^\((\d+)\) /);
  const base = document.title.replace(/^\(\d+\) /, '');
  document.title = `(${(m ? Number(m[1]) : 0) + by}) ${base}`;
}

interface Options {
  history: HistoryItem[];
  sync: (item: HistoryItem) => Promise<HistoryItem>;
  onChanged: (before: HistoryItem, after: HistoryItem, message: string) => void;
  paused?: boolean;
}

export function useLiveRechecks({ history, sync, onChanged, paused = false }: Options) {
  const [tick, setTick] = useState(0);
  const busy = useRef(false);
  const latest = useRef({ sync, onChanged });
  latest.current = { sync, onChanged };

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) document.title = document.title.replace(/^\(\d+\) /, '');
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  useEffect(() => {
    if (paused) return;
    const now = Date.now();
    const plans = history
      .filter((h) => h.requestId)
      .map((h) => ({ item: h, plan: planFollow(rowsOf(h), now, Date.parse(h.date || '')) }))
      .filter((x) => x.plan.follow);
    if (plans.length === 0) return;
    const wait = Math.max(5000, Math.min(...plans.map((x) => x.plan.waitMs)));
    const timer = window.setTimeout(async () => {
      if (busy.current) return setTick((t) => t + 1);
      busy.current = true;
      try {
        const dueNow = plans.filter((x) => x.plan.waitMs <= wait + 1000).slice(0, 4);
        for (const { item } of dueNow) {
          const before = item;
          const after = await latest.current.sync(item);
          const d = diffAnswers(rowsOf(before), rowsOf(after), before.mappings?.emailKey);
          const message = describeDiff(d, nextRecheckMs(rowsOf(after)), Date.now(), before.type === 'single');
          if (message) {
            latest.current.onChanged(before, after, message);
            notify(message);
            bumpTitle(d.newAnswers || d.checkedAgain);
          }
        }
      } finally {
        busy.current = false;
        setTick((t) => t + 1);
      }
    }, wait);
    return () => window.clearTimeout(timer);
  }, [history, paused, tick]);
}
