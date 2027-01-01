#!/usr/bin/env node
/**
 * 실제 nginx 서버와 동일한 CSP 헤더 · GET/HEAD 제한 · try_files 404 규칙으로
 * www/(15201)와 blog/(15202)를 로컬에서 동시에 미리 본다.
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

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

function createServer(rootDir, redirects = {}) {
  const base = path.resolve(rootDir)
  return http.createServer((req, res) => {
    res.setHeader('Content-Security-Policy', CSP)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('Cache-Control', 'no-cache')

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('405 Method Not Allowed')
      return
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = decodeURIComponent(url.pathname)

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
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    fs.createReadStream(filePath).pipe(res)
  })
}

const wwwServer = createServer(path.join(ROOT, 'www'), { '/blog': 'http://127.0.0.1:15202/' })
const blogServer = createServer(path.join(ROOT, 'blog'), { '/home': 'http://127.0.0.1:15201/' })

wwwServer.listen(15201, '127.0.0.1', () => {
  console.log('포트폴리오(www/)  미리보기: http://127.0.0.1:15201/  (포트폴리오: /portfolio/)')
})
blogServer.listen(15202, '127.0.0.1', () => {
  console.log('블로그(blog/)     미리보기: http://127.0.0.1:15202/')
})
console.log('실제 서버와 동일한 CSP 헤더가 적용됩니다. 종료: Ctrl+C')
