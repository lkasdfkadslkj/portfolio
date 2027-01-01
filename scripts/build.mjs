#!/usr/bin/env node
/**
 * 포트폴리오(www/)와 블로그(blog/)의 정적 HTML·에셋을 생성한다.
 * - 외부 패키지 없이 Node.js 기본 모듈만 사용한다.
 * - www/asm/ 폴더는 자동으로 갱신되는 영역이므로 절대 건드리지 않는다.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src')
const WWW = path.join(ROOT, 'www')
const BLOG = path.join(ROOT, 'blog')

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const HEADING_RE = /^(#{1,6})\s+(.+)$/

/** 앞부분(frontmatter)에 쓸 수 있는 설정 이름. 잘못 적은 이름을 조용히 넘기지 않는다. */
const PROJECT_KEYS = new Set([
  'category', 'order', 'title', 'shortTitle', 'year', 'tags', 'summary', 'externalUrl', 'repoUrl',
  'serviceLabel', 'serviceUrl', 'releaseLabel', 'releaseUrl',
  'primaryLinkLabel', 'primaryLinkUrl', 'secondaryLinkLabel', 'secondaryLinkUrl',
  'specRole', 'specStack', 'specVerify', 'factTitle', 'factReal', 'factSample', 'draft',
])
const POST_KEYS = new Set(['title', 'date', 'topic', 'excerpt', 'draft'])

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function escapeXml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function safeUrl(raw) {
  const url = String(raw ?? '').trim()
  if (!url) return ''
  if (/^(https?:\/\/|mailto:|\/|\.\/|#)/i.test(url)) return url
  return ''
}

function parseFrontmatter(raw, filePath, allowedKeys) {
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    throw new Error(`${filePath}: 상단에 --- frontmatter가 필요합니다.`)
  }
  const end = normalized.indexOf('\n---\n', 4)
  if (end === -1) {
    throw new Error(`${filePath}: frontmatter 닫는 --- 가 없습니다.`)
  }
  const head = normalized.slice(4, end)
  const body = normalized.slice(end + 5).trim()
  const meta = {}
  for (const line of head.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = line.indexOf(':')
    if (idx === -1) throw new Error(`${filePath}: "${trimmed}" 줄에 콜론(:)이 없습니다.`)
    const key = line.slice(0, idx).trim()
    const val = line.slice(idx + 1).trim()
    if (!allowedKeys.has(key)) throw new Error(`${filePath}: "${key}"은(는) 쓸 수 없는 설정 이름입니다.`)
    if (Object.hasOwn(meta, key)) throw new Error(`${filePath}: "${key}"이(가) 두 번 적혀 있습니다.`)
    meta[key] = val
  }
  // 초안이 실수로 공개되지 않게, 뜻이 분명하지 않은 값은 받지 않는다.
  if (meta.draft !== undefined && !/^(true|false)$/i.test(meta.draft)) {
    throw new Error(`${filePath}: draft에는 true나 false만 적을 수 있습니다(지금 값: "${meta.draft}").`)
  }
  // 쓸 수 없는 주소를 조용히 버리면 버튼이 없는 까닭을 알 수 없다.
  for (const [key, value] of Object.entries(meta)) {
    if (key.endsWith('Url') && value && !safeUrl(value)) {
      throw new Error(`${filePath}: ${key}은(는) https:// 나 / 로 시작해야 합니다(지금 값: "${value}").`)
    }
  }
  return { meta, body }
}

function parseInline(text) {
  const tokens = []
  const stash = (html) => {
    const key = `\u0000${tokens.length}\u0000`
    tokens.push(html)
    return key
  }
  // 링크 글자 안의 코드처럼 조각 안에 든 조각까지 되돌린다.
  const restore = (html) => html.replace(/\u0000(\d+)\u0000/g, (_, i) => restore(tokens[Number(i)]))

  // 여기서 한 번 이스케이프하므로 아래에서 꺼낸 주소와 글자는 다시 이스케이프하지 않는다.
  let out = escapeHtml(String(text).replaceAll('\u0000', ''))

  // 인라인 코드 먼저 보호
  out = out.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${code}</code>`))

  // 이미지 ![alt](url)
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
    const safe = safeUrl(url)
    if (!safe) return alt
    return stash(`<img src="${safe}" alt="${restore(alt).replace(/<[^>]*>/g, '')}" loading="lazy">`)
  })

  // 링크 [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const safe = safeUrl(url)
    if (!safe) return label
    const external = /^https?:\/\//i.test(safe)
    const attrs = external ? ' target="_blank" rel="noopener"' : ''
    return stash(`<a href="${safe}"${attrs}>${label}</a>`)
  })

  // 굵게 / 기울임
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/\*([^*\n]+)\*/g, '<em>$1</em>')

  return restore(out)
}

function renderMarkdown(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  const toc = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // 펜스 코드 블록
    if (trimmed.startsWith('```')) {
      const codeLines = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
      continue
    }

    // 수평선
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push('<hr>')
      i += 1
      continue
    }

    // 제목 (####부터는 ###과 같게)
    const heading = trimmed.match(HEADING_RE)
    if (heading) {
      const level = Math.max(2, Math.min(3, heading[1].length))
      const rawTitle = heading[2].trim()
      if (level === 2) {
        const id = `sec-${toc.length + 1}`
        toc.push({ id, text: rawTitle })
        blocks.push(`<h2 id="${id}">${parseInline(rawTitle)}</h2>`)
      } else {
        blocks.push(`<h3>${parseInline(rawTitle)}</h3>`)
      }
      i += 1
      continue
    }

    // 인용문
    if (trimmed.startsWith('>')) {
      const quoteLines = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push(`<blockquote><p>${quoteLines.map(parseInline).join('<br>')}</p></blockquote>`)
      continue
    }

    // 표
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())
    ) {
      const parseCells = (row) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim())
      const headers = parseCells(lines[i])
      i += 2
      const bodyRows = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(parseCells(lines[i]))
        i += 1
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${parseInline(h)}</th>`).join('')}</tr></thead>`
      const tbody = `<tbody>${bodyRows
        .map((r) => `<tr>${r.map((c) => `<td>${parseInline(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody>`
      blocks.push(`<table>${thead}${tbody}</table>`)
      continue
    }

    // 순서 없는 목록
    if (/^[-*]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''))
        i += 1
      }
      blocks.push(`<ul>${items.map((item) => `<li>${parseInline(item)}</li>`).join('')}</ul>`)
      continue
    }

    // 순서 있는 목록
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''))
        i += 1
      }
      blocks.push(`<ol>${items.map((item) => `<li>${parseInline(item)}</li>`).join('')}</ol>`)
      continue
    }

    // 일반 문단. 첫 줄은 늘 가져가야 같은 줄을 끝없이 되풀이하지 않는다.
    const para = [trimmed]
    i += 1
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !HEADING_RE.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('>') &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,})$/.test(lines[i].trim())
    ) {
      para.push(lines[i].trim())
      i += 1
    }
    blocks.push(`<p>${parseInline(para.join(' '))}</p>`)
  }

  return { html: blocks.join('\n'), toc }
}

function readMarkdownDir(dir, allowedKeys, drafts) {
  if (!fs.existsSync(dir)) return []
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.md') && !name.startsWith('.'))
    .sort()

  const items = []
  for (const name of files) {
    const slug = name.slice(0, -3)
    if (!SLUG_RE.test(slug)) {
      throw new Error(`${path.join(dir, name)}: 파일 이름은 영문 소문자·숫자·하이픈(-)만 사용할 수 있습니다.`)
    }
    const full = path.join(dir, name)
    const { meta, body } = parseFrontmatter(fs.readFileSync(full, 'utf8'), full, allowedKeys)
    if (meta.draft?.toLowerCase() === 'true') {
      drafts.push(path.relative(ROOT, full))
      continue
    }
    items.push({ slug, meta, body, ...renderMarkdown(body) })
  }
  return items
}

function cleanDir(target, keepNames = new Set()) {
  fs.mkdirSync(target, { recursive: true })
  for (const entry of fs.readdirSync(target)) {
    if (keepNames.has(entry)) continue
    fs.rmSync(path.join(target, entry), { recursive: true, force: true })
  }
}

function copyDirRecursive(from, to) {
  if (!fs.existsSync(from)) return
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const srcPath = path.join(from, entry.name)
    const dstPath = path.join(to, entry.name)
    if (entry.isDirectory()) copyDirRecursive(srcPath, dstPath)
    else if (entry.isFile()) fs.copyFileSync(srcPath, dstPath)
  }
}

function writeOut(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf8')
}

function htmlDoc({ title, description, body, scripts = [] }) {
  const descTag = description ? `\n  <meta name="description" content="${escapeHtml(description)}">` : ''
  const scriptTags = scripts.map((src) => `\n  <script src="${escapeHtml(src)}" defer></script>`).join('')
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">${descTag}
  <title>${escapeHtml(title)}</title>
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <link rel="stylesheet" href="/assets/style.css">${scriptTags}
</head>
<body>
${body}
</body>
</html>
`
}

function renderExternalLinks(site) {
  const items = []
  if (site.links?.github) {
    items.push(
      `<a class="ext-link" href="${escapeHtml(site.links.github)}" target="_blank" rel="noopener">GitHub ↗</a>`,
    )
  }
  if (site.links?.email) {
    items.push(`<a class="ext-link" href="mailto:${escapeHtml(site.links.email)}">${escapeHtml(site.links.email)}</a>`)
  }
  return items.join('\n          ')
}

function renderPortfolioHeader(site) {
  // 동선 분리: 포트폴리오 안에서는 블로그(/blog)나 루트(/) 링크를 두지 않는다.
  return `    <header class="site-head">
      <a class="brand" href="/portfolio/">
        <span class="brand-dot" aria-hidden="true"></span>
        <span>${escapeHtml(site.author)}</span>
        <span class="head-note">/ portfolio</span>
      </a>
      <nav class="head-meta" aria-label="외부 링크">
        ${renderExternalLinks(site)}
      </nav>
    </header>`
}

function renderBlogHeader(site) {
  // 동선 분리: 블로그 안에서는 포트폴리오(/portfolio/)나 /home 링크를 두지 않는다.
  return `    <header class="site-head">
      <a class="brand" href="/">
        <span class="brand-dot" aria-hidden="true"></span>
        <span>${escapeHtml(site.blog.brandName)}</span>
      </a>
      <nav class="head-meta" aria-label="블로그 메뉴">
        <a href="/">글 목록</a>
        <a class="rss-badge" href="/rss.xml">RSS</a>
      </nav>
    </header>`
}

function renderHubPage(site) {
  const brandTag = site.hub.headline
    ? `<div class="brand">
            <span class="brand-dot" aria-hidden="true"></span>
            <span>${escapeHtml(site.author)} · ${escapeHtml(site.authorEn)}</span>
          </div>`
    : `<h1 class="brand hub-brand">
            <span class="brand-dot" aria-hidden="true"></span>
            <span>${escapeHtml(site.author)} · ${escapeHtml(site.authorEn)}</span>
          </h1>`
  const headlineHtml = site.hub.headline ? `\n          <h1>${escapeHtml(site.hub.headline)}</h1>` : ''
  const subtextHtml = site.hub.subtext ? `\n        <p class="hub-sub">${escapeHtml(site.hub.subtext)}</p>` : ''
  const pfDescHtml = site.hub.portfolioDesc
    ? `\n            <span class="door-desc">${escapeHtml(site.hub.portfolioDesc)}</span>`
    : ''
  const blogDescHtml = site.hub.blogDesc
    ? `\n            <span class="door-desc">${escapeHtml(site.hub.blogDesc)}</span>`
    : ''

  const body = `  <div class="shell shell-hub">
    <div class="hub-wrap">
      <header class="hub-top">
        <div>
          ${brandTag}${headlineHtml}
        </div>${subtextHtml}
      </header>

      <nav class="hub-doors" aria-label="사이트 입구">
        <a class="door" href="/portfolio/">
          <div>
            <span class="door-num">01 / PORTFOLIO</span>
            <span class="door-title">Portfolio</span>${pfDescHtml}
          </div>
          <span class="door-go">/portfolio/ →</span>
        </a>

        <a class="door" href="/blog">
          <div>
            <span class="door-num">02 / BLOG</span>
            <span class="door-title">Blog</span>${blogDescHtml}
          </div>
          <span class="door-go">/blog →</span>
        </a>
      </nav>

      <footer class="site-foot">
        <div class="foot-links">
          ${renderExternalLinks(site)}
        </div>
        <span>${escapeHtml(site.copyright)}</span>
      </footer>
    </div>
  </div>`

  return htmlDoc({
    title: site.hub.title,
    description: site.hub.subtext || `${site.author} (${site.authorEn})`,
    body,
  })
}

function parseOrder(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return Number.POSITIVE_INFINITY
  const n = Number(text)
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY
}

/**
 * 개발 기간 문자열(예: "2026.11 - 2027.01", "2026-03 ~ 2026-06", "2026.12 - 현재", "2026")에서
 * 시작·끝 연·월(YYYYMM)을 추출한다. 진행 중인 항목은 최상단(999912)으로 둔다.
 */
function parsePeriod(raw) {
  const text = String(raw ?? '').trim()
  const points = []
  for (const m of text.matchAll(/\b((?:19|20)\d{2})(?:[./-](1[0-2]|0?[1-9])(?![0-9]))?/g)) {
    const year = Number(m[1])
    const month = m[2] ? Number(m[2]) : 0
    points.push(year * 100 + month)
  }
  const ongoing = /(현재|진행\s*중|present|ongoing|[-~]\s*$)/i.test(text)
  const start = points[0] ?? 0
  const end = ongoing ? 999912 : (points[points.length - 1] ?? 0)
  return { start, end }
}

function sortProjects(list) {
  return [...list].sort((a, b) => {
    const oa = parseOrder(a.meta.order)
    const ob = parseOrder(b.meta.order)
    if (oa !== ob) return oa - ob

    const pa = parsePeriod(a.meta.year)
    const pb = parsePeriod(b.meta.year)
    if (pa.end !== pb.end) return pb.end - pa.end
    if (pa.start !== pb.start) return pb.start - pa.start
    return String(a.meta.title || a.slug).localeCompare(String(b.meta.title || b.slug), 'ko')
  })
}

function splitTags(raw) {
  return String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function renderPortfolioPage(site, securityProjects, sideProjects) {
  const indexHtml =
    securityProjects.length === 0
      ? `<p class="muted" style="margin:0;font-size:12.5px">등록 시 자동 생성</p>`
      : `<ul>\n${securityProjects
          .map((p, i) => {
            const no = String(i + 1).padStart(2, '0')
            const shortTitle = escapeHtml(p.meta.shortTitle || p.meta.title || p.slug)
            return `            <li><a href="#proj-${escapeHtml(p.slug)}"><span class="mono">${no}</span><span>${shortTitle}</span></a></li>`
          })
          .join('\n')}\n          </ul>`

  const mainHtml =
    securityProjects.length === 0
      ? `        <div class="empty-box">
          <strong>${escapeHtml(site.portfolio.securityEmptyTitle)}</strong>
          ${escapeHtml(site.portfolio.securityEmptyDesc)}
        </div>`
      : `        <div class="sec-list">
${securityProjects
  .map((p, i) => {
    const no = String(i + 1).padStart(2, '0')
    const tags = splitTags(p.meta.tags)
    const detailHref = `/portfolio/${p.slug}/`
    const specs = [
      ['분야', p.meta.specRole],
      ['구성', p.meta.specStack],
      ['검증', p.meta.specVerify],
    ].filter(([, v]) => v)

    const specBlock =
      specs.length > 0
        ? `            <div class="artifact">
              <div class="artifact-cap"><span>PROJECT SPEC</span><span>SECURITY</span></div>
              <dl class="mini-spec">
${specs.map(([k, v]) => `                <div class="mini-spec-row"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('\n')}
              </dl>
            </div>`
        : ''

    const actions = [`<a class="btn btn-solid" href="${detailHref}">상세 보기 →</a>`]
    const svcUrl = safeUrl(p.meta.serviceUrl)
    if (svcUrl) {
      const ext = /^https?:\/\//i.test(svcUrl) ? ' target="_blank" rel="noopener"' : ''
      actions.push(`<a class="btn" href="${escapeHtml(svcUrl)}"${ext}>${escapeHtml(p.meta.serviceLabel || '서비스 바로가기')} ↗</a>`)
    }
    const relUrl = safeUrl(p.meta.releaseUrl)
    if (relUrl) {
      const ext = /^https?:\/\//i.test(relUrl) ? ' target="_blank" rel="noopener"' : ''
      actions.push(`<a class="btn" href="${escapeHtml(relUrl)}"${ext}>${escapeHtml(p.meta.releaseLabel || '릴리즈 다운로드')} ↓</a>`)
    }
    const pUrl = safeUrl(p.meta.primaryLinkUrl)
    if (pUrl && p.meta.primaryLinkLabel) {
      const ext = /^https?:\/\//i.test(pUrl) ? ' target="_blank" rel="noopener"' : ''
      actions.push(`<a class="btn" href="${escapeHtml(pUrl)}"${ext}>${escapeHtml(p.meta.primaryLinkLabel)} ↗</a>`)
    }
    const sUrl = safeUrl(p.meta.secondaryLinkUrl)
    if (sUrl && p.meta.secondaryLinkLabel) {
      const ext = /^https?:\/\//i.test(sUrl) ? ' target="_blank" rel="noopener"' : ''
      actions.push(`<a class="ext-link" href="${escapeHtml(sUrl)}"${ext}>${escapeHtml(p.meta.secondaryLinkLabel)} ↗</a>`)
    }
    const rUrl = safeUrl(p.meta.repoUrl)
    if (rUrl) {
      actions.push(`<a class="ext-link" href="${escapeHtml(rUrl)}" target="_blank" rel="noopener">GitHub ↗</a>`)
    }

    return `          <article class="sec-item" id="proj-${escapeHtml(p.slug)}">
            <div class="sec-head-row">
              <span class="sec-index">${no}${p.meta.year ? ` · ${escapeHtml(p.meta.year)}` : ''}</span>
              <div class="sec-tags">${tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div>
            </div>
            <h2 class="sec-title"><a href="${detailHref}">${escapeHtml(p.meta.title || p.slug)}</a></h2>
            ${p.meta.summary ? `<p class="sec-summary">${escapeHtml(p.meta.summary)}</p>` : ''}
${specBlock}
            <div class="sec-actions">${actions.join(' ')}</div>
          </article>`
  })
  .join('\n')}
        </div>`

  const sideHtml =
    sideProjects.length === 0
      ? `        <div class="empty-side">${escapeHtml(site.portfolio.sideEmptyDesc)}</div>`
      : `        <ul class="side-list">
${sideProjects
  .map((p) => {
    const extUrl = safeUrl(p.meta.externalUrl)
    const href = extUrl || `/portfolio/${p.slug}/`
    const extAttr = extUrl && /^https?:\/\//i.test(extUrl) ? ' target="_blank" rel="noopener"' : ''
    const suffix = extUrl ? ' ↗' : ''
    return `          <li class="side-item">
            <a href="${escapeHtml(href)}"${extAttr}>
              ${p.meta.year ? `<span class="side-year">${escapeHtml(p.meta.year)}</span>` : ''}
              <span class="side-name">${escapeHtml(p.meta.title || p.slug)}${suffix}</span>
              ${p.meta.summary ? `<span class="side-brief">${escapeHtml(p.meta.summary)}</span>` : ''}
            </a>
          </li>`
  })
  .join('\n')}
        </ul>`

  const heroHtml =
    site.portfolio.headline || site.portfolio.subtext
      ? `\n    <section class="pf-hero">
      ${site.portfolio.headline ? `<h1>${escapeHtml(site.portfolio.headline)}</h1>` : ''}
      ${site.portfolio.subtext ? `<p>${escapeHtml(site.portfolio.subtext)}</p>` : ''}
    </section>\n`
      : ''

  const sideDescHtml = site.portfolio.sideDesc
    ? `\n        <p class="side-desc">${escapeHtml(site.portfolio.sideDesc)}</p>`
    : ''

  const body = `  <div class="shell">
${renderPortfolioHeader(site)}
${heroHtml}
    <div class="tri-grid">
      <nav class="tri-index" aria-label="프로젝트 빠른 이동">
        <div class="tri-index-title">Index</div>
        ${indexHtml}
      </nav>

      <main>
        <div class="section-bar">
          <span class="section-kicker">${escapeHtml(site.portfolio.securityHeading)}</span>
          <span class="section-count">${securityProjects.length}건 · ${escapeHtml(site.portfolio.securitySub)}</span>
        </div>
${mainHtml}
      </main>

      <aside class="side-section" aria-labelledby="side-heading">
        <div class="side-head">
          <span class="side-kicker" id="side-heading">${escapeHtml(site.portfolio.sideHeading)}</span>
          <span class="section-count">${sideProjects.length}</span>
        </div>${sideDescHtml}
${sideHtml}
      </aside>
    </div>

    <footer class="site-foot">
      <span>${escapeHtml(site.copyright)}</span>
      <div class="foot-links">
        ${renderExternalLinks(site)}
      </div>
    </footer>
  </div>`

  return htmlDoc({
    title: site.portfolio.title,
    description: site.portfolio.subtext,
    body,
  })
}

function renderProjectDetailPage(site, project, indexLabel) {
  const isSide = project.meta.category === 'side'
  const categoryLabel = isSide ? 'SIDE / LAB' : 'SECURITY'
  const ctas = []
  let hasSolid = false
  const pushCta = (href, label, arrow, preferSolid = false) => {
    const safe = safeUrl(href)
    if (!safe) return
    const ext = /^https?:\/\//i.test(safe) ? ' target="_blank" rel="noopener"' : ''
    const cls = preferSolid && !hasSolid ? 'btn btn-solid' : 'btn'
    if (cls.includes('btn-solid')) hasSolid = true
    ctas.push(`<a class="${cls}" href="${escapeHtml(safe)}"${ext}>${escapeHtml(label)} ${arrow}</a>`)
  }

  if (project.meta.serviceUrl) {
    pushCta(project.meta.serviceUrl, project.meta.serviceLabel || '서비스 바로가기', '↗', true)
  }
  if (project.meta.primaryLinkUrl && project.meta.primaryLinkLabel) {
    pushCta(project.meta.primaryLinkUrl, project.meta.primaryLinkLabel, '↗', true)
  }
  if (project.meta.releaseUrl) {
    pushCta(project.meta.releaseUrl, project.meta.releaseLabel || '릴리즈 다운로드', '↓', true)
  }
  if (project.meta.secondaryLinkUrl && project.meta.secondaryLinkLabel) {
    pushCta(project.meta.secondaryLinkUrl, project.meta.secondaryLinkLabel, '↗', false)
  }
  if (project.meta.repoUrl) {
    pushCta(project.meta.repoUrl, 'GitHub', '↗', false)
  }

  const tocHtml =
    project.toc.length === 0
      ? `<p class="muted" style="margin:0;font-size:12.5px">단일 문서</p>`
      : `<ul>\n${project.toc
          .map(
            (h, i) =>
              `          <li><a href="#${h.id}"><span class="mono">${String(i + 1).padStart(2, '0')}</span><span>${escapeHtml(h.text)}</span></a></li>`,
          )
          .join('\n')}\n        </ul>`

  const specRows = [
    ['분류', project.meta.specRole || (isSide ? 'Side / Lab' : '정보보안')],
    ['기간', project.meta.year],
    ['구성 기술', project.meta.specStack || project.meta.tags],
    ['검증 방식', project.meta.specVerify],
  ].filter(([, v]) => v)

  const factBox =
    project.meta.factReal || project.meta.factSample
      ? `        <div class="fact-box">
          <strong>${escapeHtml(project.meta.factTitle || '공개 결과 안내')}</strong>
          <ul class="fact-list">
            ${project.meta.factReal ? `<li><strong>진짜</strong>: ${escapeHtml(project.meta.factReal)}</li>` : ''}
            ${project.meta.factSample ? `<li><strong>예시</strong>: ${escapeHtml(project.meta.factSample)}</li>` : ''}
          </ul>
        </div>`
      : ''

  const body = `  <div class="shell">
${renderPortfolioHeader(site)}

    <a class="back-link" href="/portfolio/">← 프로젝트 목록으로</a>

    <header class="detail-banner">
      <div>
        <span class="sec-index">${escapeHtml(indexLabel)} · ${categoryLabel}${project.meta.year ? ` · ${escapeHtml(project.meta.year)}` : ''}</span>
        <h1>${escapeHtml(project.meta.title || project.slug)}</h1>
        ${project.meta.summary ? `<p class="detail-lead">${escapeHtml(project.meta.summary)}</p>` : ''}
      </div>
      ${ctas.length > 0 ? `<div class="detail-cta">${ctas.join(' ')}</div>` : ''}
    </header>

    <div class="tri-grid tri-grid-detail">
      <nav class="tri-index" aria-label="문서 목차">
        <div class="tri-index-title">Contents</div>
        ${tocHtml}
      </nav>

      <main class="prose detail-main">
${project.html}
      </main>

      <aside class="detail-aside">
        <div class="spec-card">
          <h3>Project Spec</h3>
          <dl class="spec-dl">
${specRows.map(([k, v]) => `            <div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('\n')}
          </dl>
        </div>
${factBox}
      </aside>
    </div>

    <footer class="site-foot">
      <a class="back-link" style="margin:0" href="/portfolio/">← 프로젝트 목록으로</a>
      <div class="foot-links">
        ${renderExternalLinks(site)}
        <span>${escapeHtml(site.copyright)}</span>
      </div>
    </footer>
  </div>`

  return htmlDoc({
    title: `${project.meta.title || project.slug} - ${site.portfolio.title}`,
    description: project.meta.summary || site.portfolio.subtext,
    body,
  })
}

function renderBlogListPage(site, posts) {
  const topicCounts = new Map()
  for (const post of posts) {
    const topic = post.meta.topic || 'Note'
    topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1)
  }

  const topicsHtml =
    posts.length === 0
      ? `<p class="muted" style="margin:0;font-size:12.5px">글을 추가하면 주제가 자동으로 모입니다.</p>`
      : `<ul class="aside-list">
          <li>
            <button type="button" class="active" data-topic-filter="ALL" aria-pressed="true">
              <span>전체</span><span class="mono">${posts.length}</span>
            </button>
          </li>
${[...topicCounts.entries()]
  .map(
    ([topic, count]) => `          <li>
            <button type="button" data-topic-filter="${escapeHtml(topic)}" aria-pressed="false">
              <span>${escapeHtml(topic)}</span><span class="mono">${count}</span>
            </button>
          </li>`,
  )
  .join('\n')}
        </ul>`

  const listHtml =
    posts.length === 0
      ? `        <div class="empty-box">
          <strong>${escapeHtml(site.blog.emptyTitle)}</strong>
          ${escapeHtml(site.blog.emptyDesc)}
        </div>`
      : `        <ul class="post-list">
${posts
  .map((p) => {
    const topic = p.meta.topic || 'Note'
    return `          <li class="post-row" data-post-topic="${escapeHtml(topic)}">
            <a href="/posts/${escapeHtml(p.slug)}/">
              <span class="post-date">${escapeHtml(p.meta.date || '')}</span>
              <span>
                <span class="post-title">${escapeHtml(p.meta.title || p.slug)}</span>
                ${p.meta.excerpt ? `<span class="post-excerpt">${escapeHtml(p.meta.excerpt)}</span>` : ''}
              </span>
              <span class="post-tag">${escapeHtml(topic)}</span>
            </a>
          </li>`
  })
  .join('\n')}
        </ul>
        <div id="topic-empty" class="empty-box" hidden>
          <strong>해당 주제의 글이 없습니다.</strong>
          좌측에서 전체를 선택해 모든 글을 확인해 보세요.
        </div>`

  const body = `  <div class="shell">
${renderBlogHeader(site)}

    <div class="blog-list-grid">
      <aside class="blog-topics" aria-label="주제별 필터">
        <div class="side-kicker" style="margin-bottom:12px">Topics</div>
        ${topicsHtml}
      </aside>

      <main>
        <section class="blog-head-intro">
          <h1>${escapeHtml(site.blog.heading)}</h1>${site.blog.subtext ? `\n          <p>${escapeHtml(site.blog.subtext)}</p>` : ''}
        </section>
${listHtml}
      </main>
    </div>

    <footer class="site-foot">
      <span>${escapeHtml(site.copyright)}</span>
      <div class="foot-links">
        ${renderExternalLinks(site)}
      </div>
    </footer>
  </div>`

  return htmlDoc({
    title: site.blog.title,
    description: site.blog.subtext,
    body,
    scripts: posts.length > 0 ? ['/assets/blog.js'] : [],
  })
}

function renderBlogPostPage(site, post) {
  const topic = post.meta.topic || 'Note'
  const tocHtml =
    post.toc.length === 0
      ? `<p class="muted" style="margin:0;font-size:12.5px">목차 없음</p>`
      : `<ul class="aside-list">
${post.toc.map((h) => `          <li><a href="#${h.id}"><span>${escapeHtml(h.text)}</span></a></li>`).join('\n')}
        </ul>`

  const body = `  <div class="shell">
${renderBlogHeader(site)}

    <div class="tri-grid">
      <aside class="tri-index" aria-label="글 정보">
        <div class="tri-index-title">Metadata</div>
        <dl class="spec-dl">
          <div>
            <dt>작성일</dt>
            <dd class="mono">${escapeHtml(post.meta.date || '-')}</dd>
          </div>
          <div>
            <dt>주제</dt>
            <dd>${escapeHtml(topic)}</dd>
          </div>
        </dl>
      </aside>

      <article>
        <a class="back-link" href="/">← 글 목록으로</a>

        <header class="article-head">
          <div class="article-meta">
            <span>${escapeHtml(post.meta.date || '')}</span>
            <span>·</span>
            <span>${escapeHtml(topic)}</span>
          </div>
          <h1>${escapeHtml(post.meta.title || post.slug)}</h1>
        </header>

        <div class="prose">
${post.html}
        </div>
      </article>

      <aside class="blog-toc" aria-label="글 목차">
        <div class="side-kicker" style="margin-bottom:12px">On This Page</div>
        ${tocHtml}
      </aside>
    </div>

    <footer class="site-foot">
      <a class="back-link" style="margin:0" href="/">← 글 목록으로</a>
      <div class="foot-links">
        ${renderExternalLinks(site)}
        <span>${escapeHtml(site.copyright)}</span>
      </div>
    </footer>
  </div>`

  return htmlDoc({
    title: `${post.meta.title || post.slug} - ${site.blog.brandName}`,
    description: post.meta.excerpt || site.blog.subtext,
    body,
  })
}

function renderRss(site, posts) {
  const items = posts
    .map((p) => {
      const pubDate = p.meta.date ? new Date(`${p.meta.date}T00:00:00+09:00`).toUTCString() : ''
      return `    <item>
      <title>${escapeXml(p.meta.title || p.slug)}</title>
      <link>/posts/${escapeXml(p.slug)}/</link>
      <guid isPermaLink="false">${escapeXml(p.slug)}</guid>
      ${pubDate ? `<pubDate>${escapeXml(pubDate)}</pubDate>` : ''}
      <category>${escapeXml(p.meta.topic || 'Note')}</category>
      <description>${escapeXml(p.meta.excerpt || '')}</description>
    </item>`
    })
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeXml(site.blog.brandName)}</title>
    <link>/</link>
    <description>${escapeXml(site.blog.rssDescription || site.blog.subtext)}</description>
    <language>ko</language>
${items}
  </channel>
</rss>
`
}

function build() {
  const site = JSON.parse(fs.readFileSync(path.join(SRC, 'site.json'), 'utf8'))
  const drafts = []
  const allProjects = readMarkdownDir(path.join(SRC, 'projects'), PROJECT_KEYS, drafts)
  const securityProjects = sortProjects(allProjects.filter((p) => (p.meta.category || 'security') !== 'side'))
  const sideProjects = sortProjects(allProjects.filter((p) => p.meta.category === 'side'))
  const posts = readMarkdownDir(path.join(SRC, 'posts'), POST_KEYS, drafts).sort((a, b) =>
    String(b.meta.date || '').localeCompare(String(a.meta.date || '')),
  )

  // 1. 출력 폴더 정리 (www/asm/은 절대 건드리지 않음)
  cleanDir(WWW, new Set(['asm']))
  cleanDir(BLOG)

  // 2. 공통 에셋 복제 (www와 blog는 서로 다른 오리진이라 양쪽에 각각 필요)
  const copyCommonAssets = (targetDir) => {
    const assetsDir = path.join(targetDir, 'assets')
    fs.mkdirSync(path.join(assetsDir, 'fonts'), { recursive: true })
    fs.copyFileSync(path.join(SRC, 'assets', 'style.css'), path.join(assetsDir, 'style.css'))
    fs.copyFileSync(path.join(SRC, 'assets', 'favicon.svg'), path.join(assetsDir, 'favicon.svg'))
    fs.copyFileSync(
      path.join(SRC, 'assets', 'fonts', 'PretendardVariable.woff2'),
      path.join(assetsDir, 'fonts', 'PretendardVariable.woff2'),
    )
  }
  copyCommonAssets(WWW)
  copyCommonAssets(BLOG)
  fs.copyFileSync(path.join(SRC, 'assets', 'blog.js'), path.join(BLOG, 'assets', 'blog.js'))

  // 선택 미디어 폴더 (이미지를 추가할 때 자동 복사)
  copyDirRecursive(path.join(SRC, 'media', 'www'), path.join(WWW, 'assets', 'media'))
  copyDirRecursive(path.join(SRC, 'media', 'blog'), path.join(BLOG, 'assets', 'media'))

  // 3. www/ 생성 (입구, 포트폴리오, 프로젝트 상세)
  writeOut(path.join(WWW, 'index.html'), renderHubPage(site))
  writeOut(path.join(WWW, 'portfolio', 'index.html'), renderPortfolioPage(site, securityProjects, sideProjects))

  securityProjects.forEach((p, idx) => {
    const label = String(idx + 1).padStart(2, '0')
    writeOut(path.join(WWW, 'portfolio', p.slug, 'index.html'), renderProjectDetailPage(site, p, label))
  })
  sideProjects.forEach((p, idx) => {
    if (safeUrl(p.meta.externalUrl)) return
    const label = `S${String(idx + 1).padStart(2, '0')}`
    writeOut(path.join(WWW, 'portfolio', p.slug, 'index.html'), renderProjectDetailPage(site, p, label))
  })

  // 4. blog/ 생성 (목록, 글 상세, RSS)
  writeOut(path.join(BLOG, 'index.html'), renderBlogListPage(site, posts))
  for (const post of posts) {
    writeOut(path.join(BLOG, 'posts', post.slug, 'index.html'), renderBlogPostPage(site, post))
  }
  writeOut(path.join(BLOG, 'rss.xml'), renderRss(site, posts))

  console.log(
    `빌드 완료: 보안 프로젝트 ${securityProjects.length}건, 취미 프로젝트 ${sideProjects.length}건, 블로그 글 ${posts.length}건`,
  )
  if (drafts.length > 0) console.log(`초안이라 뺀 파일: ${drafts.join(', ')}`)
}

build()
