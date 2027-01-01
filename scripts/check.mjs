#!/usr/bin/env node
/**
 * 배포 전 정적 규칙·CSP·동선 분리·www/asm/ 보존을 한 번에 검사한다.
 * - 서버 fetch.py의 허용 확장자·크기·개수·심볼릭 링크·점 파일 규칙을 동일하게 검사한다.
 * - 인접한 asm-sbom 저장소의 fetch.py가 있으면 실제 check() 함수도 함께 실행한다.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ALLOWED_EXT = new Set([
  '.html',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.xml',
  '.txt',
  '.webmanifest',
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.svg',
  '.ico',
  '.woff',
  '.woff2',
])
const MAX_FILE = 10 * 1024 * 1024
const MAX_TOTAL = 50 * 1024 * 1024
const MAX_COUNT = 2000

const errors = []
const files = []
let totalBytes = 0

function walk(dir, relPrefix) {
  if (!fs.existsSync(dir)) return
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    const rel = `${relPrefix}/${name}`
    const stat = fs.lstatSync(full)
    if (stat.isSymbolicLink()) {
      errors.push(`심볼릭 링크 금지: ${rel}`)
      continue
    }
    const parts = rel.split('/')
    for (const part of parts) {
      if (!part || part.startsWith('.') || part.includes('\\') || Buffer.byteLength(part) > 200) {
        errors.push(`허용되지 않는 파일/폴더 이름: ${rel}`)
      }
    }
    if (parts.length > 12) errors.push(`폴더 깊이 12단계 초과: ${rel}`)

    if (stat.isDirectory()) {
      walk(full, rel)
      continue
    }
    if (!stat.isFile()) {
      errors.push(`일반 파일이 아님: ${rel}`)
      continue
    }
    const ext = path.extname(name).toLowerCase()
    if (!ALLOWED_EXT.has(ext)) {
      errors.push(`허용되지 않은 확장자(${ext}): ${rel}`)
    }
    if (stat.size > MAX_FILE) {
      errors.push(`10MB 초과(${stat.size}B): ${rel}`)
    }
    totalBytes += stat.size
    files.push({ rel, full, size: stat.size })
  }
}

walk(path.join(ROOT, 'www'), 'www')
walk(path.join(ROOT, 'blog'), 'blog')

const names = new Set(files.map((f) => f.rel))
for (const req of ['www/index.html', 'blog/index.html']) {
  if (!names.has(req)) errors.push(`필수 파일 누락: ${req}`)
}
for (const asmReq of ['www/asm/index.html', 'www/asm/tutorial.html', 'www/asm/data.json']) {
  if (!names.has(asmReq)) errors.push(`www/asm/ 보존 확인 실패(파일 없음): ${asmReq}`)
}
if (totalBytes > MAX_TOTAL) errors.push(`전체 용량 50MB 초과: ${(totalBytes / 1024 / 1024).toFixed(2)}MB`)
if (files.length > MAX_COUNT) errors.push(`전체 파일 수 2,000개 초과: ${files.length}개`)

// 생성된 HTML에 대해 CSP · 동선 분리 · 긴 대시 검사 (www/asm/ 제외)
for (const { rel, full } of files) {
  if (!rel.endsWith('.html') || rel.startsWith('www/asm/')) continue
  const html = fs.readFileSync(full, 'utf8')

  // 1. CSP: 인라인 스크립트, on* 핸들러, 외부 리소스 로드 금지
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) {
    errors.push(`CSP 위반(인라인 <script>): ${rel}`)
  }
  // 글에 적은 예시 코드나 속성의 값이 아니라 실제 태그의 속성 이름만 본다.
  const tags = [...html.matchAll(/<[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi)].map(([tag]) => tag.replace(/"[^"]*"|'[^']*'/g, '""'))
  if (tags.some((tag) => /[\s/"]on[a-z]+\s*=/i.test(tag))) {
    errors.push(`CSP 위반(인라인 이벤트 핸들러): ${rel}`)
  }
  for (const m of html.matchAll(/<(?:link|script|img)\b[^>]*\b(?:href|src)=["'](https?:\/\/|\/\/)[^"']+["']/gi)) {
    errors.push(`CSP 위반(외부 리소스 로드 ${m[0].slice(0, 60)}): ${rel}`)
  }

  // 2. 동선 분리 검사
  if (rel.startsWith('www/portfolio/')) {
    if (/href=["'](\/blog|\/home|\/)["']/i.test(html)) {
      errors.push(`동선 분리 위반(포트폴리오에 블로그/홈 링크 존재): ${rel}`)
    }
  }
  if (rel.startsWith('blog/')) {
    if (/href=["'](\/home|\/portfolio)/i.test(html)) {
      errors.push(`동선 분리 위반(블로그에 포트폴리오/홈 링크 존재): ${rel}`)
    }
  }

  // 3. 긴 대시 금지 (문구 규칙)
  if (/[—–]/.test(html)) {
    errors.push(`긴 대시(—/–) 사용 발견: ${rel}`)
  }

  // 4. 서식의 안내 문구를 채우지 않은 글
  if (html.includes('(이곳에')) {
    errors.push(`채우지 않은 안내 문구 "(이곳에 ...)" 발견: ${rel}`)
  }

  // 5. 로컬 전용 편집기 코드가 배포 파일에 섞이지 않았는지 확인
  if (html.includes('__local_editor') || html.includes('__local_api')) {
    errors.push(`로컬 전용 편집기 코드가 배포 파일에 포함됨: ${rel}`)
  }
}

// 5. 서버 fetch.py check() 실제 호출 (인접한 asm-sbom 저장소가 있을 때)
const fetchPy = path.resolve(ROOT, '../asm-sbom/server/files/opt/site/fetch.py')
if (fs.existsSync(fetchPy)) {
  const treeLines = files
    .map((f) => `100644 blob ${'0'.repeat(40)} ${f.size}\t${f.rel}`)
    .join('\0')
  const pyCode = `
import importlib.util, sys
spec = importlib.util.spec_from_file_location("fetch", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
raw = sys.stdin.buffer.read()
try:
    out = mod.check(raw)
    print(f"fetch.py check() 통과: {len(out)}개 파일")
except mod.Rejected as e:
    print(f"fetch.py 거부: {e}", file=sys.stderr)
    sys.exit(1)
`
  try {
    const stdout = execFileSync('python3', ['-c', pyCode, fetchPy], {
      input: Buffer.from(`${treeLines}\0`, 'utf8'),
      encoding: 'utf8',
    })
    process.stdout.write(stdout)
  } catch (err) {
    errors.push(String(err.stderr || err.message).trim())
  }
}

if (errors.length > 0) {
  console.error('검사 실패:')
  for (const e of errors) console.error(` - ${e}`)
  process.exit(1)
}

console.log(
  `모든 검사 통과: 파일 ${files.length}개, 합계 ${(totalBytes / 1024 / 1024).toFixed(2)}MB (한도 50MB · 2,000개)`,
)
