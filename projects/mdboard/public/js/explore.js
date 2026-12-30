/**
 * explore.js  ─  핵심 검색 · 키워드 맵 화면
 * mdBoard (외부 라이브러리 없음)
 */
(() => {
  const $   = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const send = (msg) => window.parent !== window && window.parent.postMessage(msg, '*');
  const params = new URLSearchParams(location.search);
  const quote = (s) => /\s/.test(s) ? `"${s}"` : s;
  let tab = null, graph = null, folder = Store.get('explore-folder', '');
  $('exploreRoot').classList.add('theme-' + Store.get('view-theme', 'ivory'));

  /* ── 탭 ── */
  function setTab(next) {
    tab = next;
    document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
    $('tabSearch').hidden = tab !== 'search';
    $('tabMap').hidden    = tab !== 'map';
    $('exInput').placeholder = tab === 'map' ? '맵에서 키워드 찾기' : '찾을 내용 (예: 급여 소급)';
    send({ type: 'explore-tab', tab });
    if (tab === 'map') showMap(); else runSearch();
  }
  document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { if (b.dataset.tab !== tab) setTab(b.dataset.tab); });

  let timer = null;
  $('exInput').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => tab === 'map' ? findNode() : runSearch(), 220);
  });

  const inFolder = () => folder ? '&folder=' + encodeURIComponent(folder) : '';
  async function getGraph() {
    if (graph && graph.of === folder) return graph;
    const of = folder, g = await API.get('/mdboard/api/graph?' + inFolder().slice(1));
    if (of !== folder) return getGraph(); // 불러오는 사이 다른 폴더를 골랐다
    if (folder && !(g.folders || []).some(f => f.key === folder)) { folder = ''; Store.set('explore-folder', ''); return getGraph(); } // 없어진 폴더
    g.of = of; graph = g; renderFolders();
    return g;
  }

  /* ── 폴더 필터: 전체 + 각 폴더 (검색·맵 공통) ── */
  function renderFolders() {
    $('wordsBtn').hidden = !graph.canManage;
    const list = graph.folders || [], total = list.reduce((n, f) => n + (f.key.includes('/') ? 0 : f.count), 0), top = folder.split('/')[0];
    $('exFolders').innerHTML = list.length < 2 ? '' : [{ key: '', name: '전체', count: total },
      ...list.filter(f => !f.key.includes('/') || f.key.split('/')[0] === top) // 하위 폴더는 그 상위 폴더를 골랐을 때만
        .map(f => f.key.includes('/') ? { ...f, name: '└ ' + f.key.split('/').pop() } : f)]
      .map(f => `<button class="kn-chip" data-folder="${esc(f.key)}" aria-pressed="${f.key === folder}">${esc(f.name)}<i>${f.count}</i></button>`).join('');
  }
  function setFolder(next) {
    if (next === folder) return;
    folder = next; Store.set('explore-folder', folder);
    document.querySelectorAll('[data-folder]').forEach(b => b.setAttribute('aria-pressed', b.dataset.folder === folder));
    tab === 'map' ? showMap() : runSearch();
  }

  /* ══ 핵심 검색 ══ */
  let seq = 0;
  async function runSearch() {
    const q = $('exInput').value.trim(), my = ++seq;
    try {
      const g = await getGraph(); // 폴더 목록 표시와 없어진 폴더 정리도 여기서 된다
      if (my !== seq) return;
      if (!q) return renderStart(g);
      const r = await API.get('/mdboard/api/search?q=' + encodeURIComponent(q) + inFolder());
      if (my === seq) renderResults(r, q);
    } catch (e) {
      if (my === seq) $('exResults').innerHTML = `<p class="ex-info">검색하지 못했습니다. (${esc(e.message)})</p>`;
    }
  }
  const mark = (text, terms) => {
    if (!terms.length) return esc(text);
    const re = new RegExp('(' + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
    return text.split(re).map((p, i) => i % 2 ? `<mark>${esc(p)}</mark>` : esc(p)).join('');
  };
  const chip = (label, count, q = quote(label), cls = '') =>
    `<button class="kn-chip ${cls}" data-q="${esc(q)}">${esc(label)}${count ? `<i>${count}</i>` : ''}</button>`;

  function sectionHtml(d, s, terms, trail = true) {
    const path = trail && s.trail.length ? `<span>${esc(s.trail.join(' › '))} › </span>` : '';
    return `<button class="ex-sec" data-path="${esc(d.path)}" data-h="${esc(s.heading)}" data-n="${s.nth}">
      ${s.heading && s.heading !== d.title ? `<h3>${path}${mark(s.heading, terms)}</h3>` : ''}
      <ul>${s.points.map(p => p.type === 'code' ? `</ul><pre>${mark(p.text, terms)}</pre><ul>` : `<li>${mark(p.text, terms)}</li>`).join('')}</ul></button>`;
  }
  function renderResults(r, q) {
    const out = $('exResults');
    if (!r.total) {
      out.innerHTML = `<p class="ex-info">‘${esc(q)}’에 맞는 내용이 없습니다. 단어를 줄이거나 짧게 바꿔 보세요.</p>` +
        (folder ? '<button class="kn-chip" data-folder="">전체 폴더에서 찾기</button>' : '');
      return;
    }
    out.innerHTML = `<p class="ex-info">문서 ${r.total}개${r.total > r.results.length ? ` 중 ${r.results.length}개 표시` : ''}</p>` +
      (r.related.length ? `<div class="kn-chips" aria-label="함께 나오는 키워드">${r.related.map(k => chip(k)).join('')}</div>` : '') +
      r.results.map(d => `<article class="ex-doc">
        <header><button class="ex-title" data-path="${esc(d.path)}">${mark(d.title, r.terms)}</button>
          <span class="ex-meta">${[d.folder && '📁 ' + esc(d.folder), formatDate(d.modified), d.matches > d.sections.length && `관련 구역 ${d.matches}곳`, d.copies.length && `같은 내용의 사본 ${d.copies.length}개`].filter(Boolean).join(' · ')}</span></header>
        ${d.sections.map(s => sectionHtml(d, s, r.terms)).join('')}</article>`).join('');
    $('tabSearch').scrollTop = 0;
  }
  function renderStart(g) {
    const shared = g.keywords.filter(k => k.docs.length > 1).slice(0, 24);
    $('exResults').innerHTML =
      (shared.length ? `<div class="ex-start"><p class="ex-h">여러 문서를 잇는 키워드</p><div class="kn-chips">${shared.map(k => chip(k.label, k.docs.length)).join('')}</div></div>` : '') +
      (g.tags.length ? `<div class="ex-start"><p class="ex-h">태그</p><div class="kn-chips">${g.tags.slice(0, 40).map(t => chip('#' + t.label, t.docs.length, '#' + t.label, 'tag')).join('')}</div></div>` : '') +
      `<p class="ex-h">좁혀서 찾기</p><table class="ex-help">
        <tr><td><code>급여 소급</code></td><td>두 단어가 모두 있는 문서</td></tr>
        <tr><td><code>"4대 보험"</code></td><td>띄어쓰기까지 같은 구문</td></tr>
        <tr><td><code>급여 -한국</code></td><td>‘한국’이 있는 문서 제외</td></tr>
        <tr><td><code>#태그</code></td><td>태그가 붙은 문서</td></tr>
        <tr><td><code>파일:SAP</code> <code>폴더:학습</code></td><td>제목이나 폴더로 한정</td></tr></table>`;
  }

  /* ══ 단어 관리 (admin) ══ */
  async function saveWords(words, excluded) {
    const r = await API.post('/mdboard/api/stopwords', { words, excluded });
    graph = null; // 맵·키워드를 새 기준으로 다시 불러온다
    if (tab === 'map') await showMap(); else runSearch();
    return r;
  }
  function renderWords(w) {
    const list = (words, act, mark, title) => `<div class="kn-chips">${words.map(x =>
      `<button class="kn-chip" data-word="${esc(x)}" data-act="${act}" title="${title}">${esc(x)}<b>${mark}</b></button>`).join('')}</div>`;
    const open = $('wordsList').querySelector('details')?.open;
    $('wordsList').innerHTML =
      `<p class="ex-h">직접 제외한 단어 ${w.added.length}개${w.added.length ? ' · 누르면 다시 씁니다' : ''}</p>` +
      (w.added.length ? list(w.added, 'use', '✕', '눌러서 다시 쓰기') : '<p class="ex-info">아직 없습니다.</p>') +
      (w.removed.length ? `<p class="ex-h">기본 제외에서 되살린 단어 ${w.removed.length}개 · 누르면 다시 제외합니다</p>${list(w.removed, 'hide', '✕', '눌러서 다시 제외')}` : '') +
      `<details${open ? ' open' : ''}><summary>기본 제외 단어 ${w.defaults.length}개</summary><p class="ex-info">누르면 키워드로 다시 씁니다.</p>${list(w.defaults, 'use', '✕', '눌러서 키워드로 쓰기')}</details>`;
  }
  async function changeWords(words, excluded) {
    try {
      renderWords(await saveWords(words, excluded));
      const name = words.length > 1 ? `단어 ${words.length}개` : `‘${words[0]}’`;
      $('wordsMsg').textContent = excluded ? `제외했습니다: ${name}` : `다시 키워드로 씁니다: ${name}`;
      return true;
    } catch (e) { $('wordsMsg').textContent = `저장하지 못했습니다. (${e.message})`; return false; }
  }
  $('wordsBtn').onclick = async () => {
    $('wordsMsg').textContent = ''; $('wordsList').innerHTML = '';
    $('wordsDlg').showModal();
    try { renderWords(await API.get('/mdboard/api/stopwords')); }
    catch (e) { $('wordsMsg').textContent = `목록을 불러오지 못했습니다. (${e.message})`; }
  };
  $('wordsClose').onclick = () => $('wordsDlg').close();
  $('wordsDlg').addEventListener('click', e => {
    if (e.target === $('wordsDlg')) return $('wordsDlg').close(); // 바깥을 누르면 닫기
    const b = e.target.closest('[data-word]');
    if (b) changeWords([b.dataset.word], b.dataset.act === 'hide');
  });
  $('wordsForm').addEventListener('submit', async e => {
    e.preventDefault();
    const words = [...new Set($('wordsInput').value.split(/[\s,]+/).filter(Boolean))];
    if (!words.length) return;
    if (words.some(w => w.length < 2)) { $('wordsMsg').textContent = '두 글자 이상만 등록할 수 있습니다.'; return; }
    if (await changeWords(words, true)) $('wordsInput').value = '';
    $('wordsInput').focus();
  });
  /** 맵에서 고른 키워드를 바로 제외 (되돌리기 제공) */
  async function excludeKey(word, label, excluded) {
    try {
      await saveWords([word], excluded);
      if (excluded) $('mapSide').insertAdjacentHTML('afterbegin',
        `<p class="ex-info">‘${esc(label)}’을(를) 제외했습니다. <button class="kn-chip" data-undo="${esc(word)}">되돌리기</button></p>`);
      $('mapSide').scrollTop = 0;
    } catch (e) { $('mapSide').insertAdjacentHTML('afterbegin', `<p class="ex-info">저장하지 못했습니다. (${esc(e.message)})</p>`); }
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-exclude],[data-undo]');
    if (!b) return;
    b.disabled = true;
    b.dataset.undo ? excludeKey(b.dataset.undo, '', false) : excludeKey(b.dataset.exclude, b.dataset.label, true);
  });

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-path],[data-q],[data-key],[data-folder]');
    if (!el || el.closest('svg')) return;
    if (el.dataset.folder !== undefined) return setFolder(el.dataset.folder);
    if (el.dataset.path) {
      const q = tab === 'search' ? $('exInput').value.trim() : (el.dataset.mark || '');
      send({ type: 'open-view', path: el.dataset.path, heading: el.dataset.h || '', nth: el.dataset.n, q });
    } else if (el.dataset.key) select(el.dataset.key);
    else { $('exInput').value = el.dataset.q; tab === 'search' ? runSearch() : setTab('search'); }
  });

  /* ══ 키워드 맵 ══ */
  let mode = Store.get('map-mode', 'kw'), nodes = [], edges = [], byId = new Map(), selected = null;
  const view = { x: 0, y: 0, k: 1 };
  const NS = 'http://www.w3.org/2000/svg';

  let mapOf = null;
  async function showMap() {
    const of = folder;
    try { await getGraph(); if (of !== folder && graph.of !== folder) return; if (mapOf !== graph.of) { mapOf = graph.of; selected = null; } } catch (e) { $('mapSide').innerHTML = `<p class="ex-info">키워드를 불러오지 못했습니다. (${esc(e.message)})</p>`; return; }
    build();
    if ($('exInput').value.trim()) findNode();
  }
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { mode = b.dataset.mode; Store.set('map-mode', mode); build(); });

  function build() {
    const g = graph, kept = selected;
    const box = $('mapSvg').getBoundingClientRect();
    const room = Math.max(16, Math.min(60, Math.round(box.width * box.height / 4500))); // 화면이 작으면 중요한 것만
    document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-selected', b.dataset.mode === mode));
    const max = Math.max(...g.keywords.map(k => k.score), 0.01);
    nodes = g.keywords.map(k => ({ id: 'k:' + k.key, type: 'kw', label: k.label, docs: k.docs, r: 5 + 11 * Math.sqrt(k.score / max) }));
    edges = [];
    if (mode === 'kw') {
      nodes = nodes.slice(0, room);
      const has = new Set(nodes.map(n => n.id)), linked = new Set();
      edges = g.links.map(l => ({ a: 'k:' + l.a, b: 'k:' + l.b, w: l.w, n: l.n })).filter(e => has.has(e.a) && has.has(e.b));
      edges.forEach(e => { linked.add(e.a); linked.add(e.b); });
      if (linked.size) nodes = nodes.filter(n => linked.has(n.id)); // 이어진 곳이 없는 점은 맵에서 뺀다
    } else {
      const top = nodes.filter(n => n.docs.length > 1).slice(0, Math.min(32, room));
      nodes = (top.length ? top : nodes.slice(0, 32));
      g.docs.forEach((d, i) => nodes.push({ id: 'd:' + i, type: 'doc', label: d.title, path: d.path, i, r: 9 }));
      g.tags.slice(0, 20).forEach(t => nodes.push({ id: 't:' + t.key, type: 'tag', label: '#' + t.label, docs: t.docs, r: 7 }));
      nodes.filter(n => n.docs).forEach(n => n.docs.forEach(i => edges.push({ a: n.id, b: 'd:' + i, w: .4 })));
      g.docLinks.forEach(([a, b]) => edges.push({ a: 'd:' + a, b: 'd:' + b, w: 1, link: true }));
    }
    byId = new Map(nodes.map(n => [n.id, n]));
    edges = edges.filter(e => byId.has(e.a) && byId.has(e.b));
    nodes.forEach(n => n.near = new Set([n.id]));
    edges.forEach(e => { byId.get(e.a).near.add(e.b); byId.get(e.b).near.add(e.a); });
    layout(); draw(); fit();
    selected = null;
    kept && byId.has(kept) ? select(kept) : overview();
  }

  /** 서로 밀고(노드) 당기는(연결) 힘으로 배치. 같은 데이터면 항상 같은 모양이 나온다 */
  function layout() {
    const n = nodes.length;
    const box = $('mapSvg').getBoundingClientRect(), ratio = Math.min(2, Math.max(.6, box.width / Math.max(box.height, 1)));
    nodes.forEach((p, i) => { const a = i * 2.399963, r = 26 * Math.sqrt(i + 1); p.x = Math.cos(a) * r * ratio; p.y = Math.sin(a) * r; });
    nodes.forEach(p => { p.w = Math.min(p.label.length, 16) * (/[가-힣]/.test(p.label) ? 11 : 7) / 2 + 4; });
    const E = edges.map(e => [byId.get(e.a), byId.get(e.b), e.w]);
    const steps = n > 200 ? 160 : 320;
    for (let s = 0; s < steps; s++) {
      const heat = 1 - s / steps;
      nodes.forEach(p => { p.fx = -p.x * .012 / ratio; p.fy = -p.y * .012 * ratio; });
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const a = nodes[i], b = nodes[j];
        const dx = a.x - b.x || .1, dy = a.y - b.y || .1, d2 = dx * dx + dy * dy + 20;
        const f = 2600 / d2; a.fx += dx * f / 12; a.fy += dy * f / 12; b.fx -= dx * f / 12; b.fy -= dy * f / 12;
      }
      for (const [a, b, w] of E) {
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = (d - 80) * .03 * (.5 + w) / d;
        a.fx += dx * f; a.fy += dy * f; b.fx -= dx * f; b.fy -= dy * f;
      }
      nodes.forEach(p => { const m = Math.hypot(p.fx, p.fy), c = Math.min(m, 24 * heat + 1) / (m || 1); p.x += p.fx * c; p.y += p.fy * c; });
      if (s > steps * .5) separate(n);
    }
    // 화면 크기에 맞춰 펼친 뒤 이름표가 겹치지 않게 정리 → 100% 배율에서 글자가 그대로 읽힌다
    const spread = Math.max(1, Math.sqrt(n * 4200 / Math.max(box.width * box.height, 1)));
    const W = Math.max(box.width, 300) * spread / 2 - 50, H = Math.max(box.height - 70, 200) * spread / 2 - 30;
    for (const [ax, half] of [['x', W], ['y', H]]) {
      const v = nodes.map(p => p[ax]), lo = Math.min(...v), hi = Math.max(...v);
      nodes.forEach(p => { p[ax] = hi > lo ? ((p[ax] - lo) / (hi - lo) * 2 - 1) * half : 0; });
    }
    for (let k = 0; k < 150; k++) {
      separate(n);
      nodes.forEach(p => { p.x = Math.max(-W, Math.min(W, p.x)); p.y = Math.max(-H, Math.min(H, p.y)); });
    }
  }
  function separate(n) { // 점과 이름표가 겹치지 않게 밀어낸다
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = nodes[i], b = nodes[j], dx = b.x - a.x, dy = b.y - a.y;
      const ox = Math.max(a.w, a.r) + Math.max(b.w, b.r) + 4 - Math.abs(dx), oy = a.r + b.r + 20 - Math.abs(dy);
      if (ox <= 0 || oy <= 0) continue;
      if (ox < oy) { const m = ox / 2 * (dx < 0 ? -1 : 1) * .6; a.x -= m; b.x += m; }
      else { const m = oy / 2 * (dy < 0 ? -1 : 1) * .6; a.y -= m; b.y += m; }
    }
  }

  const make = (tag, attrs, parent) => { const el = document.createElementNS(NS, tag); for (const k in attrs) el.setAttribute(k, attrs[k]); parent?.append(el); return el; };
  function draw() {
    const root = $('mapView'); root.replaceChildren(); root.classList.remove('focus');
    edges.forEach(e => { e.el = make('line', { class: 'edge' + (e.link ? ' doclink' : ''), 'stroke-width': e.link ? 2 : 1 + 2.2 * Math.min(e.w, 1) }, root); });
    nodes.forEach(n => {
      n.el = make('g', { class: 'node ' + { doc: 'doc', tag: 'tagn', kw: 'kw' }[n.type], tabindex: 0, role: 'button', 'aria-label': n.label }, root);
      n.el.dataset.id = n.id;
      if (n.type === 'doc') make('rect', { x: -9, y: -11, width: 18, height: 22, rx: 3 }, n.el);
      else make('circle', { r: n.r }, n.el);
      make('circle', { r: Math.max(n.r, 16), style: 'fill:transparent;stroke:none' }, n.el); // 손가락으로 누르기 쉽게
      make('text', { 'text-anchor': 'middle', y: n.r + 14 }, n.el).textContent = n.label.length > 17 ? n.label.slice(0, 16) + '…' : n.label;
      make('title', {}, n.el).textContent = n.label;
      n.el.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(n.id); } });
    });
    place();
  }
  function place() {
    edges.forEach(e => { const a = byId.get(e.a), b = byId.get(e.b); e.el.setAttribute('x1', a.x); e.el.setAttribute('y1', a.y); e.el.setAttribute('x2', b.x); e.el.setAttribute('y2', b.y); });
    nodes.forEach(n => n.el.setAttribute('transform', `translate(${n.x} ${n.y})`));
  }
  const paint = () => $('mapView').setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
  function fit() {
    if (!nodes.length) return;
    const b = $('mapSvg').getBoundingClientRect();
    const x0 = Math.min(...nodes.map(n => n.x - n.w)), x1 = Math.max(...nodes.map(n => n.x + n.w));
    const y0 = Math.min(...nodes.map(n => n.y - n.r)), y1 = Math.max(...nodes.map(n => n.y + n.r + 18));
    const top = 60, pad = 18;
    view.k = Math.min(1.5, (b.width - pad * 2) / (x1 - x0), (b.height - top - pad) / (y1 - y0));
    view.x = b.width / 2 - (x0 + x1) / 2 * view.k;
    view.y = top + (b.height - top - pad) / 2 - (y0 + y1) / 2 * view.k;
    paint();
  }
  function zoom(f, cx, cy) {
    const b = $('mapSvg').getBoundingClientRect(); cx ??= b.width / 2; cy ??= b.height / 2;
    const k = Math.min(4, Math.max(.2, view.k * f)); f = k / view.k;
    view.x = cx - (cx - view.x) * f; view.y = cy - (cy - view.y) * f; view.k = k; paint();
  }
  $('zoomIn').onclick = () => zoom(1.3); $('zoomOut').onclick = () => zoom(1 / 1.3); $('zoomFit').onclick = fit;

  /* 끌기(배경=이동, 점=위치 조정) · 휠/두 손가락 확대 · 누르기 */
  const svg = $('mapSvg'), ptr = new Map(); let drag = null;
  svg.addEventListener('wheel', e => { e.preventDefault(); const b = svg.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .0015), e.clientX - b.left, e.clientY - b.top); }, { passive: false });
  svg.addEventListener('pointerdown', e => {
    svg.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]);
    drag = ptr.size === 1 ? { id: e.target.closest('.node')?.dataset.id, moved: 0 } : { moved: 99 };
    svg.classList.add('moving');
  });
  svg.addEventListener('pointermove', e => {
    const p = ptr.get(e.pointerId); if (!p || !drag) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1];
    if (ptr.size === 2) {
      const o = [...ptr].find(([id]) => id !== e.pointerId)[1], b = svg.getBoundingClientRect();
      const before = Math.hypot(p[0] - o[0], p[1] - o[1]), after = Math.hypot(e.clientX - o[0], e.clientY - o[1]);
      zoom(after / (before || 1), (e.clientX + o[0]) / 2 - b.left, (e.clientY + o[1]) / 2 - b.top);
    } else {
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved > 5) {
        const n = byId.get(drag.id);
        if (n) { n.x += dx / view.k; n.y += dy / view.k; place(); } else { view.x += dx; view.y += dy; paint(); }
      }
    }
    ptr.set(e.pointerId, [e.clientX, e.clientY]);
  });
  const up = (e) => {
    if (!ptr.delete(e.pointerId)) return;
    if (!ptr.size) {
      svg.classList.remove('moving');
      if (e.type === 'pointerup' && drag && drag.moved <= 5) drag.id ? select(drag.id) : (selected && overview());
      drag = null;
    }
  };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);

  function focusOn(ids) {
    $('mapView').classList.toggle('focus', !!ids);
    nodes.forEach(n => { n.el.classList.toggle('near', !!ids?.has(n.id)); n.el.classList.toggle('sel', n.id === selected); });
    edges.forEach(e => e.el.classList.toggle('near', !!ids && (selected ? e.a === selected || e.b === selected : ids.has(e.a) && ids.has(e.b))));
  }
  const nodeChips = (list) => `<div class="kn-chips">${list.map(n => `<button class="kn-chip" data-key="${esc(n.id)}">${esc(n.label)}</button>`).join('')}</div>`;
  const docButtons = (list) => list.map(i => graph.docs[i]).map(d => `<button class="lp-doc" data-path="${esc(d.path)}"><strong>${esc(d.title)}</strong></button>`).join('');

  function overview() {
    selected = null; focusOn(null);
    if (!nodes.length) { $('mapSide').innerHTML = '<h2>키워드 맵</h2><p class="ex-info">아직 문서가 적어 이을 키워드가 없습니다.</p>'; return; }
    const hubs = nodes.filter(n => n.type === 'kw').sort((a, b) => b.near.size - a.near.size || b.r - a.r).slice(0, 12);
    $('mapSide').innerHTML = `<h2>키워드 맵</h2><p class="ex-info">문서 ${graph.docs.length}개에서 뽑은 키워드입니다. ${mode === 'kw'
      ? '점이 클수록 비중이 크고, 같은 단락에 자주 함께 나오면 선으로 이어집니다.' : '선은 그 키워드가 나오는 문서를, 진한 선은 문서끼리 건 링크를 뜻합니다.'}</p>
      <p class="ex-h">연결이 많은 키워드</p>${nodeChips(hubs)}`;
  }

  let selSeq = 0;
  async function select(id) {
    const n = byId.get(id); if (!n) return;
    selected = id; focusOn(n.near);
    const my = ++selSeq, side = $('mapSide');
    const near = [...n.near].filter(x => x !== id).map(x => byId.get(x)).sort((a, b) => b.r - a.r);
    if (n.type === 'doc') {
      side.innerHTML = `<h2>${esc(n.label)}</h2><button class="kn-chip" data-path="${esc(n.path)}">문서 열기</button><p class="ex-h">연결된 키워드</p>${nodeChips(near.filter(x => x.type !== 'doc'))}`;
      side.scrollTop = 0; return;
    }
    const q = n.type === 'tag' ? n.label : quote(n.label);
    side.innerHTML = `<h2>${esc(n.label)}</h2><p class="ex-info">문서 ${n.docs.length}개</p>${graph.canManage && n.type === 'kw' ? `<button class="kn-chip" data-exclude="${esc(n.id.slice(2))}" data-label="${esc(n.label)}">이 단어 제외</button>` : ''}<div id="sideKeys"></div><div id="sideHits">${docButtons(n.docs)}</div>`;
    side.scrollTop = 0;
    const kws = near.filter(x => x.type === 'kw');
    if (kws.length) $('sideKeys').innerHTML = `<p class="ex-h">함께 나오는 키워드</p>${nodeChips(kws)}`;
    try {
      const r = await API.get('/mdboard/api/search?q=' + encodeURIComponent(q) + inFolder());
      if (my !== selSeq || selected !== id) return;
      $('sideHits').innerHTML = '<p class="ex-h">문서별 핵심</p>' + r.results.map(d =>
        `<div style="margin-bottom:16px"><button class="lp-doc" data-path="${esc(d.path)}"><strong>${esc(d.title)}</strong></button>${d.sections.slice(0, 1).map(s => sectionHtml(d, { ...s, points: s.points.slice(0, 2) }, r.terms, false)).join('')}</div>`).join('');
      $('sideHits').querySelectorAll('[data-path]').forEach(b => { b.dataset.mark = q; });
    } catch { /* 핵심 문장을 못 불러와도 문서 목록은 이미 보인다 */ }
  }
  function findNode() {
    const q = $('exInput').value.trim().toLowerCase().replace(/"/g, '');
    if (!q) return overview();
    const hit = nodes.filter(n => n.label.toLowerCase().includes(q));
    if (hit.length === 1) return select(hit[0].id);
    const exact = hit.find(n => n.label.toLowerCase() === q);
    if (exact) return select(exact.id);
    selected = null; focusOn(new Set(hit.map(n => n.id)));
    $('mapSide').innerHTML = hit.length ? `<h2>‘${esc(q)}’</h2><p class="ex-info">맵에서 ${hit.length}개를 찾았습니다.</p>${nodeChips(hit)}`
      : `<h2>‘${esc(q)}’</h2><p class="ex-info">맵의 주요 키워드에는 없습니다.</p><button class="kn-chip" data-q="${esc(quote(q))}">본문에서 핵심 검색</button>`;
  }
  let rs; window.addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => tab === 'map' && fit(), 150); });

  /* ── 시작 ── */
  $('exInput').value = params.get('q') || '';
  setTab(params.get('tab') === 'map' ? 'map' : 'search');
  if (tab === 'search' && matchMedia('(pointer:fine)').matches) { $('exInput').focus(); $('exInput').select(); }
})();
