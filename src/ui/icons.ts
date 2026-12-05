/** Small inline SVG icon set (stroke icons, inherit colour). */
const svg = (d: string, extra = '') =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;

export const icons = {
  library: svg('<path d="M4 4.5v15M9 4.5v15M14 6l4.2-1.2L21 18.6l-4.2 1.2z"/>'),
  history: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M4.4 7.4l2 1.2M17.6 15.4l2 1.2M4.4 16.6l2-1.2M17.6 8.6l2-1.2"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
  dots: svg('<circle cx="12" cy="5.5" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="18.5" r="1.3" fill="currentColor"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  file: svg('<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/>'),
  folder: svg('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
  download: svg('<path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14"/>'),
  refresh: svg('<path d="M19.5 8A8 8 0 0 0 5 7.5M4.5 4v3.8H8.3M4.5 16a8 8 0 0 0 14.5.5M19.5 20v-3.8h-3.8"/>'),
  trash: svg('<path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  hand: svg('<path d="M8 12V5.8a1.3 1.3 0 0 1 2.6 0V11M10.6 10V4.5a1.3 1.3 0 0 1 2.6 0V10M13.2 10V5.5a1.3 1.3 0 0 1 2.6 0V12M15.8 11a1.3 1.3 0 0 1 2.6 0v3.7A6 6 0 0 1 12.4 21H12a6 6 0 0 1-4.7-2.3L5 15.5a1.4 1.4 0 0 1 2.1-1.8L8 14.6"/>'),
  info: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/>'),
  book: svg('<path d="M4 5.5C6.8 4.5 9.6 4.7 12 6.5c2.4-1.8 5.2-2 8-1v13c-2.8-1-5.6-.8-8 1-2.4-1.8-5.2-2-8-1z"/><path d="M12 6.5v13"/>'),
};
