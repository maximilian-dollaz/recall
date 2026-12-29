// New tab: what connectors brought in, ten at a time, waiting for Keep or Skip (app/intake.ts).
// One item at a time. The librarian's suggestion is filled in; the person changes what's wrong.
// A Google Doc with tabs shows each tab as a row: keep, private or public, remind.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const post = (u, body) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const SOURCE = (s) => s.startsWith('drive:') ? 'Google Drive' : s === 'meeting:granola' ? 'Granola' : s === 'meeting:otter' ? 'Otter' : s === 'meeting:roam' ? 'Roam' : s === 'apple-notes' ? 'Apple Notes' : 'a connector';
  let state = { items: [], limit: 10, projects: [] }, choice = null, el = null, poll = null, batch = 0; // batch: how many this round started with

  const seg = (name, on, a, b) => `<span class="ik-seg" data-seg="${name}"><button type="button" data-v="0" aria-pressed="${!on}">${a}</button><button type="button" data-v="1" aria-pressed="${on}">${b}</button></span>`;
  const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = { check: svg('<path d="M5 12l5 5L20 7"/>'), dash: svg('<path d="M7 12h10"/>'), lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
    world: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'), bell: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>') };
  const icon = (on, yes, no, label) => `<button type="button" class="ik-ico" aria-pressed="${on}" aria-label="${label}">${on ? yes : no}</button>`;

  function fresh(it) {
    const p = it.proposal ?? { private: true, remind: false };
    return { id: it.id, project: p.project ?? '', private: p.private !== false, remind: !!p.remind,
      tabs: it.sections?.map((_, i) => ({ keep: true, private: p.tabs?.[i]?.private !== false, remind: !!p.tabs?.[i]?.remind })) };
  }

  function render() {
    const its = state.items, it = its[0];
    badge();
    if (!it) { batch = 0; el.innerHTML = `<p class="ik-empty">Nothing new is waiting.</p><p class="small muted">New items from your connectors come here, ${state.limit} at a time. <a href="/connectors" style="color:inherit">Connectors</a></p>`; return; }
    if (!choice || choice.id !== it.id || (!choice.touched && it.proposal && !choice.had)) { choice = fresh(it); choice.had = !!it.proposal; }
    batch = Math.max(batch, its.length); const done = batch - its.length;
    const tabs = it.sections?.length ? `<div class="ik-tabs"><div class="ik-th"><span>Tab</span><span>Keep · Private · Remind</span></div>${it.sections.map((s, i) => { const t = choice.tabs[i]; return `
      <div class="ik-tr${t.keep ? '' : ' off'}" data-i="${i}"><span class="ik-tt" title="${esc(s.text.slice(0, 300))}">${esc(s.title)}</span><span class="ik-tc">
        ${icon(t.keep, I.check, I.dash, 'Keep this tab')}${icon(t.private, I.lock, I.world, t.private ? 'Private' : 'Public')}${icon(t.remind, I.bell, I.dash, 'Remind me')}</span></div>`; }).join('')}</div>` : '';
    el.innerHTML = `
      <div class="ik-head"><span>New from ${SOURCE(it.source)}</span><span>${done + 1} of ${batch}</span></div>
      <div class="ik-bar"><i style="width:${Math.round((done / batch) * 100)}%"></i></div>
      <article class="ik-card">
        <h3 class="ik-title">${esc(it.title)}</h3>
        <p class="ik-sub">${it.sections?.length ? `Google Doc, ${it.sections.length} tabs. Stays one doc.` : esc(SOURCE(it.source))}</p>
        ${it.sections?.length ? '' : `<p class="ik-prev">${esc(it.preview || '')}</p>`}
        <div class="ik-row"><label for="ik-proj">Project</label><input id="ik-proj" list="ik-projects" value="${esc(choice.project)}" placeholder="${it.proposal ? 'No project' : 'Sorting…'}"><datalist id="ik-projects">${state.projects.map((n) => `<option value="${esc(n)}">`).join('')}</datalist></div>
        ${it.sections?.length ? '' : `<div class="ik-row"><span>Who can see</span>${seg('private', !choice.private, 'Private', 'Public')}</div>
        <div class="ik-row"><span>Remind me</span>${seg('remind', choice.remind, 'No', 'Yes')}</div>`}
        ${it.proposal?.reason ? `<p class="ik-why">${esc(it.proposal.reason)}</p>` : ''}
        ${tabs}
      </article>
      <div class="ik-btns"><button type="button" class="rm-second" data-a="skip">${it.sections?.length ? 'Skip all' : 'Skip'}</button><button type="button" class="primary" data-a="keep">${it.sections?.length ? 'Keep as set' : 'Keep'}</button></div>
      <p class="ik-err small" hidden></p>`;
    wire(it);
  }

  function wire(it) {
    const touch = () => { choice.touched = true; };
    el.querySelector('#ik-proj').oninput = (e) => { choice.project = e.target.value; touch(); };
    el.querySelectorAll('[data-seg]').forEach((s) => s.querySelectorAll('button').forEach((b) => b.onclick = () => {
      const on = b.dataset.v === '1';
      if (s.dataset.seg === 'private') choice.private = !on; else choice.remind = on;
      touch(); render();
    }));
    el.querySelectorAll('.ik-tr').forEach((row) => row.querySelectorAll('.ik-ico').forEach((b, k) => b.onclick = () => {
      const t = choice.tabs[+row.dataset.i]; const key = ['keep', 'private', 'remind'][k]; t[key] = !t[key]; touch(); render();
    }));
    el.querySelectorAll('[data-a]').forEach((b) => b.onclick = async () => {
      el.querySelectorAll('[data-a]').forEach((x) => x.disabled = true);
      const r = b.dataset.a === 'skip' ? await post('/api/intake/skip', { id: it.id })
        : await post('/api/intake/keep', { id: it.id, project: choice.project.trim() || undefined, private: choice.private, remind: choice.remind, tabs: choice.tabs });
      if (!r.ok) { const e = el.querySelector('.ik-err'); e.textContent = (await r.json().catch(() => ({}))).error || 'That didn\'t go through. Try again.'; e.hidden = false; el.querySelectorAll('[data-a]').forEach((x) => x.disabled = false); return; }
      state.items.shift(); choice = null; render();
    });
  }

  function badge() { const c = document.getElementById('intake-count'); if (c) { c.textContent = state.items.length; c.hidden = !state.items.length; } }

  async function load() {
    const r = await fetch('/api/intake').catch(() => null); if (!r?.ok) return;
    const d = await r.json(); const first = state.items[0]?.id;
    state = d; if (el && (!choice || state.items[0]?.id !== first || !choice.touched)) render(); else badge();
  }

  window.loadIntake = (into) => {
    el = into; choice = null; render(); load();
    clearInterval(poll); poll = setInterval(() => { if (!el.isConnected || el.closest('[hidden]')) return clearInterval(poll); if (state.items.some((i) => !i.proposal) || !state.items.length) load(); }, 4000);
  };
  window.intakeBadge = load;
})();
