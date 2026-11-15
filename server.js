// 개발용 로컬 서버 (추가 설치 없음)
// 실행: node --env-file=.env.local server.js
// - /api/이름  → api/이름.js 를 실행 (Vercel 배포와 같은 함수 파일)
// - 그 밖의 주소 → 화면 파일(index.html, css/, js/, data/)만 보여 준다
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

// 화면용으로 공개해도 되는 파일·폴더만 허용 (키 파일이나 서버 코드는 절대 내보내지 않음)
const PUBLIC_DIRS = ['css', 'js', 'data'];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');

  // API
  const m = pathname.match(/^\/api\/([a-z0-9-]+)\/?$/i);
  if (m) {
    const file = path.join(ROOT, 'api', `${m[1]}.js`);
    try { await stat(file); } catch {
      res.statusCode = 404; res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: '없는 API 주소예요.' } }));
    }
    try {
      // 개발 중 파일을 고치면 바로 반영되도록 매번 새로 불러온다
      const mod = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
      return await mod.default(req, res);
    } catch (e) {
      console.error(`[api/${m[1]}]`, e?.message);
      if (!res.headersSent) {
        res.statusCode = 500; res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: '서버 함수 실행 중 오류가 났어요.' } }));
      }
      return;
    }
  }

  // 화면 파일
  let rel;
  try { rel = decodeURIComponent(pathname).replace(/^\/+/, ''); } catch {
    res.statusCode = 400; return res.end('Bad request'); // 깨진 주소가 와도 서버가 멈추지 않게
  }
  if (rel === '') rel = 'index.html';
  const parts = rel.split('/');
  const allowed = rel === 'index.html' || (PUBLIC_DIRS.includes(parts[0]) && parts.length > 1);
  const hidden = parts.some((p) => p.startsWith('.') || p === '');
  const file = path.join(ROOT, rel);
  if (!allowed || hidden || !file.startsWith(ROOT + path.sep)) {
    res.statusCode = 404; return res.end('Not found');
  }
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  } catch {
    res.statusCode = 404; res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`웨잇킷 개발 서버: http://localhost:${PORT}`);
  if (!process.env.DATA_GO_KR_KEY) console.log('주의: DATA_GO_KR_KEY 가 없어요. node --env-file=.env.local server.js 로 실행했는지 확인해 주세요.');
});
