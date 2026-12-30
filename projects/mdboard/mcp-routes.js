/**
 * projects/mdboard/mcp-routes.js
 * 원격 MCP 서버 (Streamable HTTP, stateless) — POST /mdboard/mcp
 *
 * scripts/mdboard-mcp-server.js(stdio)는 그 PC의 Claude Desktop/Code에서만 쓸 수 있어서,
 * 웹·모바일 Claude도 직접 접속할 수 있게 같은 기능을 HTTP로 연다. projects/location/mcp-routes.js와 같은 구조다.
 *
 * - 인증: MDBOARD_API_KEY (Authorization: Bearer 또는 x-api-key)
 * - 이 키는 플랫폼 로그인과 무관하게 모든 문서를 읽고 쓸 수 있다(파일별 공유 권한 미적용) — 관리자 키로 취급할 것.
 * - 삭제 도구는 일부러 두지 않는다.
 * - app.js에서 loader.mount()보다 먼저 `app.use('/mdboard/mcp', ...)`로 마운트한다.
 */
'use strict';

const express = require('express');
const { z }   = require('zod');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { listFolders } = require('./pathSafety');
const { PublishError, requireApiKey, publishMarkdown, publishHtml, listDocuments, readDocument } = require('./publisher');

const router = express.Router();

const INSTRUCTIONS = [
  'mdboard(마크다운 문서 보드)에 문서를 등록하고 조회하는 서버입니다.',
  '프로젝트 개발 문서는 "개발가이드/<프로젝트명>" 폴더에 넣는다.',
  '등록 전에 mdboard_list_files로 같은 문서가 있는지 확인하고, 덮어쓰기(overwrite)는 사용자가 원할 때만 쓴다.',
  '다른 문서로 연결할 때는 본문에 [[파일명]]을 쓴다.',
].join('\n');

const text = (t) => ({ content: [{ type: 'text', text: t }] });

function buildServer(req) {
  const base = process.env.PUBLIC_BASE_URL?.replace(/\/$/, '')
    || `${(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim()}://${req.get('host')}`;
  const server = new McpServer({ name: 'mdboard', version: '1.1.0' }, { instructions: INSTRUCTIONS });
  const tool = (name, def, fn) => server.registerTool(name, def, async (args) => {
    try { return text(await fn(args)); }
    catch (e) {
      if (!(e instanceof PublishError)) console.error(`[mdboard/mcp] ${name}`, e);
      return { ...text(`❌ ${e.message}`), isError: true };
    }
  });
  const folder = z.string().optional().describe('폴더. 하위 폴더는 "상위/하위" (최대 2단계). 생략하면 기본(루트)');
  const overwrite = z.boolean().optional().describe('같은 파일이 있을 때 덮어쓸지 (기본 false)');

  tool('mdboard_publish_markdown', {
    title: 'mdboard에 마크다운 등록',
    description: '마크다운 문서를 등록한다. 폴더가 없으면 만든다. 같은 파일명이 있으면 overwrite=true 없이는 실패한다.',
    inputSchema: { title: z.string().describe('파일명 (".md"는 없으면 붙는다)'), content: z.string().describe('마크다운 본문 전체'), folder, overwrite },
  }, async (a) => { const r = await publishMarkdown(a); return `✅ 등록됨\n경로: ${r.path}\nURL: ${base}${r.url}`; });

  tool('mdboard_publish_html', {
    title: 'mdboard에 HTML 등록',
    description: 'HTML 문서를 등록한다. HTML은 폴더 없이 루트에만 저장된다.',
    inputSchema: { title: z.string().describe('파일명 (".html"은 없으면 붙는다)'), content: z.string().describe('HTML 전체'), overwrite },
  }, async (a) => { const r = await publishHtml(a); return `✅ 등록됨\n파일명: ${r.title}\nURL: ${base}${r.url}`; });

  tool('mdboard_list_folders', {
    title: 'mdboard 폴더 목록', description: '폴더 경로를 모두 조회한다. 하위 폴더는 "상위/하위"로 나온다.', inputSchema: {},
  }, async () => listFolders().join('\n') || '(폴더 없음)');

  tool('mdboard_list_files', {
    title: 'mdboard 문서 목록', description: '마크다운 문서의 경로·크기·수정일을 조회한다.',
    inputSchema: { folder: z.string().optional().describe('이 폴더와 하위 폴더만. 생략하면 전체') },
  }, async (a) => listDocuments(a.folder)
    .map(d => `${d.path} (${Math.ceil(d.size / 1024)}KB, ${d.modified.toISOString().slice(0, 10)})`).join('\n') || '(문서 없음)');

  tool('mdboard_read_file', {
    title: 'mdboard 문서 읽기', description: '마크다운 문서의 본문을 읽는다. 경로는 mdboard_list_files로 확인한다.',
    inputSchema: { path: z.string().describe('예: "개발가이드/mindmap/mindmap 개요.md"') },
  }, async (a) => readDocument(a.path));

  return server;
}

router.post('/', requireApiKey, async (req, res) => {
  const server = buildServer(req);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error('[mdboard/mcp]', e);
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
  }
});

// stateless 서버는 SSE 스트림/세션 종료를 지원하지 않는다
const notAllowed = (req, res) => res.status(405).set('Allow', 'POST')
  .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
router.get('/', notAllowed);
router.delete('/', notAllowed);

module.exports = router;
