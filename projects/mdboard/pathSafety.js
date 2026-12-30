/**
 * projects/mdboard/pathSafety.js
 * 콘텐츠 경로 검증 + 폴더/파일 목록 — index.js, publisher.js, knowledge.js, 백업 잡이 공용으로 사용한다.
 * (동일 로직이 여러 곳에서 따로 구현되면 한쪽만 고쳤을 때 경로 탈출 검증이나
 * 폴더 단계 규칙이 어긋날 수 있어 단일 정의로 유지한다.)
 *
 * 폴더는 최대 2단계: '개발가이드' 또는 '개발가이드/mindmap'. 루트의 img/는 이미지 전용이라 폴더로 쓰지 않는다.
 */
'use strict';

const fs   = require('fs');
const path = require('path');
const { CONTENTS_DIR } = require('./paths');

const MAX_FOLDER_DEPTH = 2;

function inContents(...parts) {
  const base = CONTENTS_DIR.endsWith(path.sep) ? CONTENTS_DIR : CONTENTS_DIR + path.sep;
  const resolved = path.resolve(CONTENTS_DIR, ...parts);
  return resolved.startsWith(base) ? resolved : null;
}

// relPath: 'file.md' 또는 'folder/file.md' 또는 'folder/sub/file.md'
function safePath(relPath) {
  if (!relPath) return null;
  const parts = relPath.replace(/\\/g, '/').split('/').filter(p => p && p !== '..' && p !== '.');
  if (parts.length === 0 || parts.length > MAX_FOLDER_DEPTH + 1) return null;
  if (parts.length > 1 && parts[0] === 'img') return null;
  return inContents(...parts);
}

// HTML 파일명 검증 (루트 레벨만 허용)
function safeHtmlPath(filename) {
  if (!filename || typeof filename !== 'string') return null;
  const base = path.basename(filename);
  if (!/\.html?$/i.test(base)) return null;
  return inContents(base);
}

/** 폴더 경로 정리: '상위/하위'의 '/'만 구분자로 두고 쓸 수 없는 문자는 뺀다. 잘못된 경로면 null */
function cleanFolder(name) {
  if (!name || typeof name !== 'string') return null;
  const parts = name.replace(/\\/g, '/').split('/')
    .map(p => p.replace(/[<>:"|?*\x00-\x1f]/g, '').trim())
    .filter(Boolean);
  if (!parts.length || parts.length > MAX_FOLDER_DEPTH || parts[0] === 'img') return null;
  if (parts.some(p => p.startsWith('.') || p.endsWith('.'))) return null; // '.', '..', 숨김 폴더, Windows가 지우는 끝 점
  return parts.join('/');
}

function safeFolderPath(name) {
  const cleaned = cleanFolder(name);
  return cleaned ? inContents(...cleaned.split('/')) : null;
}

/** 전체 폴더 경로 목록. 상위 폴더 바로 뒤에 그 하위 폴더가 온다 */
function listFolders() {
  const walk = (prefix, depth) => {
    let entries;
    try { entries = fs.readdirSync(path.join(CONTENTS_DIR, prefix), { withFileTypes: true }); }
    catch (e) { if (prefix) return []; throw e; }
    return entries
      .filter(e => e.isDirectory() && !e.name.startsWith('.') && !(depth === 1 && e.name === 'img'))
      .map(e => e.name).sort((a, b) => a.localeCompare(b, 'ko'))
      .flatMap(name => {
        const rel = prefix ? `${prefix}/${name}` : name;
        return [rel, ...(depth < MAX_FOLDER_DEPTH ? walk(rel, depth + 1) : [])];
      });
  };
  return walk('', 1);
}

/** 폴더(null이면 루트) 바로 아래의 .md 파일명 */
function listMdIn(folder) {
  try {
    return fs.readdirSync(path.join(CONTENTS_DIR, folder || ''), { withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith('.md')).map(e => e.name);
  } catch (e) { if (folder) return []; throw e; }
}

/** 모든 .md의 상대경로 */
function listMdPaths() {
  return [...listMdIn(null), ...listFolders().flatMap(d => listMdIn(d).map(f => `${d}/${f}`))];
}

module.exports = { MAX_FOLDER_DEPTH, safePath, safeHtmlPath, safeFolderPath, cleanFolder, listFolders, listMdIn, listMdPaths };
