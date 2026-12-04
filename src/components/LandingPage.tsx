import React, { useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  X,
  Plus,
  Minus,
  ExternalLink,
  ShieldCheck,
  SlidersHorizontal,
  Layers,
  MailCheck,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { MagneticButton } from './ui/MagneticButton';
import { EDITORIAL_EASE } from './ui/MotionPrimitives';
import { KineticText } from './ui/KineticText';
import { LiquidSpotlightCard } from './ui/LiquidSpotlightCard';
import { SparkBurstButton } from './ui/SparkBurstButton';
import { LiveHandshakeVisualizer } from './landing/LiveHandshakeVisualizer';
import { ArchitecturePipeline } from './landing/ArchitecturePipeline';
import { EvidenceShowcase } from './landing/EvidenceShowcase';
import { Film } from './landing/Film';
import { AppRoutePath } from './Footer';

interface LandingPageProps {
  onOpenDashboard: (email?: string) => void;
  onNavigate: (path: AppRoutePath) => void;
  theme: 'dark' | 'light';
}

interface MatrixCell {
  ok: boolean;
  note?: string;
}

/**
 * Comparison rows list only facts a visitor can check on each vendor's own public
 * pricing/docs pages (rechecked Dec 2026), including where LeadPure is weaker.
 * Do not add rows about competitors' internal behaviour that cannot be verified.
 */
const COMPARISON_ROWS: {
  feature: string;
  leadpure: MatrixCell;
  zerobounce: MatrixCell;
  emailable: MatrixCell;
  hunter: MatrixCell;
  reacher: MatrixCell;
}[] = [
  {
    feature: 'Free to use',
    leadpure: { ok: true, note: 'No credits' },
    zerobounce: { ok: false, note: '100 free / month' },
    emailable: { ok: false, note: '250 free once' },
    hunter: { ok: false, note: '50 credits / month' },
    reacher: { ok: true, note: 'Self-host (AGPL)' },
  },
  {
    feature: 'Nothing to install or host',
    leadpure: { ok: true },
    zerobounce: { ok: true },
    emailable: { ok: true },
    hunter: { ok: true },
    reacher: { ok: false, note: 'Needs your own server' },
  },
  {
    feature: 'Open, auditable code',
    leadpure: { ok: true, note: 'Public repo' },
    zerobounce: { ok: false },
    emailable: { ok: false },
    hunter: { ok: false },
    reacher: { ok: true, note: 'Open source' },
  },
  {
    feature: 'Spots domains that accept any address',
    leadpure: { ok: true },
    zerobounce: { ok: true },
    emailable: { ok: true },
    hunter: { ok: true },
    reacher: { ok: true },
  },
  {
    feature: 'Name & phone cleanup in the same sheet',
    leadpure: { ok: true },
    zerobounce: { ok: false },
    emailable: { ok: false },
    hunter: { ok: false },
    reacher: { ok: false },
  },
  {
    feature: 'Other columns never leave you',
    leadpure: { ok: true, note: 'Stay in browser' },
    zerobounce: { ok: false, note: 'List uploaded' },
    emailable: { ok: false, note: 'List uploaded' },
    hunter: { ok: false, note: 'List uploaded' },
    reacher: { ok: true, note: 'Your own server' },
  },
  {
    feature: 'High volume & API',
    leadpure: { ok: false, note: '5,000 per scan' },
    zerobounce: { ok: true },
    emailable: { ok: true },
    hunter: { ok: true },
    reacher: { ok: true },
  },
];

function ComparisonCell({ cell, primary = false }: { cell: MatrixCell; primary?: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 text-center">
      {cell.ok ? (
        <span
          className={cn(
            'w-6 h-6 rounded-full flex items-center justify-center border',
            primary
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
              : 'bg-white/40 dark:bg-white/[0.05] border-white/60 dark:border-white/10 text-slate-700 dark:text-slate-200'
          )}
          aria-label="Yes"
        >
          <Check className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
      ) : (
        <span
          className="w-6 h-6 rounded-full flex items-center justify-center bg-slate-200/45 dark:bg-white/[0.03] border border-slate-300/50 dark:border-white/[0.08] text-slate-400 dark:text-slate-500"
          aria-label="No"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
      )}
      {cell.note && (
        <span
          className={cn(
            'text-[11px] leading-tight',
            primary ? 'font-semibold text-app-text' : 'font-normal text-slate-500 dark:text-slate-400'
          )}
        >
          {cell.note}
        </span>
      )}
    </div>
  );
}

const FAQS = [
  {
    q: 'Will LeadPure get my bounce rate to zero?',
    a: "No tool can honestly promise zero. Some companies accept mail for any address and bounce it later, and people leave jobs after you check. What LeadPure promises is this: an address is only marked Safe when its mail service confirmed the inbox is real. Anything it couldn't confirm is marked Risky or Unknown instead, so you decide.",
  },
  {
    q: 'How do I know a verdict is right?',
    a: "Every result comes with the reason behind it, and you can open the exact answer the mail service gave. An address is only marked Invalid after it fails two separate checks, so one picky mail filter can't throw away a real lead.",
  },
  {
    q: 'Does checking an address send an email to my contact?',
    a: 'Never. LeadPure asks the mail service whether the inbox exists and stops before any message is sent. Your contact sees nothing.',
  },
  {
    q: 'How is LeadPure different from ZeroBounce, Emailable, Hunter or Reacher?',
    a: "LeadPure is free, with no credits to buy, and shows you why it gave each answer. It also tidies names and phone numbers in the same sheet. Paid services are a better fit if you need millions of checks a month or a developer API.",
  },
  {
    q: 'How fast is it? Do I have to come back later?',
    a: "No waiting around. One address takes about 15 seconds. With a sheet, the first results show up in under a minute and the rest fill in while you watch. Download it the moment it's done. If a mail service won't answer right away, LeadPure tries again from a fresh machine on the spot. Anything still unknown gets checked again within about 15 minutes, and your list updates by itself while the page is open. Switch tabs if you like, and we can notify you.",
  },
  {
    q: 'Is my list private?',
    a: "Yes. Names, phone numbers and other columns never leave your computer. The email addresses are checked, then stored scrambled so nobody else can read them. Results are removed after 7 days.",
  },
  {
    q: 'What happens to names, phone numbers and other columns?',
    a: "They never leave your computer. Only the email addresses are checked online, and your download comes back with every column you uploaded.",
  },
];

export function LandingPage({ onOpenDashboard, onNavigate, theme }: LandingPageProps) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [heroEmail, setHeroEmail] = useState('');
  const [passStep, setPassStep] = useState<'first' | 'confirmed'>('confirmed');
  const shouldReduceMotion = useReducedMotion();

  const handleQuickLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    onOpenDashboard(heroEmail.trim() || undefined);
  };

  return (
    <div className="space-y-24 sm:space-y-32">
      {/* 1. ASYMMETRIC PRODUCT-FIRST HERO + LIVE VERIFICATION INSPECTOR */}
      <section className="relative pt-2 sm:pt-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center relative z-10">
          {/* Left Editorial Column + Interactive Quick Check Bar */}
          <div className="lg:col-span-6 space-y-6">
            <div className="flex items-center gap-3">
              <span className="h-[1px] w-7 bg-brand-blue/70" aria-hidden="true" />
              <p className="text-xs font-mono font-medium uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
                Free email checker &middot; No signup
              </p>
            </div>

            <h1 className="text-[2.35rem] sm:text-5xl lg:text-[3rem] xl:text-[3.35rem] font-display font-bold tracking-[-0.04em] leading-[1.02] text-app-text">
              <KineticText text="Send only to inboxes" className="text-app-text lg:whitespace-nowrap" />
              <span className="inline-block sm:whitespace-nowrap gradient-text mt-1">
                that really exist.
              </span>
            </h1>

            <p className="text-sm sm:text-base lg:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-[54ch]">
              Type an address or drop in your sheet. LeadPure asks each mail service if the inbox is real, without emailing anyone, and sorts your list into send, be careful and remove. Results start showing in seconds. Free for up to 5,000 addresses at a time.
            </p>

            {/* Quick-Check Form */}
            <form onSubmit={handleQuickLaunch} className="space-y-3 max-w-xl">
              <div className="liquid-glass rounded-2xl p-1.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <MailCheck className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                  <input
                    type="email"
                    name="email"
                    inputMode="email"
                    autoComplete="email"
                    spellCheck={false}
                    value={heroEmail}
                    onChange={(e) => setHeroEmail(e.target.value)}
                    placeholder="alex@company.example"
                    aria-label="Enter an email address to verify"
                    className="w-full h-12 sm:h-13 pl-10 pr-3 rounded-xl bg-white/55 dark:bg-white/[0.04] border border-white/70 dark:border-white/10 text-sm font-medium text-app-text placeholder:text-slate-500 dark:placeholder:text-slate-400 outline-none focus:border-brand-blue/60 focus:ring-2 focus:ring-brand-blue/15 transition-[border-color,box-shadow] duration-200"
                  />
                </div>
                <SparkBurstButton className="w-full sm:w-auto shrink-0">
                  <MagneticButton type="submit" variant="primary" size="lg" className="w-full sm:w-auto px-6 !min-h-[48px] sm:!min-h-[52px] rounded-xl">
                    <span>Verify Email</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </MagneticButton>
                </SparkBurstButton>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 px-1">
                <span>Try:</span>
                {['sales@company.example', 'partners@agency.example'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    translate="no"
                    onClick={() => setHeroEmail(preset)}
                    className="min-h-[30px] px-2.5 py-1 rounded-md font-mono text-[11px] bg-white/45 dark:bg-white/[0.06] border border-white/60 dark:border-white/10 text-slate-700 dark:text-slate-300 hover:text-brand-blue hover:border-brand-blue/40 transition-[color,border-color,transform] duration-150 active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </form>

            {/* Proof strip: only facts that hold for every check (see docs/RELIABILITY_PLAN.md).
                "< 1 min": measured on the live site, a 60-row sheet showed its first rows at 35 s
                and finished at 53 s (first batch is 10 rows, api/_lib/chunkPlan.ts); a single
                address takes ~15 s. */}
            <dl className="grid grid-cols-3 gap-3 sm:gap-6 pt-5 border-t border-app-border max-w-lg">
              <div className="flex flex-col-reverse justify-end">
                <dt className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400 mt-0.5">Emails sent to your contacts</dt>
                <dd className="text-xl sm:text-2xl font-display font-bold text-app-text tabular-nums">0</dd>
              </div>
              <div className="flex flex-col-reverse justify-end">
                <dt className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400 mt-0.5">To your first results</dt>
                <dd className="text-xl sm:text-2xl font-display font-bold text-app-text tabular-nums">&lt;1 min</dd>
              </div>
              <div className="flex flex-col-reverse justify-end">
                <dt className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400 mt-0.5">Credits or fees to pay</dt>
                <dd className="text-xl sm:text-2xl font-display font-bold text-app-text tabular-nums">0</dd>
              </div>
            </dl>
          </div>

          {/* Right Minimalist Glass Inspection Trace */}
          <div id="live-demo" className="lg:col-span-6 scroll-mt-24">
            <LiveHandshakeVisualizer onNavigate={onNavigate} theme={theme} />
          </div>
        </div>
      </section>

      {/* 2. ASYMMETRIC FEATURE BENTO (UNIFIED LIQUID GLASS) */}
      {/* 1b. THE FILM: how a check works, start to finish (loads only on play) */}
      <section id="film" className="scroll-mt-24 space-y-5 sm:space-y-6" aria-labelledby="film-title">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div className="space-y-2">
            <p className="text-xs font-mono font-medium uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">How it works</p>
            <h2 id="film-title" className="text-3xl sm:text-4xl font-display font-bold text-app-text tracking-[-0.03em] text-balance">
              From messy list to clean list.
            </h2>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md">See why bounces cost you, and how LeadPure stops them. Under a minute, with sound. Captions available.</p>
        </div>
        <Film />
      </section>

      <section className="space-y-6 sm:space-y-7">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <p className="text-xs font-mono font-medium uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Why it&rsquo;s different
            </p>
            <h2 className="text-2xl sm:text-4xl font-display font-bold text-app-text tracking-tight text-balance">
              Real leads stay. Bad ones go.
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/deliverability')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-app-text hover:text-brand-blue transition-colors cursor-pointer self-start sm:self-end focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue rounded-md px-2 min-h-[28px]"
          >
            <span>See how bounce protection works</span>
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-stretch">
          {/* Featured Interactive 2-Pass Confirmation Card (7 cols) */}
          <div className="lg:col-span-7">
            <LiquidSpotlightCard
              spotlightColor={theme === 'dark' ? 'rgba(90, 92, 255, 0.16)' : 'rgba(90, 92, 255, 0.09)'}
              className="rounded-3xl h-full"
              contentClassName="p-6 sm:p-8 flex flex-col justify-between gap-6"
            >
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-app-text">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                    Checked twice
                  </span>
                  <div className="inline-flex p-1 rounded-full bg-white/40 dark:bg-white/[0.05] border border-white/60 dark:border-white/10 text-[11px] font-semibold">
                    <button
                      type="button"
                      aria-pressed={passStep === 'first'}
                      onClick={() => setPassStep('first')}
                      className={cn(
                        'px-2.5 py-1 rounded-full transition-[color,background-color,transform] duration-200 active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue',
                        passStep === 'first'
                          ? 'bg-[#4F46E5] text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      )}
                    >
                      First check
                    </button>
                    <button
                      type="button"
                      aria-pressed={passStep === 'confirmed'}
                      onClick={() => setPassStep('confirmed')}
                      className={cn(
                        'px-2.5 py-1 rounded-full transition-[color,background-color,transform] duration-200 active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue',
                        passStep === 'confirmed'
                          ? 'bg-[#4F46E5] text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      )}
                    >
                      Second check
                    </button>
                  </div>
                </div>

                <h3 className="text-xl sm:text-2xl font-display font-bold text-app-text tracking-tight">
                  Checks twice before it drops a lead
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-[58ch]">
                  Some company mail filters turn away the first check. Before LeadPure calls an address bad, it asks again a second way, so real buyers stay on your list.
                </p>
              </div>

              {/* Translucent Interactive Pass Readout */}
              <div className="rounded-2xl border border-white/55 dark:border-white/[0.08] bg-white/30 dark:bg-white/[0.025] p-4 sm:p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-mono font-semibold text-app-text truncate">
                    alex.desk@enterprise.example
                  </span>
                  <span
                    className={cn(
                      'px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0',
                      passStep === 'first'
                        ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30'
                        : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    )}
                  >
                    {passStep === 'first' ? 'Turned away' : 'Confirmed: Safe'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {passStep === 'first'
                    ? 'Tools that check once would drop this real buyer here.'
                    : 'The second check gets a clear answer, so the lead stays on your list.'}
                </p>
              </div>
            </LiquidSpotlightCard>
          </div>

          {/* Right Stacked Panels (5 cols) */}
          <div className="lg:col-span-5 flex flex-col gap-5 sm:gap-6">
            <LiquidSpotlightCard
              spotlightColor={theme === 'dark' ? 'rgba(2, 254, 220, 0.14)' : 'rgba(90, 92, 255, 0.08)'}
              className="rounded-3xl"
              contentClassName="p-6 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-app-text">
                  <SlidersHorizontal className="w-4 h-4 text-brand-blue" aria-hidden="true" />
                  Sheet Auto-Formatter
                </span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Names &amp; Phones
                </span>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-display font-bold text-app-text tracking-tight">
                  Cleans messy contact columns automatically
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Fixes name capitals, city names and phone number formats on your own computer, before you download.
                </p>
              </div>
              <div className="rounded-xl border border-white/55 dark:border-white/[0.08] bg-white/30 dark:bg-white/[0.025] px-3.5 py-3 space-y-1.5 text-xs font-mono">
                <div className="flex items-center justify-between gap-2 text-slate-400">
                  <span className="text-[10px] uppercase tracking-wider">Raw</span>
                  <span className="line-through truncate">tariq hussain &middot; 3128471928</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-emerald-600 dark:text-emerald-400 font-semibold">
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Clean</span>
                  <span className="truncate">Tariq Hussain &middot; +1 (312) 847-1928</span>
                </div>
              </div>
            </LiquidSpotlightCard>

            <LiquidSpotlightCard
              spotlightColor={theme === 'dark' ? 'rgba(245, 2, 253, 0.14)' : 'rgba(90, 92, 255, 0.08)'}
              className="rounded-3xl flex-1"
              contentClassName="p-6 flex flex-col justify-between gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-app-text">
                  <Layers className="w-4 h-4 text-brand-pink" aria-hidden="true" />
                  Clear answers
                </span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Never Guesses
                </span>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-display font-bold text-app-text tracking-tight">
                  Four simple answers. No &ldquo;probably fine&rdquo;.
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Anything LeadPure couldn&rsquo;t confirm stays out of your Safe list, with a plain reason.
                </p>
              </div>
              <ul className="grid grid-cols-2 gap-2 text-[11px] leading-snug">
                {[
                  // Engine meaning (engine/probe.mjs): SAFE = inbox accepted AND a made-up
                  // address on the same domain refused; RISKY = catch-all, role, disposable or
                  // full inbox; INVALID = user-unknown from two sender identities, or no mail
                  // server (two DNS resolvers); UNKNOWN = anything not proven.
                  ['SAFE', 'verdict-safe', 'The inbox is real. Send.'],
                  ['RISKY', 'verdict-risky', 'Might not reach a person. Be careful.'],
                  ['INVALID', 'verdict-invalid', 'Doesn\u2019t exist. Remove it.'],
                  ['UNKNOWN', 'verdict-unknown', 'The mail service wouldn\u2019t say. We try again right away, then keep checking for you.'],
                ].map(([label, cls, hint]) => (
                  <li key={label} className="flex flex-col gap-1">
                    <span className={cn('verdict-chip self-start', cls)}>{label}</span>
                    <span className="text-slate-600 dark:text-slate-400">{hint}</span>
                  </li>
                ))}
              </ul>
            </LiquidSpotlightCard>
          </div>
        </div>
      </section>

      {/* 2b. EVIDENCE: real mail-server replies behind each verdict */}
      <EvidenceShowcase />

      {/* 3. INTERACTIVE LIST CLEANING MOTION DEMO */}
      <section id="preview" className="scroll-mt-24">
        <ArchitecturePipeline theme={theme} />
      </section>

      {/* 4. MINIMALIST TICK / CROSS COMPARISON MATRIX */}
      <section id="compare" className="space-y-6 sm:space-y-7 scroll-mt-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-2.5">
            <p className="text-xs font-mono font-medium uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Side-By-Side
            </p>
            <h2 className="text-3xl sm:text-4xl font-display font-bold text-app-text tracking-tight text-balance">
              How LeadPure compares to popular email verifiers
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Honest feature comparison alongside{' '}
              <a href="https://www.zerobounce.net/" target="_blank" rel="noreferrer" aria-label="ZeroBounce website (opens in a new tab)" className="text-app-text underline decoration-slate-400/50 hover:text-brand-blue">
                ZeroBounce
              </a>
              ,{' '}
              <a href="https://emailable.com/" target="_blank" rel="noreferrer" aria-label="Emailable website (opens in a new tab)" className="text-app-text underline decoration-slate-400/50 hover:text-brand-blue">
                Emailable
              </a>
              ,{' '}
              <a href="https://hunter.io/email-verifier" target="_blank" rel="noreferrer" aria-label="Hunter Email Verifier website (opens in a new tab)" className="text-app-text underline decoration-slate-400/50 hover:text-brand-blue">
                Hunter
              </a>
              , and Reacher.
            </p>
          </div>
          <SparkBurstButton className="shrink-0">
            <MagneticButton onClick={() => onOpenDashboard()} variant="primary" size="md" className="shrink-0 rounded-full">
              <span>Start Verifying</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </MagneticButton>
          </SparkBurstButton>
        </div>

        <div className="sm:hidden flex items-center justify-end gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 pr-1 -mb-3">
          <span>Swipe table to compare</span>
          <ArrowRight className="w-3 h-3" aria-hidden="true" />
        </div>

        <LiquidSpotlightCard
          spotlightColor={theme === 'dark' ? 'rgba(90, 92, 255, 0.14)' : 'rgba(90, 92, 255, 0.08)'}
          className="rounded-3xl overflow-hidden"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left border-collapse">
              <thead>
                <tr className="border-b border-black/[0.07] dark:border-white/[0.08] bg-white/30 dark:bg-white/[0.025] text-xs font-display font-bold text-app-text">
                  <th scope="col" className="py-5 px-6 w-[28%] text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                    Capability
                  </th>
                  <th scope="col" className="py-5 px-4 w-[16%] text-center bg-white/25 dark:bg-white/[0.03] border-x border-black/[0.06] dark:border-white/[0.07]">
                    <div className="inline-flex items-center gap-1.5 justify-center">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                      <span className="text-sm font-bold text-app-text">LeadPure</span>
                    </div>
                  </th>
                  <th scope="col" className="py-5 px-4 w-[14%] text-center">
                    <a href="https://www.zerobounce.net/" target="_blank" rel="noreferrer" aria-label="ZeroBounce website (opens in a new tab)" className="inline-flex items-center justify-center gap-1 hover:text-brand-blue transition-colors">
                      ZeroBounce <ExternalLink className="w-3 h-3 opacity-45" aria-hidden="true" />
                    </a>
                  </th>
                  <th scope="col" className="py-5 px-4 w-[14%] text-center">
                    <a href="https://emailable.com/" target="_blank" rel="noreferrer" aria-label="Emailable website (opens in a new tab)" className="inline-flex items-center justify-center gap-1 hover:text-brand-blue transition-colors">
                      Emailable <ExternalLink className="w-3 h-3 opacity-45" aria-hidden="true" />
                    </a>
                  </th>
                  <th scope="col" className="py-5 px-4 w-[14%] text-center">
                    <a href="https://hunter.io/email-verifier" target="_blank" rel="noreferrer" aria-label="Hunter Email Verifier website (opens in a new tab)" className="inline-flex items-center justify-center gap-1 hover:text-brand-blue transition-colors">
                      Hunter <ExternalLink className="w-3 h-3 opacity-45" aria-hidden="true" />
                    </a>
                  </th>
                  <th scope="col" className="py-5 px-4 w-[14%] text-center">Reacher</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07] text-xs">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature} className="hover:bg-white/20 dark:hover:bg-white/[0.02] transition-colors">
                    <th scope="row" className="py-4 px-6 font-medium text-app-text align-middle text-left">{row.feature}</th>
                    <td className="py-4 px-4 bg-white/20 dark:bg-white/[0.025] border-x border-black/[0.06] dark:border-white/[0.07] align-middle">
                      <ComparisonCell cell={row.leadpure} primary />
                    </td>
                    <td className="py-4 px-4 align-middle">
                      <ComparisonCell cell={row.zerobounce} />
                    </td>
                    <td className="py-4 px-4 align-middle">
                      <ComparisonCell cell={row.emailable} />
                    </td>
                    <td className="py-4 px-4 align-middle">
                      <ComparisonCell cell={row.hunter} />
                    </td>
                    <td className="py-4 px-4 align-middle">
                      <ComparisonCell cell={row.reacher} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        <p className="text-[11px] text-slate-600 dark:text-slate-400 px-5 sm:px-8 pt-3 pb-5 border-t border-app-border">
          Based on each vendor&rsquo;s own public pricing and documentation pages. Plans change, so check their sites before deciding.
        </p>
        </LiquidSpotlightCard>
      </section>

      {/* 5. MINIMALIST LIQUID-GLASS FAQ */}
      <section id="faq" className="grid grid-cols-1 lg:grid-cols-12 gap-10 scroll-mt-24">
        <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-28 lg:self-start">
          <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
            Common Questions
          </p>
          <h2 className="text-3xl sm:text-4xl font-display font-bold text-app-text tracking-tight">
            Everything clearly explained.
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-[46ch]">
            Honest answers on bounce reduction, privacy, and how LeadPure keeps your outreach domain safe.
          </p>
        </div>

        <div className="lg:col-span-7 space-y-3.5">
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="liquid-glass rounded-2xl sm:rounded-3xl px-5 sm:px-6 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="w-full py-5 flex items-center justify-between gap-4 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue rounded-lg"
                >
                  <span className="text-sm sm:text-base font-display font-bold text-app-text">{item.q}</span>
                  <span className="w-7 h-7 rounded-full border border-app-border flex items-center justify-center text-slate-500 shrink-0" aria-hidden="true">
                    {isOpen ? <Minus className="w-3.5 h-3.5 text-brand-blue" /> : <Plus className="w-3.5 h-3.5" />}
                  </span>
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      key="faq-answer"
                      initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.2, ease: EDITORIAL_EASE }}
                    >
                      <p className="pb-5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {item.a}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </section>

      {/* 6. UNIFIED LIQUID-GLASS HORIZON CTA */}
      <section className="liquid-glass py-12 sm:py-20 text-center space-y-6 relative rounded-3xl sm:rounded-[36px] px-6 overflow-hidden">
        <h2 className="text-3xl sm:text-5xl font-display font-bold tracking-tight text-app-text max-w-2xl mx-auto leading-[1.08] relative z-10">
          Clean your list. <span className="text-brand-blue">Protect your inbox.</span>
        </h2>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-lg mx-auto leading-relaxed relative z-10">
          Check one address now or drop in your next outreach sheet. Free, no signup, and your contacts never get a thing.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 pt-2 relative z-10">
          <SparkBurstButton className="w-full sm:w-auto">
            <MagneticButton onClick={() => onOpenDashboard()} variant="primary" size="lg" className="px-9 w-full sm:w-auto rounded-full">
              <span>Start Verifying Free</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </MagneticButton>
          </SparkBurstButton>
          <button
            type="button"
            onClick={() => document.getElementById('film')?.scrollIntoView({ behavior: shouldReduceMotion ? 'auto' : 'smooth' })}
            className="liquid-glass min-h-[54px] sm:min-h-[58px] px-7 py-3 rounded-full text-sm font-semibold text-app-text flex items-center justify-center gap-2 w-full sm:w-auto transition-[border-color,background-color,box-shadow,transform] duration-200 active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
          >
            <span>Watch how it works</span>
          </button>
        </div>
      </section>
    </div>
  );
}
