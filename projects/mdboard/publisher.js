/**
 * projects/mdboard/publisher.js
 * API 키 클라이언트(publish-routes.js, mcp-routes.js)가 함께 쓰는 등록·조회 로직과 키 검사.
 * 검증 규칙이 두 진입점에서 어긋나지 않도록 한 곳에만 둔다.
 */
'use strict';

const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { CONTENTS_DIR } = require('./paths');
const { safePath, safeHtmlPath, safeFolderPath, cleanFolder, listMdPaths } = require('./pathSafety');
const perm   = require('./permissions');

const MAX_CONTENT_SIZE = 5 * 1024 * 1024; // 5MB — /upload-html 파일 업로드 제한과 동일

class PublishError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();

/** x-api-key 또는 Authorization: Bearer 로 받은 키가 MDBOARD_API_KEY와 같은지. 키가 설정되지 않았으면 항상 false */
function hasApiKey(req) {
  const expected = process.env.MDBOARD_API_KEY || '';
  const bearer   = /^Bearer\s+(.+)$/i.exec(req.headers['authorization'] || '');
  const given    = req.headers['x-api-key'] || (bearer && bearer[1].trim()) || '';
  return !!expected && !!given && crypto.timingSafeEqual(digest(given), digest(expected));
}

function requireApiKey(req, res, next) {
  if (!hasApiKey(req)) return res.status(401).json({ success: false, error: 'API 키가 필요합니다.' });
  next();
}

function checkInput(title, content) {
  if (typeof title !== 'string' || !title.trim() || content === undefined || content === null)
    throw new PublishError(400, 'title과 content가 필요합니다.');
  if (Buffer.byteLength(String(content), 'utf8') > MAX_CONTENT_SIZE)
    throw new PublishError(400, '내용이 너무 큽니다. (최대 5MB)');
}

async function write(relPath, absPath, type, content, overwrite) {
  const existed = fs.existsSync(absPath);
  if (existed && !overwrite)
    throw new PublishError(409, '이미 존재하는 파일입니다. overwrite: true 로 덮어쓸 수 있습니다.', { path: relPath });
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, String(content), 'utf8');
  if (!existed) {
    const adminId = await perm.getAdminUserId();
    if (adminId) await perm.registerNew(relPath, type, adminId);
  }
}

async function publishMarkdown({ title, content, folder, overwrite }) {
  checkInput(title, content);
  title = title.trim().replace(/[<>:"/\\|?*]/g, '_');
  if (!title.endsWith('.md')) title += '.md';

  if (folder && !safeFolderPath(folder))
    throw new PublishError(403, '유효하지 않은 폴더명입니다. (최대 2단계, 예: "개발가이드/mindmap")');
  folder = folder ? cleanFolder(folder) : null;

  const relPath = folder ? `${folder}/${title}` : title;
  const absPath = safePath(relPath);
  if (!absPath) throw new PublishError(403, 'Forbidden');
  await write(relPath, absPath, 'md', content, overwrite);
  return { title, folder, path: relPath, url: `/mdboard#${encodeURIComponent(relPath)}` };
}

async function publishHtml({ title, content, overwrite }) {
  checkInput(title, content);
  let filename = title.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  if (!/\.html?$/i.test(filename)) filename += '.html';
  const absPath = safeHtmlPath(filename);
  if (!absPath) throw new PublishError(403, 'Forbidden');
  await write(filename, absPath, 'html', content, overwrite);
  return { title: filename, path: filename, url: `/mdboard/include/view-html.html?file=${encodeURIComponent(filename)}` };
}

/** 문서 목록. folder를 주면 그 폴더와 하위 폴더만 */
function listDocuments(folder) {
  const prefix = folder ? cleanFolder(folder) : null;
  if (folder && !prefix) throw new PublishError(400, '유효하지 않은 폴더명입니다.');
  return listMdPaths().filter(p => !prefix || p.startsWith(`${prefix}/`)).map(p => {
    const st = fs.statSync(path.join(CONTENTS_DIR, p));
    return { path: p, size: st.size, modified: st.mtime };
  });
}

function readDocument(relPath) {
  const abs = /\.md$/i.test(relPath || '') ? safePath(relPath) : null;
  if (!abs || !fs.existsSync(abs)) throw new PublishError(404, `문서를 찾을 수 없습니다: ${relPath}`);
  return fs.readFileSync(abs, 'utf8');
}

module.exports = { PublishError, requireApiKey, publishMarkdown, publishHtml, listDocuments, readDocument };
