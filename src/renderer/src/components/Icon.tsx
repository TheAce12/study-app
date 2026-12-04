import type { ReactNode } from 'react'
/**
 * Line icons in the spirit of Apple's SF Symbols (1.6px rounded strokes on a 24px grid).
 * Drawn by hand as inline SVG: crisp at any size, coloured by `currentColor`.
 */
const PATHS: Record<string, ReactNode> = {
  // book.closed
  study: (
    <>
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H18a1 1 0 0 1 1 1v13.5H6.5A1.5 1.5 0 0 0 5 19V4.5Z" />
      <path d="M5 19a1.5 1.5 0 0 0 1.5 1.5H19V17.5" />
      <path d="M9 7.5h6" />
    </>
  ),
  // chevron.left.forwardslash.chevron.right
  code: (
    <>
      <path d="m8 7-5 5 5 5" />
      <path d="m16 7 5 5-5 5" />
      <path d="m14 4-4 16" />
    </>
  ),
  // flowchart: a step, a branch, two outcomes
  algos: (
    <>
      <rect x="8.5" y="3" width="7" height="5" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
      <rect x="14" y="16" width="7" height="5" rx="1.5" />
      <path d="M12 8v4M6.5 16v-4h11v4" />
    </>
  ),
  // clock.arrow.circlepath
  history: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3.5 4.5v4h4" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  // chart.bar
  stats: (
    <>
      <path d="M5 20V13" />
      <path d="M10 20V8" />
      <path d="M15 20v-9" />
      <path d="M20 20V4.5" />
    </>
  ),
  // gearshape
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5" />
      <circle cx="12" cy="12" r="6.2" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  play: <path d="M8 5.5v13a.6.6 0 0 0 .9.5l10.4-6.5a.6.6 0 0 0 0-1L8.9 5a.6.6 0 0 0-.9.5Z" fill="currentColor" stroke="none" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />,
  doc: (
    <>
      <path d="M14 3H7.5A1.5 1.5 0 0 0 6 4.5v15A1.5 1.5 0 0 0 7.5 21h9a1.5 1.5 0 0 0 1.5-1.5V7l-4-4Z" />
      <path d="M14 3v4h4" />
    </>
  ),
  close: <path d="m7 7 10 10M17 7 7 17" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" />
      <path d="M4.5 14.5v3A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5v-3" />
    </>
  ),
  sparkles: (
    <>
      <path d="M11 3.5 12.6 8l4.4 1.6-4.4 1.6L11 15.7l-1.6-4.5L5 9.6 9.4 8 11 3.5Z" />
      <path d="M18 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  // pencil.tip
  pen: (
    <>
      <path d="M16.6 3.9a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L8.6 18.9 4 20l1.1-4.6L16.6 3.9Z" />
      <path d="m14.5 6 3.5 3.5" />
    </>
  ),
  // eraser
  eraser: (
    <>
      <path d="M8.5 20.5 3.9 15.9a1.8 1.8 0 0 1 0-2.6l9.4-9.4a1.8 1.8 0 0 1 2.6 0l4.2 4.2a1.8 1.8 0 0 1 0 2.6L11 20.5H8.5Z" />
      <path d="m9.3 9.9 6.8 6.8" />
      <path d="M11 20.5h9" />
    </>
  ),
  // hand.raised
  hand: (
    <>
      <path d="M8.5 12.5V5.8a1.4 1.4 0 0 1 2.8 0v5.7" />
      <path d="M11.3 11V4.4a1.4 1.4 0 0 1 2.8 0V11" />
      <path d="M14.1 11.2V5.6a1.4 1.4 0 0 1 2.8 0v7.6" />
      <path d="M8.5 12.6 7 10.9a1.5 1.5 0 0 0-2.3 1.9l3.6 5A6 6 0 0 0 13.2 20.5h.6a5 5 0 0 0 5-5v-4.4a1.4 1.4 0 0 0-2.8 0" />
    </>
  ),
  // arrow.uturn.backward / forward
  undo: (
    <>
      <path d="M9 14 4.5 9.5 9 5" />
      <path d="M4.5 9.5h10a5 5 0 0 1 0 10H11" />
    </>
  ),
  redo: (
    <>
      <path d="m15 14 4.5-4.5L15 5" />
      <path d="M19.5 9.5h-10a5 5 0 0 0 0 10H13" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 6.5h15M9.5 6.5V4.8a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.7" />
      <path d="m6.5 6.5.9 12.2a1.8 1.8 0 0 0 1.8 1.7h5.6a1.8 1.8 0 0 0 1.8-1.7l.9-12.2" />
      <path d="M10.2 10.5v6M13.8 10.5v6" />
    </>
  ),
  minus: <path d="M5 12h14" />,
  // arrow.up.left.and.arrow.down.right (fit)
  fit: (
    <>
      <path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15" />
    </>
  ),
  // rectangle.stack (flashcards)
  review: (
    <>
      <rect x="4.5" y="8" width="15" height="11.5" rx="2" />
      <path d="M7 5.5h10M9 3h6" />
    </>
  ),
  // calendar
  planner: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2.2" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
      <path d="M8 14h2M12 14h2M8 17h2" />
    </>
  ),
  // timer (mock test)
  mock: (
    <>
      <circle cx="12" cy="13" r="7.5" />
      <path d="M12 13V9M10 3h4M18.5 6.5l1.5-1.5" />
    </>
  ),
  // function (formula sheet): a sigma
  formulas: <path d="M17.5 5.5h-11l5.5 6.5-5.5 6.5h11" />,
  // magnifyingglass
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </>
  ),
  // lightbulb
  hint: (
    <>
      <path d="M9 17.5h6M10 20.5h4" />
      <path d="M12 3.5a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2v.7h5.2v-.7c0-.8.4-1.5 1-2A6 6 0 0 0 12 3.5Z" />
    </>
  ),
  // books.vertical (past papers library)
  library: (
    <>
      <rect x="3.5" y="4" width="4.5" height="16" rx="1" />
      <rect x="8" y="4" width="4.5" height="16" rx="1" />
      <path d="m13.6 5.3 4.3-1.1a1 1 0 0 1 1.2.7l3 13.6a1 1 0 0 1-.7 1.2l-2.6.6a1 1 0 0 1-1.2-.7l-3-13.6" />
      <path d="M3.5 8h4.5M8 8h4.5M3.5 16h4.5M8 16h4.5" />
    </>
  ),
  // arrow.down.to.line
  download: <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />,
  // arrow.clockwise
  refresh: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4v4h-4" />
    </>
  ),
  // xmark.circle (mistakes)
  mistakes: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m9 9 6 6M15 9l-6 6" />
    </>
  ),
  // viewfinder (capture)
  capture: <path d="M4.5 9V5.5a1 1 0 0 1 1-1H9M15 4.5h3.5a1 1 0 0 1 1 1V9M19.5 15v3.5a1 1 0 0 1-1 1H15M9 19.5H5.5a1 1 0 0 1-1-1V15" />,
  // arrow.up.left.and.arrow.down.right / arrow.down.right.and.arrow.up.left (full screen on / off)
  expand: <path d="M14 4.5h5.5V10M19.5 4.5 13.5 10.5M10 19.5H4.5V14M4.5 19.5l6-6" />,
  collapse: <path d="M19.5 10.5h-6v-6M13.5 10.5l6-6M4.5 13.5h6v6M10.5 13.5l-6 6" />,
  warning: (
    <>
      <path d="M10.3 4.3 2.9 17.5A2 2 0 0 0 4.6 20.5h14.8a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9.5v4.5M12 17.2v.1" />
    </>
  )
}

export function Icon({ name, size = 18, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className ?? ''}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name] ?? null}
    </svg>
  )
}
