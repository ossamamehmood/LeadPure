import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ShieldCheck, AlertTriangle, XCircle, HelpCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { EDITORIAL_EASE } from '../ui/MotionPrimitives';

/**
 * "Evidence, not promises": one real example per verdict.
 * The server replies below are verbatim from LeadPure's own test runs (Dec 2026);
 * only the addresses are replaced with examples. Keep it that way: never invent a reply.
 */
const EXAMPLES = [
  {
    verdict: 'SAFE',
    cls: 'verdict-safe',
    Icon: ShieldCheck,
    address: 'maria@clinic.example',
    lines: [
      ['Inbox', '250 2.1.5 OK'],
      ['Made-up address, same domain', '550 5.1.1 NoSuchUser'],
    ],
    meaning: 'The server knows this inbox and rejects names it does not know. That contrast is the proof.',
  },
  {
    verdict: 'RISKY',
    cls: 'verdict-risky',
    Icon: AlertTriangle,
    address: 'katie@studio.example',
    lines: [
      ['Inbox', '250 2.1.5 OK'],
      ['Made-up address, same domain', '250 2.1.5 OK'],
    ],
    meaning: 'The server says yes to everything, so a yes proves nothing. Kept out of SAFE.',
  },
  {
    verdict: 'INVALID',
    cls: 'verdict-invalid',
    Icon: XCircle,
    address: 'adriane@medspa.example',
    lines: [
      ['Sender identity 1', '550 5.1.1 NoSuchUser'],
      ['Sender identity 2', '550 5.1.1 NoSuchUser'],
    ],
    meaning: 'Two separate senders, the same "user does not exist" answer. Only then is a lead dropped.',
  },
  {
    verdict: 'UNKNOWN',
    cls: 'verdict-unknown',
    Icon: HelpCircle,
    address: 'gloria@hotmail.example',
    lines: [
      ['Inbox', '250 2.1.5 Recipient OK'],
      ['What that means', 'This provider says yes to every address'],
    ],
    meaning: 'A yes that proves nothing is not reported as SAFE. You see UNKNOWN, with the reason.',
  },
] as const;

export function EvidenceShowcase() {
  const reduce = useReducedMotion();

  return (
    <section id="evidence" className="scroll-mt-24 space-y-8 sm:space-y-10" aria-labelledby="evidence-title">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
        <div className="lg:col-span-7 space-y-3">
          <p className="text-xs font-mono font-medium uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
            Evidence, not promises
          </p>
          <h2 id="evidence-title" className="text-3xl sm:text-5xl font-display font-bold text-app-text tracking-[-0.03em] leading-[1.05] text-balance">
            Every verdict comes with the mail server&rsquo;s own words.
          </h2>
        </div>
        <p className="lg:col-span-5 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
          Most verifiers hand you a label. LeadPure shows the reply that produced it, so you can see why an address was kept or dropped. These four are real replies from our test runs.
        </p>
      </div>

      <ol className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        {EXAMPLES.map((ex, i) => (
          <motion.li
            key={ex.verdict}
            className="liquid-glass rounded-3xl p-5 sm:p-6 flex flex-col gap-4"
            initial={reduce ? false : { opacity: 0, y: 18 }}
            whileInView={reduce ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.55, delay: Math.min(i, 3) * 0.08, ease: EDITORIAL_EASE }}
          >
            <div className="relative z-[2] flex items-center justify-between gap-3">
              <span className="font-mono text-xs sm:text-sm text-app-text truncate" translate="no">{ex.address}</span>
              <span className={cn('verdict-chip shrink-0', ex.cls)}>
                <ex.Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {ex.verdict}
              </span>
            </div>
            <dl className="relative z-[2] rounded-2xl border border-app-border bg-black/[0.03] dark:bg-black/25 divide-y divide-app-border">
              {ex.lines.map(([label, reply]) => (
                <div key={label} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-4 py-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-600 dark:text-slate-400">{label}</dt>
                  <dd className="font-mono text-xs text-app-text" translate="no">{reply}</dd>
                </div>
              ))}
            </dl>
            <p className="relative z-[2] text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{ex.meaning}</p>
          </motion.li>
        ))}
      </ol>
    </section>
  );
}
