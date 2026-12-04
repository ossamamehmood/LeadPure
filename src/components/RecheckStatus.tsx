import React, { useEffect, useState } from 'react';
import { BellRing, RefreshCw } from 'lucide-react';
import { cn } from '../lib/utils';
import { planFollow, formatWait, type LiveRow } from '../utils/liveRechecks';
import { useNotificationPermission } from '../hooks/useLiveRechecks';

// v16.4: one honest, live line about UNKNOWN re-checks. It says when the next try is,
// that the page updates by itself, and offers a browser notification for when the person
// switches tabs. Nothing here guesses an answer; it only shows timing the server reported.

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(id);
  }, [everyMs]);
  return now;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function RecheckStatus({ rows, createdAt, className, single = false }: { rows: LiveRow[]; createdAt?: string; className?: string; single?: boolean }) {
  const now = useNow(15000);
  const { permission, request } = useNotificationPermission();
  const plan = planFollow(rows, now, Date.parse(createdAt || ''));
  if (plan.pending === 0) return null;

  const who = single ? 'this email' : plural(plan.pending, 'unknown email', 'unknown emails');
  const where = single ? 'the answer updates' : 'this list updates';
  const stillUnknown = single ? 'Still unknown.' : `${plural(plan.pending, 'email is', 'emails are')} still unknown.`;
  let text: string;
  if (plan.phase === 'waiting' && plan.nextAtMs !== null) {
    text = `Checking ${who} again in ${formatWait(plan.nextAtMs - now)}. Keep this tab open and ${where} by itself.`;
  } else if (plan.phase === 'checking') {
    text = `Checking ${who} again now. ${single ? 'The answer appears' : 'New answers appear'} here by themselves.`.replace('appears here by themselves', 'appears here by itself');
  } else if (plan.nextAtMs !== null) {
    text = `${stillUnknown} Next automatic re-check in ${formatWait(plan.nextAtMs - now)}.`;
  } else {
    text = `${stillUnknown} We keep checking automatically.`;
  }

  const live = plan.follow;
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-semibold', className)} role="status" aria-live="polite">
      <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
        {live ? <RefreshCw className="w-3.5 h-3.5 animate-spin [animation-duration:2.5s]" aria-hidden /> : null}
        {text}
      </span>
      {live && permission === 'default' && (
        <button
          type="button"
          onClick={request}
          className="inline-flex items-center gap-1 min-h-[28px] text-brand-blue hover:underline cursor-pointer"
        >
          <BellRing className="w-3.5 h-3.5" aria-hidden />
          Notify me when it's done
        </button>
      )}
      {live && permission === 'granted' && (
        <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
          <BellRing className="w-3.5 h-3.5" aria-hidden />
          We'll notify you
        </span>
      )}
    </div>
  );
}
