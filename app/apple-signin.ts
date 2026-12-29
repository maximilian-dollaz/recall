// Connecting Roam on an iPhone or iPad (29 Dec 2026). Roam's sign-in page lives at ro.am/r/, and Roam tells Apple that
// every ro.am/r/ address belongs to its app: with the app installed, a tap on Connect Roam opens the app, and the
// approval never comes back. So there Recall shows this page first: the sign-in link to paste into Safari's address
// bar (a pasted address stays in Safari), or to send to a computer. The link names the person it's for, so it can be
// finished in any browser, signed in to Recall or not. A computer goes straight to the sign-in.
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** "phone": certainly an iPhone or iPad. "maybe": an iPad calls itself a Mac, and only the page can tell
 *  (from the Home Screen it leaves "Safari" out as well). */
export const appleTouch = (ua: string): "phone" | "maybe" | "no" => (/iPhone|iPad|iPod/.test(ua) ? "phone" : /Macintosh/.test(ua) && /AppleWebKit\//.test(ua) && !/Chrome\/|Firefox\/|Edg\//.test(ua) ? "maybe" : "no");

export const page = (person: string) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect Roam</title><link rel="icon" href="/static/icon-32.png">
<style>body{font:17px/1.5 -apple-system,system-ui,sans-serif;background:#f3f4f1;color:#1d2420;margin:0;padding:24px 16px 40px}main{max-width:460px;margin:0 auto}
h1{font-size:1.6rem;margin:16px 0 8px}h1,li{overflow-wrap:anywhere}h2{font-size:1.05rem;margin:28px 0 4px}p{margin:0 0 12px}ol{margin:0 0 16px;padding-left:22px}li{margin:6px 0}
.b{font:inherit;font-weight:600;box-sizing:border-box;display:block;width:100%;min-height:48px;padding:11px 16px;border-radius:13px;border:1px solid #2d5a46;background:#2d5a46;color:#fff;text-align:center;text-decoration:none;cursor:pointer}
.b.q{background:none;color:inherit;border-color:#7d8a82}.b[disabled]{opacity:.6}a.t{display:inline-flex;align-items:center;min-height:44px;color:inherit}#said{min-height:1.5em;margin:10px 0 12px}#said .b{margin-top:10px}
#url{font:13px/1.4 ui-monospace,monospace;overflow-wrap:anywhere;user-select:all;-webkit-user-select:all;padding:12px;border:1px solid #7d8a82;border-radius:11px}
@media(prefers-color-scheme:dark){body{background:#141917;color:#e6ebe7}.b{background:#b9dcc8;border-color:#b9dcc8;color:#11201a}.b.q{background:none;color:inherit}}</style>
<main id="m" hidden>
<div id="todo"><a class="t" id="back" href="/connectors">← Back</a><h1>Connect Roam for ${esc(person)}</h1>
<p>On an iPhone or iPad, the Roam app opens in place of Roam's sign-in page. So paste the link into Safari yourself, or finish on a computer.</p>
<button class="b" id="copy" disabled>Copy the sign-in link</button>
<p id="said" role="status">Getting your link.</p>
<p id="url" hidden></p>
<ol><li>Open a new tab in Safari.</li><li>Paste the link into the address bar and press Go.</li><li>Sign in to Roam as ${esc(person)} and allow Recall.</li><li>Come back here. This page says when it's connected.</li></ol>
<h2>Roam app still opens?</h2><p>Send the link to your computer and open it there. It works in any browser for 30 minutes.</p>
<button class="b q" id="share" disabled>Send the link</button>
<h2>No Roam app on this device?</h2><a class="t" id="direct" href="/connect/roam?go=1">Sign in here</a></div>
<div id="done" role="status" hidden><h1>Roam is connected</h1><p id="then">Your meetings are coming in to Recall.</p><a class="b" id="ok" href="/connectors">Done</a></div></main>
<noscript><meta http-equiv="refresh" content="0;url=/connect/roam?go=1"></noscript>
<script>
const $ = (s) => document.querySelector(s), said = (t) => { $('#said').textContent = t; };
// Back to where Connect Roam was tapped: Connectors, the Save page or welcome (which goes on from the step it was at).
const from = document.referrer.startsWith(location.origin + '/') ? new URL(document.referrer).pathname : '', known = ['/', '/connectors', '/welcome'].includes(from) && history.length > 1;
if (known) $('#back').onclick = (e) => { e.preventDefault(); history.back(); };
if (known) $('#ok').onclick = (e) => { e.preventDefault(); if (from === '/welcome') history.back(); else location.href = from; }; // loaded fresh, so it shows Roam connected
const ask = (u) => fetch(u, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
const off = (x) => { $('#copy').disabled = $('#share').disabled = x; };
let url = '', got = 0, was, done = false, timer, failed = false;
function trouble(t, label, go) { failed = true; off(true); said(t + ' '); const b = document.createElement('button'); b.className = 'b q'; b.textContent = label; b.onclick = go; $('#said').append(b); }
async function get(quiet) {
  if (!quiet) { failed = false; said('Getting your link.'); }
  try {
    const r = await ask('/connect/roam?link=1');
    if (r.status === 401) return trouble("You're signed out of Recall.", 'Sign in', () => location.reload());
    if (!r.ok) throw 0; const next = (await r.json()).url;
    if (url && next !== url) { said('Your link is new. Copy it again.'); if (!$('#url').hidden) $('#url').textContent = next; } else if (!quiet) said('');
    url = next; got = Date.now(); off(false);
  } catch { if (!quiet) trouble("Roam's sign-in didn't open.", 'Try again', () => get()); }
}
const show = () => { $('#url').textContent = url; $('#url').hidden = false; };
async function copy() { try { await navigator.clipboard.writeText(url); return true; } catch { show(); return false; } }
$('#copy').onclick = async () => said(await copy() ? 'Copied. Now paste it into Safari.' : 'Press and hold the link below to copy it.');
$('#share').onclick = async () => {
  if (navigator.share) { try { await navigator.share({ url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  said(await copy() ? 'Copied. Send it to your computer.' : 'Press and hold the link below to copy it.');
};
// Finished in Safari or on the computer: this page says so by itself, also when it was reloaded meanwhile. A sign-in that
// stopped working is still "connected", so then only a newer one counts.
async function check() {
  clearTimeout(timer);
  try {
    const q = await ask('/api/connectors'); if (q.status === 401 && !failed && !done) trouble("You're signed out of Recall.", 'Sign in', () => location.reload());
    const r = (await q.json()).roam, at = r.signed_in_at || '', admin = /admin's OK/.test(r.error || '');
    if (was === undefined) was = at;
    if (r.connected && (!r.error || admin || at !== was)) done = true;
    if (done) { $('#todo').hidden = true; $('#done').hidden = false; const t = r.error || 'Your meetings are coming in to Recall.'; if ($('#then').textContent !== t) $('#then').textContent = t; }
    else if (!failed && got && Date.now() - got > 5 * 60000) get(true); // the link stays good while this page is open
  } catch {}
  clearTimeout(timer); timer = setTimeout(check, 4000);
}
const back = async () => { if (document.hidden) return; await check(); if (!done && !failed && got) get(true); };
document.addEventListener('visibilitychange', back); addEventListener('pageshow', (e) => { if (e.persisted) back(); });
if (!/iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1)) location.replace('/connect/roam?go=1');
else { $('#m').hidden = false; check().then(() => { if (!done && !failed) get(); }); }
</script></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
