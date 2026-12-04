import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ShieldCheck, AlertTriangle, XCircle, HelpCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { EDITORIAL_EASE } from '../ui/MotionPrimitives';

/**
 * "Evidence, not promises": one real example per verdict, told in plain words.
 * Each line paraphrases a real reply from LeadPure's own test runs (Dec 2026); the raw
 * reply is kept in the comment next to it. Never invent a reply.
 */
const EXAMPLES = [
  {
    verdict: 'SAFE',
    cls: 'verdict-safe',
    Icon: ShieldCheck,
    address: 'maria@clinic.example',
    lines: [
      ['Your contact', 'Mail service: \u201cYes, I know this inbox\u201d'], // 250 2.1.5 OK
      ['A made-up name, same company', 'Mail service: \u201cNo such person\u201d'], // 550 5.1.1 NoSuchUser
    ],
    meaning: 'It knows your contact and turns away a made-up name. That difference is the proof.',
  },
  {
    verdict: 'RISKY',
    cls: 'verdict-risky',
    Icon: AlertTriangle,
    address: 'katie@studio.example',
    lines: [
      ['Your contact', 'Mail service: \u201cYes\u201d'], // 250 2.1.5 OK
      ['A made-up name, same company', 'Mail service: \u201cYes\u201d'], // 250 2.1.5 OK (catch-all)
    ],
    meaning: 'It says yes to every name, so a yes proves nothing. Kept out of Safe.',
  },
  {
    verdict: 'INVALID',
    cls: 'verdict-invalid',
    Icon: XCircle,
    address: 'adriane@medspa.example',
    lines: [
      ['First check', 'Mail service: \u201cNo such person\u201d'], // 550 5.1.1 NoSuchUser (identity A)
      ['Second check', 'Mail service: \u201cNo such person\u201d'], // 550 5.1.1 NoSuchUser (identity B)
    ],
    meaning: 'Two separate checks, the same answer. Only then is a lead removed.',
  },
  {
    verdict: 'UNKNOWN',
    cls: 'verdict-unknown',
    Icon: HelpCircle,
    address: 'gloria@hotmail.example',
    lines: [
      ['Your contact', 'Mail service: \u201cYes\u201d'], // 250 2.1.5 Recipient OK
      ['What that means', 'This service says yes to everyone'], // consumer Hotmail/Outlook accept-all
    ],
    meaning: 'A yes that proves nothing is never shown as Safe. You see Unknown, and why.',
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
            Every answer comes with its reason.
          </h2>
        </div>
        <p className="lg:col-span-5 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
          Most checkers just hand you a label. LeadPure also tells you what the mail service said, so you can see why an address was kept or removed. These four come from our own test runs.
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
                  <dd className="text-xs sm:text-sm font-medium text-app-text">{reply}</dd>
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
