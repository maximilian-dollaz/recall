// Connecting Roam on an iPhone or iPad (29 Dec 2026). Roam's sign-in page lives at ro.am/r/, and Roam tells Apple that
// every ro.am/r/ address belongs to its app: with the app installed, a tap on Connect Roam opens the app, and the
// approval never comes back. So there Recall shows this page first: the sign-in link to paste into Safari's address
// bar (a pasted address stays in Safari), or to send to a computer. The link names the person it's for, so it can be
// finished in any browser, signed in to Recall or not. A computer goes straight to the sign-in.
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** "phone": certainly an iPhone or iPad. "maybe": an iPad calls itself a Mac, and only the page can tell. */
export const appleTouch = (ua: string): "phone" | "maybe" | "no" => (/iPhone|iPad|iPod/.test(ua) ? "phone" : /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome\/|Firefox\/|Edg\//.test(ua) ? "maybe" : "no");

export const page = (person: string) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect Roam</title><link rel="icon" href="/static/icon-32.png">
<style>body{font:17px/1.5 -apple-system,system-ui,sans-serif;background:#f3f4f1;color:#1d2420;margin:0;padding:24px 16px 40px}main{max-width:460px;margin:0 auto}
h1{font-size:1.6rem;margin:16px 0 8px}h2{font-size:1.05rem;margin:28px 0 4px}p{margin:0 0 12px}ol{margin:0 0 16px;padding-left:22px}li{margin:6px 0}
.b{font:inherit;font-weight:600;box-sizing:border-box;display:block;width:100%;min-height:48px;padding:11px 16px;border-radius:13px;border:1px solid #2d5a46;background:#2d5a46;color:#fff;text-align:center;text-decoration:none;cursor:pointer}
.b.q{background:none;color:inherit;border-color:#7d8a82}.b[disabled]{opacity:.6}a.t{display:inline-flex;align-items:center;min-height:44px;color:inherit}#said{min-height:1.5em;margin:10px 0 0}
#url{font:13px/1.4 ui-monospace,monospace;overflow-wrap:anywhere;user-select:all;-webkit-user-select:all;padding:12px;border:1px solid #7d8a82;border-radius:11px}
@media(prefers-color-scheme:dark){body{background:#141917;color:#e6ebe7}.b{background:#b9dcc8;border-color:#b9dcc8;color:#11201a}.b.q{background:none;color:inherit}}</style>
<main id="m" hidden><a class="t" href="/connectors">← Connectors</a>
<div id="todo"><h1>Connect Roam for ${esc(person)}</h1>
<p>On an iPhone or iPad, the Roam app opens in place of Roam's sign-in page. Finish in Safari's address bar or on a computer.</p>
<button class="b" id="copy" disabled>Copy the sign-in link</button>
<p id="said" role="status">Getting your link.</p>
<ol><li>Open Safari.</li><li>Paste the link into the address bar and press Go.</li><li>Sign in to Roam as ${esc(person)} and allow Recall.</li></ol>
<p id="url" hidden></p>
<h2>Roam app still opens?</h2><p>Send the link to a computer and open it there. It works in any browser for 30 minutes.</p>
<button class="b q" id="share" disabled>Send the link</button>
<h2>No Roam app on this device?</h2><a class="t" id="direct" href="/connect/roam?go=1">Sign in here</a></div>
<div id="done" hidden><h1>Roam is connected</h1><p>Your meetings are coming in to Recall.</p><a class="b" href="/connectors">Back to Connectors</a></div></main>
<noscript><meta http-equiv="refresh" content="0;url=/connect/roam?go=1"></noscript>
<script>
const $ = (s) => document.querySelector(s), said = (t) => { $('#said').textContent = t; };
if (!/iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1)) location.replace('/connect/roam?go=1');
else { $('#m').hidden = false; get(); }
let url = '', was;
async function get() {
  try { const r = await fetch('/connect/roam?link=1'); if (!r.ok) throw 0; url = (await r.json()).url; $('#copy').disabled = $('#share').disabled = false; said(''); }
  catch { said("Roam's sign-in didn't open. "); const b = document.createElement('button'); b.className = 'b q'; b.textContent = 'Try again'; b.onclick = () => { said('Getting your link.'); get(); }; $('#said').append(b); return; }
  check();
}
const show = () => { $('#url').textContent = url; $('#url').hidden = false; };
async function copy() { try { await navigator.clipboard.writeText(url); return true; } catch { show(); return false; } }
$('#copy').onclick = async () => said(await copy() ? 'Copied. Now paste it into Safari.' : 'Press and hold the link below to copy it.');
$('#share').onclick = async () => {
  if (navigator.share) { try { await navigator.share({ url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  said(await copy() ? 'Copied. Send it to your computer.' : 'Press and hold the link below to copy it.');
};
// Finished in Safari or on the computer: this page says so by itself. Only a sign-in newer than this page counts.
async function check() {
  try { const r = (await (await fetch('/api/connectors')).json()).roam, at = r.connected ? r.connected_at || 'yes' : ''; if (was === undefined) was = at; else if (at && at !== was) { $('#todo').hidden = true; $('#done').hidden = false; return; } } catch {}
  setTimeout(check, 4000);
}
</script></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
