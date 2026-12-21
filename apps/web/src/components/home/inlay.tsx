import { useState, useEffect } from 'react';

import { useReducedMotion } from './motion';

export function Inlay() {
  const reduced = useReducedMotion();
  const [intro, setIntro] = useState<'open' | 'settle' | 'done'>('open');
  const [hover, setHover] = useState(false);
  const [manual, setManual] = useState<boolean>();
  const expanded = manual ?? (hover || (!reduced && intro === 'open'));

  useEffect(() => {
    if (intro === 'done') {
      return;
    }
    const timer = setTimeout(() => setIntro(intro === 'open' ? 'settle' : 'done'), intro === 'open' ? 650 : 1120);
    return () => clearTimeout(timer);
  }, [intro]);

  return (
    <button
      type="button"
      className="art"
      aria-label="Expand the stack: specify the rules, verify the model, test the code"
      aria-pressed={expanded}
      data-intro={intro}
      data-expanded={expanded}
      onPointerEnter={e => {
        if (e.pointerType === 'mouse') {
          setIntro('done');
          setHover(true);
        }
      }}
      onPointerLeave={e => {
        if (e.pointerType === 'mouse') {
          setHover(false);
          setManual(undefined);
        }
      }}
      onClick={() => {
        setIntro('done');
        setManual(!expanded);
      }}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          setIntro('done');
          setManual(false);
        }
      }}
      onBlur={() => setManual(undefined)}
    >
      <GlassStack />
    </button>
  );
}

function GlassStack() {
  return (
    <svg aria-hidden="true" viewBox="38 0 624 710" width="624" height="710">
      <defs>
        <path id="mark" d="M3 3H46L38 14H3ZM3 19H33L25 30H3ZM3 35H20L12 46H3Z" />
        <linearGradient id="glass" x1="0" y1="0" x2=".9" y2=".8">
          <stop stopColor="var(--glass-glint, #f9fffc)" stopOpacity=".9" />
          <stop offset=".25" stopColor="var(--glass-shade, #c5d2d2)" stopOpacity=".56" />
          <stop offset=".48" stopColor="var(--glass-reflection, #fff)" stopOpacity=".86" />
          <stop offset=".65" stopColor="var(--glass-tint, #e4eeee)" stopOpacity=".6" />
          <stop offset="1" stopColor="var(--glass-shade, #a3b8b9)" stopOpacity=".77" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="var(--glass-deep, #657c7c)" />
          <stop offset=".008" stopColor="var(--glass-rim, #e8ffff)" />
          <stop offset=".025" stopColor="var(--glass-shade, #8fa5a5)" />
          <stop offset=".04" stopColor="var(--glass-tint, #d2dfdf)" />
          <stop offset=".17" stopColor="var(--glass-wall, #fafdfd)" />
          <stop offset=".38" stopColor="var(--glass-shade, #afc0c1)" />
          <stop offset=".52" stopColor="var(--glass-tint, #eef9f9)" />
          <stop offset=".562" stopColor="var(--glass-deep, #93a7a8)" />
          <stop offset=".576" stopColor="var(--glass-rim, #faffff)" />
          <stop offset=".59" stopColor="var(--glass-deep, #72898a)" />
          <stop offset=".615" stopColor="var(--glass-tint, #b6cbcd)" />
          <stop offset=".74" stopColor="var(--glass-shade, #809497)" />
          <stop offset=".91" stopColor="var(--glass-wall, #d1e1e1)" />
          <stop offset=".972" stopColor="var(--glass-shade, #8a9c9e)" />
          <stop offset=".987" stopColor="var(--glass-rim, #f1ffff)" />
          <stop offset="1" stopColor="var(--glass-deep, #547174)" />
        </linearGradient>
        <linearGradient id="fire" x2=".85" y2=".8">
          <stop stopColor="#ffab5a" />
          <stop offset=".34" stopColor="#ff571d" />
          <stop offset=".7" stopColor="#ff3b0a" />
          <stop offset="1" stopColor="#ff7533" />
        </linearGradient>
        <linearGradient id="red">
          <stop stopColor="#b42a02" />
          <stop offset=".025" stopColor="#ff9552" />
          <stop offset=".08" stopColor="#fb3b00" />
          <stop offset=".53" stopColor="#dc2800" />
          <stop offset=".58" stopColor="#ff9e4a" />
          <stop offset=".6" stopColor="#b62000" />
          <stop offset=".95" stopColor="#f44104" />
          <stop offset="1" stopColor="#ff975d" />
        </linearGradient>
        <linearGradient id="shine" x2=".7" y2="1">
          <stop stopColor="white" />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" stopOpacity=".7" />
        </linearGradient>
        <radialGradient id="glow">
          <stop stopColor="#ff6d30" stopOpacity=".75" />
          <stop offset="1" stopColor="#ff8953" stopOpacity="0" />
        </radialGradient>
        <filter id="blur" x="-60%" y="-100%" width="220%" height="300%">
          <feGaussianBlur stdDeviation="22" />
        </filter>
        <filter id="soft" x="-40%" y="-50%" width="180%" height="200%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <pattern
          id="grid"
          width="26"
          height="26"
          patternUnits="userSpaceOnUse"
          patternTransform="matrix(1 .363 -.79 .483 308 40)"
        >
          <path d="M0 26V0H26" stroke="#ffdbb0" strokeWidth="1" fill="none" opacity=".63" />
          <circle r="1.8" fill="#fff5cc" />
        </pattern>
        <path
          id="face"
          d="M90 167L292 46Q307 37 326 44L606 145Q629 153 610 165L405 291Q390 300 369 293L94 192Q68 182 90 167Z"
        />
        <path
          id="wall"
          d="M80 179Q80 187 94 192L369 293Q390 300 405 291L610 165Q619 159 619 154V216Q619 222 610 228L405 354Q390 363 369 356L94 255Q80 250 80 242Z"
        />
        <clipPath id="cut">
          <use href="#face" />
        </clipPath>
        <g id="slab" stroke="var(--glass-rim, white)">
          <use
            href="#face"
            y="63"
            fill="var(--glass-deep, #768c8e)"
            fillOpacity=".38"
            stroke="#728b8b"
            strokeWidth="2"
          />
          <use
            href="#face"
            y="56"
            fill="var(--glass-shade, #e7f3f2)"
            fillOpacity=".37"

            strokeWidth="3"
          />
          <use href="#face" y="46" fill="none" stroke="var(--glass-tint, #faffff)" strokeWidth="1.5" />
          <use href="#wall" fill="url(#edge)" fillOpacity=".88" stroke="#718687" strokeWidth=".8" />
          <path
            d="M83 237Q84 244 97 249L370 350Q390 357 403 348L609 222Q616 218 616 211"
            fill="none"

            strokeWidth="2.5"
          />
          <path
            d="M86 192L86 235M390 302V353M614 170V208"

            opacity=".85"
            strokeWidth="2.5"
          />
          <use href="#face" fill="url(#glass)" strokeWidth="3" />
          <use href="#face" transform="translate(8 4) scale(.977)" stroke="#718888" strokeOpacity=".5" fill="none" />
          <use
            href="#face"
            transform="translate(12 6) scale(.966)"

            strokeOpacity=".9"
            fill="none"
          />
          <g clipPath="url(#cut)" opacity="var(--glass-shine, .43)" fill="url(#shine)" stroke="none">
            <path d="M-30 190L199 13H327L56 254ZM305 320L551 37H588L376 320Z" />
          </g>
        </g>
      </defs>
      <g className="cast-shadow" filter="url(#blur)">
        <use href="#face" transform="translate(10 435) scale(.98 .87)" fill="#132c30" opacity=".23" />
        <path d="M112 588L395 690L644 525L580 479Z" fill="#546a6b" opacity=".22" />
      </g>

      <g id="base">
        <use href="#face" y="70" fill="#405a5e" opacity=".3" filter="url(#soft)" />
        <use href="#slab" />
        <g clipPath="url(#cut)">
          <ellipse cx="362" cy="137" rx="290" ry="158" fill="url(#glow)" opacity=".75" />
          <path
            d="M91 157L382 266L612 127"
            fill="none"
            stroke="#fe6b31"
            strokeWidth="7"
            opacity=".4"
            filter="url(#soft)"
          />
        </g>

        <text className="verb" fill="#2f4141" transform="matrix(1 .366 0 1 120 240)">
          Test
        </text>
        <text fill="#233e40" transform="matrix(.93 -.573 0 1 423 313)">
          the code
        </text>
      </g>
      <g id="core">
        <use href="#wall" fill="url(#red)" stroke="#d84313" />
        <path d="M84 244 372 351Q390 358 404 349L616 219" fill="none" stroke="#ffbd83" strokeWidth="2" />
        <use href="#face" fill="url(#fire)" stroke="#ffae66" strokeWidth="2" />
        <use href="#face" fill="url(#grid)" opacity=".63" />
        <use href="#face" transform="translate(9 4.5) scale(.974)" stroke="#ffbd80" fill="none" />

        <g transform="matrix(1 .365 -.69 .47 340 171)" stroke="white" strokeWidth="4" fill="none" strokeLinecap="round">
          <path d="M-127 61H-60Q-45 61-45 46V-21Q-45-34-31-34H52Q67-34 67-18V58H140" opacity=".36" />
          <path d="M-46 21H18Q35 21 35 39V96M68 10H131" opacity=".63" />
          <path d="M-127 61H-60Q-45 61-45 46V-21Q-45-34-31-34H52Q67-34 67-18V58H140" />
          <circle cx="-127" cy="61" r="10" fill="white" stroke="#ea4b11" strokeWidth="2" />
          <circle cx="-45" cy="21" r="10" fill="white" stroke="#ea4b11" strokeWidth="2" />
          <circle cx="-45" cy="-34" r="10" fill="white" stroke="#ea4b11" strokeWidth="2" />
          <circle cx="67" cy="-34" r="10" fill="white" stroke="#ea4b11" strokeWidth="2" />
          <circle cx="67" cy="10" r="10" fill="white" stroke="#ea4b11" strokeWidth="2" />
          <circle cx="140" cy="58" r="10" fill="white" stroke="#ea4b11" strokeWidth="2" />
          <circle cx="35" cy="96" r="10" fill="white" stroke="#ea4b11" strokeWidth="2" />
          <circle cx="131" cy="10" r="10" fill="white" stroke="#ea4b11" strokeWidth="2" />
        </g>
        <text className="verb" fill="#fff" transform="matrix(1 .366 0 1 120 240)">
          Verify
        </text>
        <text fill="white" transform="matrix(.93 -.573 0 1 423 313)">
          the model
        </text>
      </g>
      <g id="lid">
        <use className="frost" href="#face" fill="#fcffff" />
        <use href="#slab" />
        <g clipPath="url(#cut)">
          <path id="light" d="M-140 310 40 15H155L-25 310Z" fill="url(#shine)" opacity="0" />
        </g>
        <g clipPath="url(#cut)">
          <ellipse cx="365" cy="320" rx="280" ry="119" fill="url(#glow)" opacity=".62" />
        </g>
        <g transform="matrix(3.6 1.31 -2.85 1.74 337 104)">
          <use href="#mark" y="1" fill="#6d8385" opacity=".46" />
          <use href="#mark" fill="#fff" opacity=".93" stroke="white" strokeWidth=".4" />
        </g>
        <path d="M97 166L291 50Q307 40 325 47L603 147" stroke="var(--glass-rim, white)" fill="none" strokeWidth="2" />
        <text className="verb" fill="#2f4141" transform="matrix(1 .366 0 1 120 240)">
          Specify
        </text>
        <text fill="#283e3e" transform="matrix(.93 -.573 0 1 423 313)">
          the rules
        </text>
      </g>
    </svg>
  );
}
