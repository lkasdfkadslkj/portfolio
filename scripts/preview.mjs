#!/usr/bin/env node
/**
 * 실제 nginx 서버와 동일한 CSP 헤더 · GET/HEAD 제한 · try_files 404 규칙으로
 * www/(15201)와 blog/(15202)를 로컬에서 동시에 미리 본다.
 *
 * - 로컬 미리보기 전용 편집기(/__local_editor.*, /__local_api/*)를 메모리 응답에만 주입한다.
 * - www/ 와 blog/ 의 디스크 파일에는 편집기 코드가 전혀 들어가지 않는다.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src')
const SCRIPTS = path.join(ROOT, 'scripts')

const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

const WWW_PORT = Number(process.env.WWW_PORT || 15201)
const BLOG_PORT = Number(process.env.BLOG_PORT || 15202)
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${WWW_PORT}`, `http://127.0.0.1:${BLOG_PORT}`])
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_BODY = 2 * 1024 * 1024

const PROJECT_KEY_ORDER = [
  'category',
  'order',
  'title',
  'shortTitle',
  'year',
  'tags',
  'summary',
  'externalUrl',
  'serviceUrl',
  'serviceLabel',
  'releaseUrl',
  'releaseLabel',
  'repoUrl',
  'primaryLinkLabel',
  'primaryLinkUrl',
  'secondaryLinkLabel',
  'secondaryLinkUrl',
  'specRole',
  'specStack',
  'specVerify',
  'factTitle',
  'factReal',
  'factSample',
  'draft',
]
const POST_KEY_ORDER = ['title', 'date', 'topic', 'excerpt', 'draft']

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

/** 파일을 보내는 사이 지워져도(다른 터미널의 빌드 등) 서버가 꺼지지 않게 한다. */
function sendFile(res, filePath) {
  fs.createReadStream(filePath)
    .on('error', () => res.destroy())
    .pipe(res)
}

/** 편집기가 읽은 뒤 파일이 바뀌었는지 비교할 값 */
function versionOf(raw) {
  return createHash('sha256').update(raw).digest('hex')
}

/** 빌드 오류에서 이유가 적힌 줄만 고른다. */
function shortReason(err) {
  const text = String(err.stderr || err.message || '저장 중 오류가 발생했습니다.').trim()
  const reason = text.match(/^\w*Error(?: \[\w+\])?: (.+)$/m)?.[1] ?? text
  return reason.replaceAll(`${ROOT}${path.sep}`, '')
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('요청 크기가 너무 큽니다.'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('올바른 JSON 형식이 아닙니다.'))
      }
    })
    req.on('error', reject)
  })
}

function splitFrontmatter(raw) {
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return { meta: {}, body: normalized }
  const end = normalized.indexOf('\n---\n', 4)
  if (end === -1) return { meta: {}, body: normalized }
  const head = normalized.slice(4, end)
  const body = normalized.slice(end + 5).replace(/^\n+/, '')
  const meta = {}
  for (const line of head.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = line.indexOf(':')
    if (idx === -1) continue
    meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return { meta, body }
}

function serializeMarkdown(meta, body, keyOrder) {
  const lines = ['---']
  for (const key of keyOrder) {
    if (!Object.hasOwn(meta, key)) continue
    const clean = String(meta[key] ?? '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
    if (!clean && key === 'draft') continue
    lines.push(clean ? `${key}: ${clean}` : `${key}:`)
  }
  lines.push('---', '')
  const bodyText = String(body ?? '').replace(/\r\n/g, '\n').trimEnd()
  if (bodyText) lines.push(bodyText, '')
  return lines.join('\n')
}

function resolveDocTarget(siteName, pathname) {
  const clean = pathname.replace(/\/+$/, '') || '/'
  if (siteName === 'www') {
    if (clean === '/asm' || clean.startsWith('/asm/')) {
      return { editable: false, reason: '/asm/은 플랫폼이 자동으로 생성하는 결과 사본이라 여기서 편집하지 않습니다.' }
    }
    if (clean === '/' || clean === '/index.html') {
      return { editable: true, kind: 'site', section: 'hub', file: 'src/site.json', fullPath: path.join(SRC, 'site.json') }
    }
    if (clean === '/portfolio' || clean === '/portfolio/index.html') {
      return {
        editable: true,
        kind: 'site',
        section: 'portfolio',
        file: 'src/site.json',
        fullPath: path.join(SRC, 'site.json'),
      }
    }
    const m = clean.match(/^\/portfolio\/([a-z0-9-]+)(?:\/index\.html)?$/)
    if (m && SLUG_RE.test(m[1])) {
      const slug = m[1]
      const fullPath = path.join(SRC, 'projects', `${slug}.md`)
      if (fs.existsSync(fullPath)) {
        return { editable: true, kind: 'project', slug, file: `src/projects/${slug}.md`, fullPath }
      }
    }
    return { editable: false, reason: '이 경로에 연결된 원본 소스 파일을 찾을 수 없습니다.' }
  }

  if (siteName === 'blog') {
    if (clean === '/' || clean === '/index.html') {
      return { editable: true, kind: 'site', section: 'blog', file: 'src/site.json', fullPath: path.join(SRC, 'site.json') }
    }
    const m = clean.match(/^\/posts\/([a-z0-9-]+)(?:\/index\.html)?$/)
    if (m && SLUG_RE.test(m[1])) {
      const slug = m[1]
      const fullPath = path.join(SRC, 'posts', `${slug}.md`)
      if (fs.existsSync(fullPath)) {
        return { editable: true, kind: 'post', slug, file: `src/posts/${slug}.md`, fullPath }
      }
    }
    return { editable: false, reason: '이 경로에 연결된 원본 소스 파일을 찾을 수 없습니다.' }
  }

  return { editable: false, reason: '편집할 수 없는 경로입니다.' }
}

async function handleLocalApi(siteName, req, res, url) {
  if (url.pathname === '/__local_api/doc' && req.method === 'GET') {
    const pagePath = url.searchParams.get('path') || '/'
    const target = resolveDocTarget(siteName, pagePath)
    if (!target.editable) {
      sendJson(res, 200, target)
      return
    }
    const raw = fs.readFileSync(target.fullPath, 'utf8')
    if (target.kind === 'site') {
      let siteData
      try {
        siteData = JSON.parse(raw)
      } catch (err) {
        throw new Error(`${target.file}의 형식이 잘못됐습니다. 편집 프로그램에서 고쳐 주세요. (${err.message})`)
      }
      sendJson(res, 200, {
        editable: true,
        kind: 'site',
        section: target.section,
        file: target.file,
        version: versionOf(raw),
        siteData,
      })
      return
    }
    const { meta, body } = splitFrontmatter(raw)
    sendJson(res, 200, {
      editable: true,
      kind: target.kind,
      slug: target.slug,
      file: target.file,
      version: versionOf(raw),
      meta,
      body,
    })
    return
  }

  if (url.pathname === '/__local_api/save' && req.method === 'POST') {
    const origin = req.headers.origin || ''
    if (!ALLOWED_ORIGINS.has(origin)) {
      sendJson(res, 403, { ok: false, error: '허용되지 않은 로컬 Origin입니다.' })
      return
    }

    let payload
    try {
      payload = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message })
      return
    }

    const target = resolveDocTarget(siteName, String(payload.path || '/'))
    if (!target.editable || target.kind !== payload.kind) {
      sendJson(res, 400, { ok: false, error: '저장 대상이 현재 페이지와 일치하지 않습니다.' })
      return
    }

    const backup = fs.readFileSync(target.fullPath, 'utf8')
    if (payload.version !== versionOf(backup)) {
      sendJson(res, 409, {
        ok: false,
        error: `편집기를 연 뒤 ${target.file}이(가) 다른 곳(다른 탭이나 편집 프로그램)에서 바뀌어 저장하지 않았습니다. 여기에 적은 내용을 복사해 둔 뒤 편집기를 닫았다가 다시 열어 주세요.`,
      })
      return
    }
    try {
      if (target.kind === 'site') {
        if (!payload.siteData || typeof payload.siteData !== 'object') {
          throw new Error('siteData가 비어 있습니다.')
        }
        fs.writeFileSync(target.fullPath, `${JSON.stringify(payload.siteData, null, 2)}\n`, 'utf8')
      } else {
        const order = target.kind === 'project' ? PROJECT_KEY_ORDER : POST_KEY_ORDER
        const nextMd = serializeMarkdown(payload.meta || {}, payload.body || '', order)
        fs.writeFileSync(target.fullPath, nextMd, 'utf8')
      }

      const out = execFileSync('node', [path.join(SCRIPTS, 'build.mjs')], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      sendJson(res, 200, { ok: true, file: target.file, output: out.trim() })
    } catch (err) {
      // 빌드 검증에 실패하면 원본 파일을 즉시 복원해 깨지지 않게 보호한다.
      fs.writeFileSync(target.fullPath, backup, 'utf8')
      sendJson(res, 400, { ok: false, error: shortReason(err) })
    }
    return
  }

  sendJson(res, 405, { ok: false, error: '허용되지 않은 메서드입니다.' })
}

function injectLocalEditor(html) {
  let out = html
  if (out.includes('</head>')) {
    out = out.replace('</head>', '  <link rel="stylesheet" href="/__local_editor.css">\n</head>')
  }
  if (out.includes('</body>')) {
    out = out.replace('</body>', '  <script src="/__local_editor.js" defer></script>\n</body>')
  }
  return out
}

function createServer(siteName, rootDir, redirects = {}) {
  const base = path.resolve(rootDir)
  const handle = async (req, res) => {
    res.setHeader('Content-Security-Policy', CSP)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('Cache-Control', 'no-cache')

    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = decodeURIComponent(url.pathname)

    // 로컬 전용 편집기 API (127.0.0.1 미리보기에서만 동작)
    if (pathname.startsWith('/__local_api/')) {
      await handleLocalApi(siteName, req, res, url)
      return
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('405 Method Not Allowed')
      return
    }

    // 로컬 전용 편집기 정적 자산 (www/, blog/ 밖 scripts/에서 직접 서빙)
    if (pathname === '/__local_editor.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' })
      if (req.method === 'HEAD') return res.end()
      sendFile(res, path.join(SCRIPTS, 'editor.css'))
      return
    }
    if (pathname === '/__local_editor.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
      if (req.method === 'HEAD') return res.end()
      sendFile(res, path.join(SCRIPTS, 'editor.js'))
      return
    }

    if (redirects[pathname]) {
      res.writeHead(301, { Location: redirects[pathname] })
      res.end()
      return
    }

    const resolved = path.resolve(base, `.${pathname}`)
    if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('403 Forbidden')
      return
    }

    let filePath = resolved
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { Location: `${pathname}/` })
        res.end()
        return
      }
      filePath = path.join(filePath, 'index.html')
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('404 Not Found')
      return
    }

    const ext = path.extname(filePath).toLowerCase()
    const isAsm = siteName === 'www' && (pathname === '/asm' || pathname.startsWith('/asm/'))

    if (ext === '.html' && !isAsm) {
      const injected = injectLocalEditor(fs.readFileSync(filePath, 'utf8'))
      res.writeHead(200, { 'Content-Type': MIME['.html'] })
      if (req.method === 'HEAD') return res.end()
      res.end(injected)
      return
    }

    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    sendFile(res, filePath)
  }

  // 요청 하나가 잘못돼도 서버는 계속 켜져 있게 한다.
  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      const status = err instanceof URIError || err.code === 'ERR_INVALID_URL' ? 400 : 500
      const reason = `요청을 처리하지 못했습니다: ${shortReason(err)}`
      if (req.url?.startsWith('/__local_api/')) {
        sendJson(res, status, { ok: false, editable: false, error: reason, reason })
        return
      }
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(reason)
    })
  })
}

const wwwServer = createServer('www', path.join(ROOT, 'www'), { '/blog': `http://127.0.0.1:${BLOG_PORT}/` })
const blogServer = createServer('blog', path.join(ROOT, 'blog'), { '/home': `http://127.0.0.1:${WWW_PORT}/` })

wwwServer.listen(WWW_PORT, '127.0.0.1', () => {
  console.log(`포트폴리오(www/)  미리보기: http://127.0.0.1:${WWW_PORT}/  (포트폴리오: /portfolio/)`)
})
blogServer.listen(BLOG_PORT, '127.0.0.1', () => {
  console.log(`블로그(blog/)     미리보기: http://127.0.0.1:${BLOG_PORT}/`)
})
console.log('실제 서버와 동일한 CSP 헤더 + 로컬 전용 편집기가 활성화됩니다. (배포 파일에는 포함되지 않음) 종료: Ctrl+C')
