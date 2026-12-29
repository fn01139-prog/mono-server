/**
 * link-panel.js  ─  뷰어의 핵심·연결 패널 + [[위키링크]]/#태그 처리
 * mdBoard (view.html 전용, view.js보다 먼저 로드)
 */
const LinkPanel = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const key = (s) => String(s).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const send = (msg) => window.parent !== window && window.parent.postMessage(msg, '*');
  const panel = () => document.getElementById('linkPanel');
  const wide = () => window.innerWidth >= 1100;
  let current = null;

  /* ── 문서가 그려진 뒤 호출 ── */
  async function onDocument(path, body) {
    current = path;
    const params = new URLSearchParams(location.search);
    const terms = (params.get('q') || '').match(/"[^"]+"|\S+/g) || [];
    linkTags(body);
    setOpen(wide() && Store.get('link-panel', true), false);
    if (params.get('h')) jump(body, params.get('h'), Number(params.get('n')) || 0);
    // 강조는 [[링크]] 변환이 끝난 뒤에 — 먼저 하면 링크 글자가 쪼개져 인식되지 않는다
    const mark = () => highlight(body, terms.filter(t => !/^-|^#|^[^\s":]+:/.test(t)).map(t => t.replace(/"/g, '')));

    panel().innerHTML = '<p class="lp-empty">연결을 찾는 중…</p>';
    try {
      const data = await API.get('/mdboard/api/context?path=' + encodeURIComponent(path));
      if (current !== path) return;
      linkWiki(body, data.outgoing);
      mark();
      render(data);
    } catch (e) {
      mark();
      panel().innerHTML = `<p class="lp-empty">연결 정보를 불러오지 못했습니다. (${esc(e.message)})</p>`;
    }
  }

  function render(d) {
    const doc = (o, sub) => `<button class="lp-doc" data-path="${esc(o.path)}" data-h="${esc(o.heading || '')}" data-n="${o.nth || 0}">
        <strong>${esc(o.title)}</strong>${sub ? `<span>${sub}</span>` : ''}</button>`;
    const sec = (title, html, count) => html ? `<section><h2>${title}${count ? ` <em>${count}</em>` : ''}</h2>${html}</section>` : '';
    const out = d.outgoing.map(o => o.path ? doc(o) : `<div class="lp-missing">${esc(o.target)} <span>아직 없는 문서</span></div>`).join('');

    panel().innerHTML =
      `<button class="lp-close" aria-label="패널 닫기">✕</button>` +
      sec('핵심 문장', d.summary.map(p => `<button class="lp-point" data-jump="${esc(p.heading)}" data-n="${p.nth}">
        ${p.heading ? `<small>${esc(p.heading)}</small>` : ''}${esc(p.text)}</button>`).join('')) +
      sec('키워드', `<div class="kn-chips">${[
        ...d.tags.map(t => `<button class="kn-chip tag" data-q="#${esc(t)}">#${esc(t)}</button>`),
        ...d.keywords.map(k => `<button class="kn-chip${k.docs > 1 ? ' shared' : ''}" data-q="${esc(k.label)}" title="${k.docs > 1 ? `문서 ${k.docs}개에 나옴` : '이 문서에만 나옴'}">${esc(k.label)}${k.docs > 1 ? `<i>${k.docs}</i>` : ''}</button>`)].join('')}</div>`) +
      sec('이 문서를 링크한 문서', d.backlinks.map(b => doc(b, esc(b.text))).join(''), d.backlinks.length) +
      sec('이 문서가 링크한 문서', out, d.outgoing.length) +
      sec('링크 없이 언급한 문서', d.mentions.map(m => doc(m, esc(m.text))).join(''), d.mentions.length) +
      sec('비슷한 문서', d.related.map(r => doc(r, `공통: ${esc(r.common.join(', '))}`)).join('')) +
      sec('내용이 같은 사본', d.copies.map(c => doc(c, esc(c.path))).join(''));
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-path],[data-q],[data-jump],.lp-close');
    if (!el) return;
    if (el.classList.contains('lp-close')) return setOpen(false);
    e.preventDefault();
    if (el.dataset.path) send({ type: 'open-view', path: el.dataset.path, heading: el.dataset.h, nth: el.dataset.n });
    else if (el.dataset.q) send({ type: 'open-explore', tab: 'search', q: /\s/.test(el.dataset.q) ? `"${el.dataset.q}"` : el.dataset.q });
    else { if (!wide()) setOpen(false); jump(document.getElementById('mdBody'), el.dataset.jump, Number(el.dataset.n)); }
  });

  function setOpen(open, save = true) {
    document.getElementById('viewRoot').parentElement.classList.toggle('panel-open', open);
    document.getElementById('linkPanelBtn').setAttribute('aria-expanded', open);
    if (save && wide()) Store.set('link-panel', open);
  }
  window.toggleLinkPanel = () => setOpen(!document.body.classList.contains('panel-open'));

  /* ── 본문 처리 ── */
  function jump(body, heading, nth) {
    const target = key(heading);
    const same = [...body.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(h => key(h.textContent) === target);
    const el = same[nth] || same[0];
    if (!heading || !el) { window.scrollTo({ top: 0 }); return; }
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 60 });
    el.classList.remove('kn-flash'); void el.offsetWidth; el.classList.add('kn-flash');
  }

  /** 텍스트 노드에서 정규식에 걸린 부분만 요소로 바꾼다 (코드·링크 안은 제외) */
  function replaceText(body, re, skip, make) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.parentElement.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const text = node.nodeValue; let last = 0; const frag = document.createDocumentFragment();
      for (const m of text.matchAll(re)) {
        frag.append(text.slice(last, m.index), make(m)); last = m.index + m[0].length;
      }
      if (last) { frag.append(text.slice(last)); node.replaceWith(frag); }
    }
  }
  const el = (tag, cls, text, data = {}) => {
    const n = document.createElement(tag); n.className = cls; n.textContent = text; Object.assign(n.dataset, data);
    if (tag === 'a') n.href = '#';
    return n;
  };

  function linkWiki(body, outgoing) {
    const paths = new Map(outgoing.map(o => [key(o.target), o.path]));
    replaceText(body, /!?\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g, 'code,pre,a', (m) => {
      const path = paths.get(key(m[1])), label = m[3] || m[1];
      return path ? el('a', 'wikilink', label, { path, h: m[2] || '' })
                  : Object.assign(el('span', 'wikilink missing', label), { title: '아직 없는 문서' });
    });
    body.querySelectorAll('a[href]:not(.wikilink)').forEach(a => { // [텍스트](다른문서.md)
      let href = a.getAttribute('href').split('#')[0];
      try { href = decodeURIComponent(href); } catch { /* 원문 그대로 비교 */ }
      const path = /\.md$/i.test(href) && !/^https?:/i.test(href) && paths.get(key(href));
      if (path) a.dataset.path = path;
    });
  }
  function linkTags(body) {
    replaceText(body, /(?<=^|\s)#([가-힣A-Za-z_][가-힣\w/-]*)/g, 'code,pre,a,h1,h2,h3,h4,h5,h6', (m) =>
      /^[0-9a-f]{3,8}$/i.test(m[1]) ? document.createTextNode(m[0]) : el('a', 'kn-tag', m[0], { q: m[0] }));
  }
  function highlight(body, terms) {
    if (!terms.length) return;
    const re = new RegExp(terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
    replaceText(body, re, '.kn-hit', (m) => el('mark', 'kn-hit', m[0]));
  }

  return { onDocument };
})();
