import React, { useEffect } from 'react';
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react';

interface BackgroundMotionProps {
  variant?: 'hero' | 'ambient';
}

/**
 * LeadPure atmospheric backdrop, shared by the public site and the workspace.
 *
 * Every layer has a job (Design-Intelligence motion rules):
 * - Mesh glow + 64px grid: depth for the glossy panels, static.
 * - Gradient ribbons: the brand's one focal gradient. They only move with the
 *   user's own scroll, so nothing loops on its own and no pause control is needed.
 * - Pointer sheen: responds to the pointer, never runs by itself.
 * The workspace ("ambient") variant is quieter so data stays the first read.
 * With prefers-reduced-motion the ribbons render as a still frame and the sheen is off.
 */
export function BackgroundMotion({ variant = 'hero' }: BackgroundMotionProps) {
  const shouldReduceMotion = useReducedMotion();

  const pointerX = useMotionValue(-999);
  const pointerY = useMotionValue(-999);
  const smoothX = useSpring(pointerX, { stiffness: 65, damping: 24, mass: 0.6 });
  const smoothY = useSpring(pointerY, { stiffness: 65, damping: 24, mass: 0.6 });
  const cursorSpotlight = useMotionTemplate`radial-gradient(560px circle at ${smoothX}px ${smoothY}px, rgba(90, 92, 255, 0.12), rgba(2, 254, 220, 0.05) 38%, transparent 72%)`;

  const { scrollYProgress } = useScroll();
  const smoothScroll = useSpring(scrollYProgress, { stiffness: 72, damping: 24, restDelta: 0.001 });
  const primaryPathLength = useTransform(smoothScroll, [0, 1], [0.2, 0.98]);
  const secondaryPathLength = useTransform(smoothScroll, [0, 1], [0.1, 0.9]);
  const ribbonY = useTransform(smoothScroll, [0, 1], ['2%', '-22%']);
  const ribbonRotate = useTransform(smoothScroll, [0, 1], [0, 14]);
  const stillPrimary = useMotionValue(0.72);
  const stillSecondary = useMotionValue(0.56);

  useEffect(() => {
    if (shouldReduceMotion) return;
    const handlePointerMove = (e: PointerEvent) => {
      pointerX.set(e.clientX);
      pointerY.set(e.clientY);
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', handlePointerMove);
  }, [shouldReduceMotion, pointerX, pointerY]);

  const isHero = variant === 'hero';

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0">
      <div className="mesh-background" />
      <div className={isHero ? 'absolute inset-0 architectural-grid opacity-85' : 'absolute inset-0 architectural-grid opacity-60'} />

      <motion.div
        className={
          isHero
            ? 'fixed -inset-x-[12vw] -top-[18vh] h-[140vh] w-[124vw] opacity-[0.45] dark:opacity-[0.55]'
            : 'fixed -inset-x-[12vw] -top-[18vh] h-[140vh] w-[124vw] opacity-[0.22] dark:opacity-[0.26]'
        }
        style={shouldReduceMotion ? undefined : { y: ribbonY, rotate: ribbonRotate, willChange: 'transform' }}
      >
        <svg viewBox="0 0 1440 1024" fill="none" preserveAspectRatio="xMidYMid slice" className="w-full h-full">
          <defs>
            <linearGradient id="leadpureScrollRibbon" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#02FEDC" />
              <stop offset="48%" stopColor="#5A5CFF" />
              <stop offset="100%" stopColor="#F502FD" />
            </linearGradient>
            <linearGradient id="leadpureScrollRibbonAlt" x1="100%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#F502FD" stopOpacity="0.82" />
              <stop offset="52%" stopColor="#5A5CFF" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#02FEDC" stopOpacity="0.78" />
            </linearGradient>
          </defs>
          <motion.path
            d="M -340 940 C 180 760, 420 260, 840 360 C 1220 450, 1460 120, 1820 210"
            stroke="url(#leadpureScrollRibbon)"
            strokeWidth={145}
            strokeLinecap="round"
            style={{ pathLength: shouldReduceMotion ? stillPrimary : primaryPathLength }}
          />
          <motion.path
            d="M 1800 940 C 1280 820, 1020 440, 620 560 C 260 670, 20 280, -320 140"
            stroke="url(#leadpureScrollRibbonAlt)"
            strokeWidth={100}
            strokeLinecap="round"
            style={{ pathLength: shouldReduceMotion ? stillSecondary : secondaryPathLength }}
          />
        </svg>
      </motion.div>

      {!shouldReduceMotion && (
        <motion.div className="absolute inset-0 opacity-90" style={{ background: cursorSpotlight }} />
      )}
    </div>
  );
}
