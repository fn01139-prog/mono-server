/**
 * projects/mdboard/knowledge.js
 * 핵심 검색 · 키워드 맵 · 문서 연결(백링크/관련 문서) 분석기 — 옵시디언 방식 참고
 *
 * - DB 테이블/외부 패키지 없이 md 파일만 읽어 메모리에 색인한다.
 * - 파일의 수정시각·크기가 바뀐 것만 다시 읽으므로 저장/퍼블리시/이동/삭제와
 *   별도 연동이 필요 없다(요청 시점에 refresh()).
 * - 권한: 모든 공개 함수는 readable(Set 또는 admin이면 null)을 받아, 읽을 수 없는
 *   문서는 검색 결과뿐 아니라 키워드 통계에서도 제외한다.
 */
'use strict';

const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const { CONTENTS_DIR } = require('./paths');

/* ══ 1. 텍스트 처리 ═══════════════════════════════════════════════════════ */

let version = 0; // 문서나 제외 단어가 바뀔 때마다 올라가 통계 캐시를 새로 만든다
const nfc  = (s) => String(s).normalize('NFC');
const norm = (s) => nfc(s).toLowerCase().trim();

// 어느 문서에나 나와서 연결 고리로 쓸모없는 단어의 기본값. 화면의 '단어 관리'에서 더하거나 뺄 수 있다.
const DEFAULT_STOPWORDS = new Set((
  '그리고 그러나 하지만 또는 또한 이는 이를 이때 경우 때문 통해 위해 대한 대해 관련 따라 따른 가능 불가 필요 사용 이용 적용 ' +
  '항목 내용 설명 비고 예시 예제 참고 주의 정리 개요 목차 요약 결론 방법 방식 종류 구분 목적 특징 기본 주요 전체 일부 모든 각각 해당 ' +
  '이상 이하 이후 이전 다음 현재 기준 최신 최종 최대 최소 추가 변경 수정 삭제 확인 실행 설정 처리 생성 지원 제공 포함 제외 완료 진행 작성 ' +
  '하나 여러 다른 같은 직접 자동 수동 별도 단위 형식 형태 결과 상태 정보 문서 파일 번호 이름 명칭 여부 있음 없음 아래 위의 가지 정도 ' +
  '무엇 어떤 이런 그런 매우 더욱 가장 바로 다시 먼저 모두 함께 만약 그대로 대비 권장 선택 입력 출력 상세 분류 역할 수행 발생 업데이트 장점 단점 복잡 원인 해결 단계 가이드 ' +
  'the and for with from this that are was not you your can will all any into use used using etc via per vs or of in on to is it as at by an be no yes ' +
  'if else true false null http https www com html md txt note todo ex eg ie step user name id main source function program field class'
).split(/\s+/));

const JOSA = ['으로써', '으로서', '에서는', '에서의', '으로는', '이라는', '에게서', '까지의', '에서', '에게', '으로', '까지', '부터', '보다', '처럼', '마다', '라는', '이란', '이나', '이며', '에는', '와의', '과의',
  '은', '는', '이', '가', '을', '를', '의', '에', '로', '와', '과', '도', '만', '란', '나'];
const VERB = /(하였습니다|되었습니다|했습니다|됐습니다|합니다|됩니다|입니다|습니다|십시오|하세요|한다|된다|하는|되는|하여|되어|해서|해야|했다|됐다|하고|되고|하면|되면|하기|되기|하며|되며|하지|되지|하도록|되도록|시킨다|시키는|이다|있다|없다|있는|없는|하던|한|된|할|될|함|됨|해|돼|적인|적으로)$/;

/* ── 제외 단어: 기본값 + 관리자가 바꾼 내용(파일) ── *
 * 콘텐츠 폴더에 두어 재배포·백업 때 함께 유지된다. 점(.)으로 시작하는 파일이라
 * express.static 이 외부로 내보내지 않는다. */
const WORDS_FILE = path.join(CONTENTS_DIR, '.knowledge-words.json');
let custom = { added: [], removed: [] }, wordsSig = null, wordsError = null;
let STOPWORDS = DEFAULT_STOPWORDS;

function loadWords() {
  let sig = 'none', next = { added: [], removed: [] }, error = null;
  try {
    const st = fs.statSync(WORDS_FILE);
    sig = `${st.mtimeMs}:${st.size}`;
    if (sig === wordsSig) return;
    const j = JSON.parse(fs.readFileSync(WORDS_FILE, 'utf8'));
    next = { added: (j.added || []).map(norm), removed: (j.removed || []).map(norm) };
  } catch (e) {
    if (e.code !== 'ENOENT') { error = e; console.error(`[mdboard] 제외 단어 파일을 읽지 못함: ${e.message}`); }
  }
  if (sig === wordsSig) return;
  wordsSig = sig; wordsError = error; custom = next;
  STOPWORDS = new Set([...DEFAULT_STOPWORDS].filter(w => !next.removed.includes(w)).concat(next.added));
  version++;
}

function getWords() {
  loadWords();
  const ko = (a, b) => a.localeCompare(b, 'ko');
  return { added: [...custom.added].sort(ko), removed: [...custom.removed].sort(ko),
           defaults: [...DEFAULT_STOPWORDS].filter(w => !custom.removed.includes(w)).sort(ko) };
}

/** words를 제외(excluded=true)하거나 다시 쓰게(false) 한다 */
function setWords(words, excluded) {
  loadWords();
  if (wordsError) throw new Error('제외 단어 파일이 손상되어 저장하지 않았습니다: ' + WORDS_FILE);
  const added = new Set(custom.added), removed = new Set(custom.removed);
  for (const w of new Set(words.map(norm))) {
    if (w.length < 2 || w.length > 60 || /[\s,]/.test(w)) continue;
    if (excluded) { removed.delete(w); if (!DEFAULT_STOPWORDS.has(w)) added.add(w); }
    else          { added.delete(w);   if (DEFAULT_STOPWORDS.has(w)) removed.add(w); }
  }
  const tmp = `${WORDS_FILE}.tmp`; // 쓰다 멈춰도 기존 파일이 깨지지 않게
  fs.writeFileSync(tmp, JSON.stringify({ added: [...added], removed: [...removed] }, null, 2), 'utf8');
  fs.renameSync(tmp, WORDS_FILE);
  return getWords();
}

/** 마크다운 기호 제거 → 사람이 읽는 문장 */
function plain(s) {
  return s
    .replace(/<!--.*?-->/g, '')
    .replace(/&#x20;|&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/!?\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/(\*\*|__|~~|==|`)/g, '')
    .replace(/(^|[\s(])\*(\S[^*]*)\*/g, '$1$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1')
    .replace(/\s+/g, ' ').trim();
}

/** 단어 후보 추출 (형태소 분석기 없이: 영문/코드 식별자 + 한글 어절) */
function tokenize(text) {
  const cleaned = text.replace(/https?:\/\/\S+/g, ' ');
  const out = [];
  for (const m of cleaned.matchAll(/[A-Za-z](?:[A-Za-z0-9_.+-]*[A-Za-z0-9+#])?|[가-힣]{2,}/g)) {
    const t = m[0];
    if (/^[A-Za-z]/.test(t) && t.length < 2) continue;
    out.push(t);
  }
  return out;
}

/**
 * 조사/어미 제거. 형태소 사전이 없으므로 "잘라낸 말이 실제로 다른 곳에 단독으로
 * 쓰였을 때"만 자른다 — '급여의'→'급여'는 자르고 '인사평가'→'인사평'은 막는다.
 */
function stem(token, vocab) {
  if (!/^[가-힣]/.test(token)) return token;
  const v = token.match(VERB);
  if (v) {
    const s = token.slice(0, -v[0].length);
    if (s.length >= 2 && (v[0].length >= 2 || vocab.has(s))) return stem(s, vocab);
    if (v[0].length >= 2) return null; // '있는', '합니다' 같은 서술어 자체
  }
  for (const j of JOSA) {
    if (token.endsWith(j)) {
      const s = token.slice(0, -j.length);
      if (s.length >= 2 && vocab.has(s)) return s;
    }
  }
  return token;
}

/* ══ 2. 문서 파싱 ═════════════════════════════════════════════════════════ */

function parseFrontmatter(src) {
  const m = src.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  // '---'로 시작하는 구분선과 구별: key: value 줄이 있어야 프론트매터로 본다
  if (!m || !/^[\w-]+\s*:/m.test(m[1])) return { body: src, tags: [], aliases: [] };
  const read = (key) => {
    const line = m[1].match(new RegExp(`^${key}\\s*:[ \\t]*(.*)((?:\\n[ \\t]*-[ \\t]+.*)*)`, 'mi'));
    if (!line) return [];
    const inline = line[1].replace(/^\[|\]$/g, '').split(',');
    const list   = line[2].split('\n').map(l => l.replace(/^\s*-\s+/, ''));
    return [...inline, ...list].map(s => s.trim().replace(/^["'#]+|["']+$/g, '')).filter(Boolean);
  };
  return { body: src.slice(m[0].length), tags: read('tags?'), aliases: read('alias(?:es)?') };
}

const FENCE = /^\s*(`{3,}|~{3,})/;

function parseDoc(relPath, raw) {
  const { body, tags, aliases } = parseFrontmatter(nfc(raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const fileName = relPath.split('/').pop().replace(/\.md$/i, '');
  const tagSet   = new Map(tags.map(t => [norm(t), t]));
  const links    = []; // { target, text } — 위키링크/상대 md 링크
  const sections = [];
  const counts   = new Map(); // 같은 제목이 여러 번 나올 때 몇 번째인지
  let title = null, section = null, para = [], fence = null, code = [], tableHead = false;

  const open = (heading, level) => {
    const trail = [];
    for (let i = sections.length - 1, lv = level; i >= 0 && lv > 1; i--) {
      if (sections[i].level && sections[i].level < lv) { trail.unshift(sections[i].heading); lv = sections[i].level; }
    }
    const nth = counts.get(heading) || 0;
    counts.set(heading, nth + 1);
    section = { heading, level, nth, trail, blocks: [], toc: /^\W*(목차|차례|table of contents|contents)\W*$/i.test(heading) };
    sections.push(section);
  };
  const add = (type, src) => {
    if (type !== 'code') {
      const noCode = src.replace(/`[^`]*`/g, ' ');
      for (const m of noCode.matchAll(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g))
        links.push({ target: m[1].trim(), text: plain(src) });
      for (const m of noCode.matchAll(/\[[^\]]*\]\((?!https?:)([^)#]+\.md)(?:#[^)]*)?\)/gi)) {
        let t = m[1]; try { t = decodeURIComponent(t); } catch { /* 깨진 인코딩은 원문 그대로 */ }
        links.push({ target: t.trim(), text: plain(src) });
      }
      for (const m of noCode.matchAll(/(?:^|\s)#([가-힣A-Za-z_][가-힣\w/-]*)/g))
        if (!/^[0-9a-f]{3,8}$/i.test(m[1])) tagSet.set(norm(m[1]), m[1]);
    }
    const text = type === 'code' ? src.replace(/&#x20;/g, ' ').replace(/\n\s*\n+/g, '\n').trim() : plain(src);
    if (!text || section.toc) return;
    const strong = type === 'code' ? '' :
      [...src.matchAll(/\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`/g)].map(m => m[1] || m[2] || m[3]).join(' ');
    section.blocks.push({ type, text, lower: text.toLowerCase(), strong, bold: /\*\*[^*]+\*\*|==[^=]+==/.test(src) });
  };
  const flush = () => { if (para.length) { add('p', para.join(' ')); para = []; } };

  open('', 0);
  for (const line of body.split('\n')) {
    const f = line.match(FENCE);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.trim().replace(/^[`~]+/, '')) { add('code', code.join('\n')); fence = null; code = []; }
      else code.push(line);
      continue;
    }
    if (f) { flush(); fence = f[1]; continue; }
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) {
      flush(); tableHead = false;
      const text = plain(h[2]);
      if (!title && h[1].length === 1) title = text;
      open(text, h[1].length);
      continue;
    }
    const t = line.trim();
    if (!t || /^([-*_])(\s*\1){2,}$/.test(t)) { flush(); tableHead = false; continue; }
    if (t.startsWith('|')) {
      flush();
      if (/^\|[\s:|-]+\|?$/.test(t)) continue;
      if (!tableHead) { tableHead = true; continue; } // 첫 줄은 열 제목이라 내용으로 보지 않음
      add('tr', t.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim()).filter(Boolean).join(' · '));
      continue;
    }
    if (/^>/.test(t)) { flush(); add('quote', t.replace(/^(>\s*)+/, '').replace(/^\[![^\]]+\][+-]?\s*/, '')); continue; }
    if (/^([-*+]|\d+[.)])\s+/.test(t)) { flush(); para.push(t.replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')); continue; }
    para.push(t);
  }
  if (fence) add('code', code.join('\n'));
  flush();

  return { path: relPath, folder: relPath.includes('/') ? relPath.split('/')[0] : null, fileName,
           title: title || fileName, aliases, tags: tagSet, links, sections };
}

/* ══ 3. 색인 (변경된 파일만 다시 읽음) ════════════════════════════════════ */

const docs = new Map(); // relPath → parsed doc

function listMd() {
  const out = [];
  for (const e of fs.readdirSync(CONTENTS_DIR, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith('.md')) out.push(e.name);
    else if (e.isDirectory() && e.name !== 'img')
      for (const f of fs.readdirSync(path.join(CONTENTS_DIR, e.name))) if (f.endsWith('.md')) out.push(`${e.name}/${f}`);
  }
  return out;
}

function refresh() {
  loadWords();
  const seen = new Set();
  for (const rel of listMd()) {
    try {
      const abs  = path.join(CONTENTS_DIR, rel);
      const stat = fs.statSync(abs);
      const sig  = `${stat.mtimeMs}:${stat.size}`;
      seen.add(rel);
      if (docs.get(rel)?.sig === sig) continue;
      const raw = fs.readFileSync(abs, 'utf8');
      docs.set(rel, Object.assign(parseDoc(rel, raw), {
        sig, modified: stat.mtime, hash: crypto.createHash('md5').update(raw.replace(/\s+/g, ' ')).digest('hex'),
      }));
      version++;
    } catch (e) {
      if (e.code !== 'ENOENT') console.error(`[mdboard] 색인 실패: ${rel} — ${e.message}`);
      seen.delete(rel);
    }
  }
  for (const rel of [...docs.keys()]) if (!seen.has(rel)) { docs.delete(rel); version++; }
}

/* ══ 4. 키워드 통계 (사용자가 읽을 수 있는 문서만 대상) ═══════════════════ */

const corpusCache = new Map();
const WEIGHT = { title: 6, tag: 8, heading: 3, strong: 2, body: 1 };

const ROOT = '__root__'; // 폴더에 넣지 않은 문서('기본') — index.html 사이드바와 같은 키
const folderKey = (d) => d.folder || ROOT;

/** folder: null이면 전체. 지정하면 키워드 통계까지 그 폴더 문서만으로 계산한다 */
function getCorpus(readable, folder = null) {
  refresh();
  const list = [...docs.values()].filter(d => (readable === null || readable.has(d.path)) && (!folder || folderKey(d) === folder));
  const key  = `${version}|${folder || ''}|${readable === null ? '*' : list.map(d => d.path).join('\n')}`;
  if (corpusCache.has(key)) return corpusCache.get(key);

  const vocab = new Set();
  for (const d of list) for (const s of d.sections) {
    for (const t of tokenize(s.heading)) vocab.add(t);
    for (const b of s.blocks) if (b.type !== 'code') for (const t of tokenize(b.text)) vocab.add(t);
  }
  const labels = new Map(); // key → Map(표기 → 횟수)
  const keysOf = (text) => {
    const out = [];
    for (const t of tokenize(text)) {
      const s = stem(t, vocab);
      if (!s || s.length < 2) continue;
      const k = s.toLowerCase();
      if (STOPWORDS.has(k) || STOPWORDS.has(t.toLowerCase())) continue;
      if (!labels.has(k)) labels.set(k, new Map());
      labels.get(k).set(s, (labels.get(k).get(s) || 0) + 1);
      out.push(k);
    }
    return out;
  };

  const entries = list.map(d => {
    const tf = new Map(), secKeys = [];
    const bump = (map, k, w) => map.set(k, (map.get(k) || 0) + w);
    for (const k of keysOf(`${d.title} ${d.aliases.join(' ')}`)) bump(tf, k, WEIGHT.title);
    for (const s of d.sections) {
      const sm = new Map();
      if (!s.toc && s.level !== 1) for (const k of keysOf(s.heading)) { bump(tf, k, WEIGHT.heading); bump(sm, k, WEIGHT.heading); }
      for (const b of s.blocks) {
        if (b.type === 'code') continue;
        b.keys = keysOf(b.text);
        for (const k of b.keys) { bump(tf, k, WEIGHT.body); bump(sm, k, WEIGHT.body); }
        for (const k of keysOf(b.strong)) { bump(tf, k, WEIGHT.strong); bump(sm, k, WEIGHT.strong); }
      }
      secKeys.push(sm);
    }
    return { d, tf, secKeys };
  });

  // 내용이 똑같은 사본은 한 문서로 세야 '여러 문서에 나온 키워드'가 부풀지 않는다
  const uniq = new Map();
  for (const e of entries) if (!uniq.has(e.d.hash)) uniq.set(e.d.hash, e);
  const df = new Map();
  for (const e of uniq.values()) for (const k of e.tf.keys()) df.set(k, (df.get(k) || 0) + 1);
  const N = Math.max(uniq.size, 1);
  const idf = (k) => Math.log(1 + N / (df.get(k) || 1));

  for (const e of entries) {
    e.vec = new Map(); let sq = 0;
    for (const [k, c] of e.tf) { const w = (1 + Math.log(c)) * idf(k); e.vec.set(k, w); sq += w * w; }
    const len = Math.sqrt(sq) || 1;
    for (const [k, w] of e.vec) e.vec.set(k, w / len);
    e.top = [...e.tf].filter(([, c]) => c >= 2).map(([k]) => [k, e.vec.get(k)]).sort((a, b) => b[1] - a[1]);
  }

  const label = (k) => [...(labels.get(k) || new Map([[k, 1]]))].sort((a, b) => b[1] - a[1])[0][0];
  const corpus = { entries, byPath: new Map(entries.map(e => [e.d.path, e])), uniq: [...uniq.values()], df, idf, label };
  corpus.resolve = makeResolver(entries);
  if (corpusCache.size >= 16) corpusCache.delete(corpusCache.keys().next().value);
  corpusCache.set(key, corpus);
  return corpus;
}

/** [[문서명]] → 실제 경로. 경로 > 파일명 > 제목 > 별칭 순으로 찾는다 */
function makeResolver(entries) {
  const maps = [new Map(), new Map(), new Map(), new Map()];
  const put = (m, k, v) => { if (!m.has(k)) m.set(k, v); };
  for (const { d } of entries) {
    put(maps[0], norm(d.path.replace(/\.md$/i, '')), d.path);
    put(maps[1], norm(d.fileName), d.path);
    put(maps[2], norm(d.title), d.path);
    d.aliases.forEach(a => put(maps[3], norm(a), d.path));
  }
  return (target) => {
    const t = norm(target).replace(/^(\.\.?\/)+/, '').replace(/\.md$/i, '');
    for (const m of maps) if (m.has(t)) return m.get(t);
    return maps[1].get(t.split('/').pop()) || null;
  };
}

/* ══ 5. 핵심 검색 ═════════════════════════════════════════════════════════ */

const OPS = { tag: 'tag', '태그': 'tag', file: 'file', '파일': 'file', path: 'path', '폴더': 'path', '경로': 'path' };

/** 옵시디언식 검색어: 단어 "구문" -제외 tag:태그 #태그 file:파일명 path:폴더 */
function parseQuery(q) {
  const out = { terms: [], not: [], tag: [], file: [], path: [] };
  for (const m of nfc(q).slice(0, 200).matchAll(/(-)?(?:([A-Za-z가-힣]+):)?(?:"([^"]+)"|(\S+))/g)) {
    let [, neg, op, quoted, word] = m;
    let value = (quoted ?? word).toLowerCase().trim();
    let kind  = op ? OPS[op.toLowerCase()] : null;
    if (op && !kind) value = `${op.toLowerCase()}:${value}`; // 'http:...' 같은 일반 단어
    if (!kind && !quoted && /^#[^\s#]/.test(value)) { kind = 'tag'; value = value.slice(1); }
    if (kind === 'tag') value = value.replace(/^#/, '');
    if (!value) continue;
    if (neg && !kind) out.not.push(value);
    else if (kind) out[kind].push(value);
    else if (!out.terms.includes(value)) out.terms.push(value);
  }
  return out;
}

/** 문장 자체의 중요도: 강조·인용·정의문은 올리고, 코드·긴 글은 내린다 */
function importance(b) {
  let s = 0;
  if (b.bold) s += 1.5;
  if (b.type === 'quote') s += 1;
  if (b.type === 'code') s -= 3;
  if (/(이란|란|은|는)\s.+(이다|입니다|한다|합니다|된다|됩니다)\.?$/.test(b.text) || /^[^:]{2,30}:\s+\S/.test(b.text)) s += 1;
  if (b.text.length < 8) s -= 2;
  if (/:$/.test(b.text)) s -= 1.5; // 목록을 여는 말('~는 다음과 같다:')은 내용이 없다
  if (b.text.length > 300) s -= 1;
  return s;
}

function excerpt(b, terms, max = 240) {
  let text = b.text;
  if (b.type === 'code') {
    const lines = text.split('\n');
    const i = Math.max(0, lines.findIndex(l => terms.some(t => l.toLowerCase().includes(t))));
    text = lines.slice(Math.max(0, i - 1), i + 3).join('\n');
  }
  if (text.length <= max) return { type: b.type, text };
  const hits = terms.map(t => text.toLowerCase().indexOf(t)).filter(i => i >= 0);
  const from = hits.length ? Math.max(0, Math.min(...hits) - 60) : 0;
  return { type: b.type, text: (from ? '…' : '') + text.slice(from, from + max).trim() + (from + max < text.length ? '…' : '') };
}

const tagMatch = (d, t) => [...d.tags.keys()].some(k => k === t || k.startsWith(`${t}/`));

function search(readable, q, folder = null, limit = 20) {
  const c = getCorpus(readable, folder);
  const query = parseQuery(q);
  const { terms } = query;
  const hasFilter = query.tag.length || query.file.length || query.path.length;
  if (!terms.length && !hasFilter) return { terms, total: 0, results: [], related: [] };

  const found = [], rel = new Map();
  for (const e of c.entries) {
    const { d } = e;
    if (!query.tag.every(t => tagMatch(d, t))) continue;
    if (!query.file.every(t => norm(d.fileName).includes(t) || norm(d.title).includes(t))) continue;
    if (!query.path.every(t => norm(d.folder || '').includes(t))) continue;
    const head = norm([d.title, d.fileName, ...d.aliases, ...d.tags.keys()].join('\n'));
    const inDoc = (t) => head.includes(t) || d.sections.some(s => s.heading.toLowerCase().includes(t) || s.blocks.some(b => b.lower.includes(t)));
    if (!terms.every(inDoc) || query.not.some(inDoc)) continue;

    const secs = [];
    d.sections.forEach((s, si) => {
      if (s.toc) return;
      const hl = s.heading.toLowerCase(), trail = s.trail.join(' ').toLowerCase();
      const inHead = terms.filter(t => hl.includes(t));
      const scored = s.blocks.map((b, i) => {
        const hit = terms.filter(t => b.lower.includes(t));
        if (!hit.length) return { b, i, hit, s: importance(b) - i * 0.1 };
        const lead = hit.some(t => b.lower.indexOf(t) <= 2) ? 1.5 : 0; // 그 단어로 시작 = 그 단어를 설명하는 문장
        return { b, i, hit, s: hit.length * 5 + lead + importance(b) };
      });
      const hits = scored.filter(x => x.hit.length);
      const covered = new Set([...inHead, ...hits.flatMap(x => x.hit)]);
      if (terms.length && !covered.size) return;
      const nearby = terms.filter(t => !covered.has(t) && (trail.includes(t) || head.includes(t))).length;
      const cover  = terms.length ? (covered.size + nearby * 0.5) / terms.length : 1;
      const best   = hits.length ? Math.max(...hits.map(x => x.s)) : 0;
      const score  = (inHead.length * 6 + best + Math.min(hits.length, 5)) * cover * cover;
      // 제목이 걸린 구역은 단어가 다시 나오지 않아도 그 구역의 핵심 문장을 보여준다
      const pool = hits.length >= 2 || (hits.length && !inHead.length) ? hits : scored.filter(x => x.b.type !== 'code' || x.hit.length);
      const full = pool.filter(x => !/:$/.test(x.b.text));
      const picks = [...(full.length ? full : pool)].sort((a, b) => b.s - a.s).slice(0, 3).sort((a, b) => a.i - b.i).map(x => excerpt(x.b, terms));
      secs.push({ si, score, hits: hits.length, heading: s.heading, level: s.level, nth: s.nth, trail: s.trail.filter(x => x !== d.title), points: picks });
    });
    secs.sort((a, b) => b.score - a.score);
    const headHits = terms.filter(t => head.includes(t)).length;
    const top = secs.filter(s => s.points.length).slice(0, terms.length ? 3 : 1);
    for (const s of secs.slice(0, 6)) for (const [k, w] of e.secKeys[s.si]) rel.set(k, (rel.get(k) || 0) + Math.log(1 + w) * c.idf(k));
    found.push({ e, score: headHits * 8 + (secs[0]?.score || 0) + Math.min(secs.length, 6) * 0.5, matches: secs.length,
      sections: top.map(({ si, score, ...s }) => s) });
  }

  found.sort((a, b) => b.score - a.score || new Date(b.e.d.modified) - new Date(a.e.d.modified));
  const byHash = new Map(), results = [];
  for (const f of found) {
    const { d } = f.e;
    if (byHash.has(d.hash)) { byHash.get(d.hash).copies.push(d.path); continue; }
    const r = { path: d.path, title: d.title, folder: d.folder, modified: d.modified, tags: [...d.tags.values()].slice(0, 6), matches: f.matches, sections: f.sections, copies: [] };
    byHash.set(d.hash, r); results.push(r);
  }
  const related = [...rel].filter(([k]) => !terms.some(t => t.includes(k) || k.includes(t)))
    .sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k]) => c.label(k));
  return { terms, total: results.length, results: results.slice(0, limit), related };
}

/* ══ 6. 키워드 맵 ═════════════════════════════════════════════════════════ */

/** 읽을 수 있는 문서가 있는 폴더와 문서 수 ('기본'이 맨 앞) */
function folders(readable) {
  refresh();
  const n = new Map();
  for (const d of docs.values()) if (readable === null || readable.has(d.path)) n.set(folderKey(d), (n.get(folderKey(d)) || 0) + 1);
  return [...n].map(([key, count]) => ({ key, name: key === ROOT ? '기본' : key, count }))
    .sort((a, b) => (b.key === ROOT) - (a.key === ROOT) || a.name.localeCompare(b.name, 'ko'));
}

function graph(readable, folder = null, limit = 60) {
  const c = getCorpus(readable, folder);
  // 문서마다 상위 키워드만 후보로 두고, 두 문서 이상을 잇는 키워드를 우선한다
  const cand = new Map();
  for (const e of c.uniq) for (const [k, w] of e.top.slice(0, 40)) cand.set(k, (cand.get(k) || 0) + w);
  const shared = [], single = [];
  for (const [k, w] of cand) (c.df.get(k) >= 2 ? shared : single).push([k, w]);
  const byScore = (a, b) => b[1] - a[1];
  shared.sort(byScore); single.sort(byScore);
  const picked = shared.slice(0, limit);
  if (picked.length < 15) picked.push(...single.slice(0, 15 - picked.length)); // 문서가 적을 때
  const keys = new Set(picked.map(([k]) => k));

  const docList = c.entries.map(e => ({ path: e.d.path, title: e.d.title, folder: e.d.folder, tags: [...e.d.tags.keys()] }));
  const idx = new Map(docList.map((d, i) => [d.path, i]));
  const keywords = picked.map(([k, w]) => ({
    key: k, label: c.label(k), score: +w.toFixed(3),
    docs: c.entries.filter(e => e.tf.has(k)).map(e => idx.get(e.d.path)),
  }));

  // 같은 구역(제목 단위) 안에 함께 나온 횟수로 키워드끼리 연결
  const occ = new Map(), co = new Map();
  for (const e of c.uniq) for (const sm of e.secKeys) {
    const ks = [...sm.keys()].filter(k => keys.has(k)).sort();
    ks.forEach((a, i) => {
      occ.set(a, (occ.get(a) || 0) + 1);
      for (let j = i + 1; j < ks.length; j++) { const p = `${a}\n${ks[j]}`; co.set(p, (co.get(p) || 0) + 1); }
    });
  }
  const pairs = [...co].map(([p, n]) => { const [a, b] = p.split('\n'); return { a, b, n, w: n / Math.sqrt(occ.get(a) * occ.get(b)) }; })
    .filter(x => x.n >= 2).sort((x, y) => y.w * Math.log(1 + y.n) - x.w * Math.log(1 + x.n));
  const deg = new Map(), links = [];
  for (const p of pairs) {
    if ((deg.get(p.a) || 0) >= 5 || (deg.get(p.b) || 0) >= 5) continue; // 엉킨 실타래 방지
    deg.set(p.a, (deg.get(p.a) || 0) + 1); deg.set(p.b, (deg.get(p.b) || 0) + 1);
    links.push({ a: p.a, b: p.b, n: p.n, w: +p.w.toFixed(3) });
  }

  const tags = new Map();
  c.entries.forEach((e, i) => e.d.tags.forEach((label, key) => {
    if (!tags.has(key)) tags.set(key, { key, label, docs: [] });
    tags.get(key).docs.push(i);
  }));
  const docLinks = [], seen = new Set();
  c.entries.forEach((e, i) => e.d.links.forEach(l => {
    const j = idx.get(c.resolve(l.target));
    if (j === undefined || j === i || seen.has(`${i}>${j}`)) return;
    seen.add(`${i}>${j}`); docLinks.push([i, j]);
  }));
  return { folders: folders(readable), docs: docList, keywords, links, tags: [...tags.values()].sort((a, b) => b.docs.length - a.docs.length), docLinks };
}

/* ══ 7. 문서 한 건의 핵심·연결 ════════════════════════════════════════════ */

function context(readable, relPath) {
  const c = getCorpus(readable);
  const e = c.byPath.get(relPath);
  if (!e) return null;
  const { d } = e;

  // 핵심 문장: 이 문서의 대표 키워드가 많이 담긴 문장을 구역별로 하나씩
  const points = [];
  d.sections.forEach((s, si) => {
    let best = null;
    s.blocks.forEach((b, i) => {
      if (b.type === 'code' || b.text.length < 15 || !b.keys?.length) return;
      const kw = [...new Set(b.keys)].reduce((n, k) => n + (e.vec.get(k) || 0), 0);
      const sc = kw * 10 / Math.sqrt(Math.max(b.text.length, 40) / 40) + importance(b) - (b.type === 'tr' ? 1.5 : 0) - i * 0.05;
      if (!best || sc > best.sc) best = { sc, b };
    });
    if (best) points.push({ si, sc: best.sc, heading: s.heading, nth: s.nth, ...excerpt(best.b, [], 160) });
  });
  const summary = points.sort((a, b) => b.sc - a.sc).slice(0, 5).sort((a, b) => a.si - b.si)
    .map(({ si, sc, ...p }) => p);

  const outgoing = [...new Map(d.links.map(l => [norm(l.target), { target: l.target, path: c.resolve(l.target) }])).values()]
    .map(l => ({ ...l, title: l.path ? c.byPath.get(l.path).d.title : null }));

  const backlinks = [], mentions = [];
  const names = [...new Set([d.fileName, d.title, ...d.aliases].map(norm))].filter(n => n.length >= 3);
  const related = [], copies = [];
  for (const o of c.entries) {
    if (o === e) continue;
    if (o.d.hash === d.hash) { copies.push({ path: o.d.path, title: o.d.title }); continue; }
    const base = { path: o.d.path, title: o.d.title };
    const link = o.d.links.find(l => c.resolve(l.target) === relPath);
    if (link) backlinks.push({ ...base, text: link.text.slice(0, 160) });
    else {
      for (const s of o.d.sections) {
        const b = s.blocks.find(x => x.type !== 'code' && names.some(n => x.lower.includes(n)));
        if (b) { mentions.push({ ...base, heading: s.heading, nth: s.nth, text: excerpt(b, names, 160).text }); break; }
      }
    }
    let sim = 0; const common = [];
    for (const [k, w] of e.vec) { const v = o.vec.get(k); if (v) { sim += w * v; common.push([k, w * v]); } }
    if (sim >= 0.07) related.push({ ...base, sim, common: common.sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => c.label(k)) });
  }
  related.sort((a, b) => b.sim - a.sim);
  return {
    path: d.path, title: d.title, tags: [...d.tags.values()],
    keywords: e.top.slice(0, 12).map(([k]) => ({ label: c.label(k), docs: c.df.get(k) })),
    summary, outgoing, backlinks, mentions, copies,
    related: related.filter((r, i, a) => i === a.findIndex(x => c.byPath.get(x.path).d.hash === c.byPath.get(r.path).d.hash)).slice(0, 5)
      .map(({ sim, ...r }) => ({ ...r, sim: Math.round(sim * 100) })),
  };
}

module.exports = { getWords, setWords, search, graph, context, parseQuery, parseDoc };
