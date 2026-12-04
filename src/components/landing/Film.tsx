import React, { useEffect, useRef, useState } from 'react';
import { Captions, Pause, Play, RotateCcw } from 'lucide-react';
import { cn } from '../../lib/utils';

type State = 'idle' | 'playing' | 'paused' | 'ended';

/**
 * The LeadPure launch film (54 s, voiceover, captions). Poster first: nothing downloads
 * until someone presses play (preload="none"), so it never slows the page.
 * One control, play / pause, which fades while playing and returns on pointer
 * movement, focus or pause. Clicking the picture also plays and pauses.
 * Source and render scripts: docs/film/.
 * The ?v= tag busts the 30-day browser cache on /film/* (vercel.json). Change it
 * whenever the film or poster file is replaced.
 */
export function Film() {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<State>('idle');
  const [awake, setAwake] = useState(true);
  const [cc, setCc] = useState(false); // captions off by default; the CC button turns them on
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const wake = () => {
    setAwake(true);
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => setAwake(false), 1600);
  };
  useEffect(() => () => { if (idle.current) clearTimeout(idle.current); }, []);
  useEffect(() => {
    const track = video.current?.textTracks?.[0];
    if (track) track.mode = cc ? 'showing' : 'hidden';
  }, [cc, state]);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      void v.play().catch(() => setState('paused'));
      wake();
    } else {
      v.pause();
    }
  };

  const playing = state === 'playing';
  const showControl = !playing || awake;
  const label =
    state === 'idle' ? 'Play the LeadPure launch film, 54 seconds, with sound. Captions available.'
      : playing ? 'Pause the film'
        : state === 'ended' ? 'Watch the film again'
          : 'Play the film';

  return (
    <figure
      className="liquid-glass group/film relative overflow-hidden rounded-3xl sm:rounded-[32px] p-1.5 sm:p-2"
      onPointerMove={playing ? wake : undefined}
    >
      <video
        ref={video}
        className="relative z-[2] block aspect-video w-full cursor-pointer rounded-[20px] sm:rounded-[26px] bg-[#07080F]"
        poster="/film/leadpure-film-poster.jpg?v=launch"
        preload="none"
        playsInline
        disablePictureInPicture
        aria-label="LeadPure launch film, 54 seconds, with voiceover"
        onClick={toggle}
        onPlay={() => { setState('playing'); wake(); }}
        onPause={(e) => { if (!e.currentTarget.ended) setState('paused'); }}
        onEnded={() => setState('ended')}
      >
        <source src="/film/leadpure-film.mp4?v=launch" type="video/mp4" />
        <track kind="captions" src="/film/leadpure-film.vtt?v=launch" srcLang="en" label="English" />
      </video>

      <button
        type="button"
        onClick={toggle}
        onFocus={wake}
        aria-label={label}
        className={cn(
          'absolute z-[3] bottom-4 left-4 sm:bottom-7 sm:left-7 flex items-center gap-2.5 rounded-full bg-[#0B0D18]/90 text-white border border-white/15 shadow-[0_18px_40px_-14px_rgba(0,0,0,.7)] transition-[opacity,transform] duration-300 active:scale-[0.97]',
          state === 'idle' ? 'py-1.5 pl-1.5 pr-4 text-[13px] font-semibold sm:gap-3 sm:py-2 sm:pl-2 sm:pr-6 sm:text-[15px]' : 'p-1.5 sm:p-2',
          showControl ? 'opacity-100' : 'pointer-events-none opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100'
        )}
      >
        <span className="grid h-9 w-9 sm:h-11 sm:w-11 place-items-center rounded-full gradient-cta text-white">
          {playing ? (
            <Pause className="h-4 w-4 sm:h-5 sm:w-5" fill="currentColor" aria-hidden="true" />
          ) : state === 'ended' ? (
            <RotateCcw className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          ) : (
            <Play className="ml-0.5 h-4 w-4 sm:h-5 sm:w-5" fill="currentColor" aria-hidden="true" />
          )}
        </span>
        {state === 'idle' && (
          <>
            Watch how it works
            <span className="font-mono text-[12px] sm:text-[13px] tabular-nums text-white/60">0:54</span>
          </>
        )}
      </button>
      <button
        type="button"
        onClick={() => { setCc((v) => !v); wake(); }}
        onFocus={wake}
        aria-pressed={cc}
        aria-label={cc ? 'Turn captions off' : 'Turn captions on'}
        className={cn(
          'absolute z-[3] bottom-4 right-4 sm:bottom-7 sm:right-7 grid h-9 w-9 sm:h-11 sm:w-11 place-items-center rounded-full border transition-[opacity,background-color,color] duration-300 active:scale-[0.97]',
          cc ? 'bg-white text-[#0B0D18] border-white' : 'bg-[#0B0D18]/90 text-white border-white/15',
          showControl ? 'opacity-100' : 'pointer-events-none opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100'
        )}
      >
        <Captions className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
      </button>
    </figure>
  );
}
