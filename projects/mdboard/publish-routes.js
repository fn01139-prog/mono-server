/**
 * projects/mdboard/publish-routes.js
 * Claude Code / MCP 서버 등 programmatic 클라이언트 전용 퍼블리시 API.
 *
 * core/loader.js가 마운트하는 프로젝트 라우터(index.js)는 requireLogin 가드가
 * 먼저 걸리고, 쓰기 메서드(POST)는 config.publicPaths로도 우회할 수 없다
 * (loader.js 주석 참고). 그래서 로그인 없이 x-api-key만으로 접근해야 하는 이
 * 엔드포인트들은 loader.mount() 이전에 app에 직접 마운트해 가드를 아예
 * 거치지 않는다 — core/auth-routes.js의 /auth/feedback/batch/* 와 동일 패턴.
 *
 * app.js에서 `app.use('/mdboard/api', require('./projects/mdboard/publish-routes'))`
 * 로 loader.mount(app)보다 먼저 마운트한다. 여기서 처리하지 않는 경로는
 * Express가 자동으로 다음 미들웨어(로그인 가드가 걸린 실제 mdboard 라우터)로
 * 넘기므로 기존 라우트와 충돌하지 않는다.
 */
'use strict';

const express = require('express');
const { listFolders } = require('./pathSafety');
const { PublishError, requireApiKey, publishMarkdown, publishHtml } = require('./publisher');

const router = express.Router();

// 주의: router.use(requireApiKey)로 전역 적용하면 안 된다 — 이 라우터는
// /mdboard/api 전체를 가로채므로, /files·/folders(GET) 등 이 파일에 없는
// 나머지 모든 경로까지 API 키를 요구하게 돼 로그인한 브라우저 사용자가 막힌다.
// 반드시 아래 각 라우트에 개별적으로 requireApiKey를 붙인다.

const handle = (fn) => async (req, res) => {
  try {
    res.json({ success: true, ...(await fn(req.body || {})) });
  } catch (e) {
    if (e instanceof PublishError) return res.status(e.status).json({ success: false, error: e.message, ...e.extra });
    res.status(500).json({ success: false, error: e.message });
  }
};

/* 마크다운: { title, content, folder?, overwrite? } — folder는 '상위/하위' 가능, 없으면 만든다 */
router.post('/publish', requireApiKey, handle(publishMarkdown));

/* HTML: { title, content, overwrite? } — contents/ 루트에만 저장한다(서브폴더 없음) */
router.post('/publish-html', requireApiKey, handle(publishHtml));

/* 폴더 목록 — 브라우저용 GET /folders(로그인 필요)와 경로가 겹치지 않도록 분리 */
router.get('/publish/folders', requireApiKey, handle(async () => ({ folders: listFolders() })));

module.exports = router;
