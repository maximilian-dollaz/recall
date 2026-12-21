// Settings, always one tap away (Max, 16 Dec 2026: "a little gear icon in the bottom left").
// Like a root: low, steady, in the same place on every screen, never in the way of what you are doing.
// It opens Connectors, Recall's settings page. Pages that include this script get the gear; the settings page itself does not.
(() => {
  if (location.pathname.startsWith('/connectors')) return;
  const css = `
  .gear { position:fixed; z-index:80; left:calc(13px + env(safe-area-inset-left, 0px)); bottom:calc(13px + env(safe-area-inset-bottom, 0px));
    width:44px; height:44px; border-radius:50%; display:grid; place-items:center; text-decoration:none;
    color:var(--fg-2, var(--muted, #888)); background:var(--glass-dense, var(--glass, rgba(127,127,127,.12)));
    border:1px solid var(--rim, var(--line, rgba(127,127,127,.3)));
    -webkit-backdrop-filter:blur(21px) saturate(1.15); backdrop-filter:blur(21px) saturate(1.15);
    box-shadow:0 3px 13px rgba(0,0,0,.18); opacity:.8; transition:opacity .2s, color .2s, transform .5s }
  .gear svg { width:21px; height:21px; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round }
  .gear:hover, .gear:focus-visible { opacity:1; color:var(--fg, inherit) }
  .gear:hover svg { transform:rotate(60deg); transition:transform .5s }
  .gear:focus-visible { outline:2px solid var(--accent, currentColor); outline-offset:3px }
  /* On a phone the sticky Save button sits at the bottom too: leave the gear its own corner. */
  @media (max-width:720px) { body.has-gear .savebar { padding-left:55px } }
  /* The end of every page scrolls clear of the gear, so nothing stays under it. */
  body.has-gear .wrap { padding-bottom:calc(89px + env(safe-area-inset-bottom, 0px)) }
  /* A project board scrolls on its own: room below its last tile so the gear never covers it (found by the QA suite). */
  @media (max-width:720px) { body.has-gear .bd-body { padding-bottom:calc(70px + env(safe-area-inset-bottom, 0px)) } }
  @media print { .gear { display:none } }
  @media (prefers-reduced-motion: reduce) { .gear, .gear svg { transition:none !important } .gear:hover svg { transform:none } }`;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
  const a = document.createElement('a');
  a.className = 'gear'; a.href = '/connectors'; a.setAttribute('aria-label', 'Settings and connectors'); a.title = 'Settings and connectors';
  a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const add = () => { document.body.appendChild(a); document.body.classList.add('has-gear'); };
  document.body ? add() : document.addEventListener('DOMContentLoaded', add);
})();
