/**
 * 로컬 미리보기(127.0.0.1) 전용 웹 편집기.
 * - scripts/preview.mjs가 로컬 응답에만 주입하며 www/, blog/ 배포 파일에는 절대 포함되지 않는다.
 */
(() => {
  const OPEN_KEY = 'le:open'
  const MSG_KEY = 'le:msg'
  const SCROLL_KEY = 'le:scroll'
  const WIDTH_KEY = 'le:width'

  function applySavedWidth() {
    const saved = Number(localStorage.getItem(WIDTH_KEY))
    if (Number.isFinite(saved) && saved >= 440 && saved <= 1400) {
      document.documentElement.style.setProperty('--le-width', `${saved}px`)
    }
  }
  applySavedWidth()

  let doc = null
  let dirty = false
  let drawer = null
  let fab = null
  let statusEl = null
  let saveBtn = null
  let bodyArea = null
  let fieldInputs = new Map()

  function setStatus(kind, text) {
    if (!statusEl) return
    if (!text) {
      statusEl.hidden = true
      statusEl.textContent = ''
      return
    }
    statusEl.hidden = false
    statusEl.className = `le-status ${kind}`
    statusEl.textContent = text
  }

  function markDirty() {
    dirty = true
    if (saveBtn) saveBtn.textContent = '저장 * (⌘S)'
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v
      else if (k === 'text') node.textContent = v
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v)
      else if (v !== undefined && v !== null) node.setAttribute(k, String(v))
    }
    for (const child of children) {
      if (typeof child === 'string') node.appendChild(document.createTextNode(child))
      else if (child) node.appendChild(child)
    }
    return node
  }

  function makeInputField(key, label, value, opts = {}) {
    const id = `le-f-${key.replace(/[^a-z0-9]/gi, '-')}`
    let control
    if (opts.type === 'select') {
      control = el('select', { id })
      for (const [optVal, optLabel] of opts.options) {
        const option = el('option', { value: optVal, text: optLabel })
        if (String(value ?? '') === String(optVal)) option.selected = true
        control.appendChild(option)
      }
    } else if (opts.type === 'textarea') {
      control = el('textarea', {
        id,
        class: opts.mono ? 'le-md' : '',
        rows: opts.rows || 3,
        placeholder: opts.placeholder || '',
      })
      control.value = value ?? ''
    } else {
      control = el('input', {
        id,
        type: 'text',
        value: value ?? '',
        placeholder: opts.placeholder || '',
      })
    }

    control.addEventListener('input', markDirty)
    control.addEventListener('change', markDirty)
    fieldInputs.set(key, control)

    return el('div', { class: 'le-field' }, [el('label', { for: id, text: label }), control])
  }

  function buildProjectForm(meta, body) {
    const frag = document.createDocumentFragment()

    const secBasic = el('div', { class: 'le-section' }, [
      el('h3', { class: 'le-section-title', text: '기본 정보' }),
      makeInputField('title', '프로젝트 제목', meta.title || ''),
      el('div', { class: 'le-grid-2' }, [
        makeInputField('category', '분류', meta.category || 'security', {
          type: 'select',
          options: [
            ['security', 'security (정보보안 메인)'],
            ['side', 'side (우측 Side / Lab)'],
          ],
        }),
        makeInputField('year', '개발 기간 (예: 2026.11 - 2027.01)', meta.year || '', {
          placeholder: '2026.11 - 2027.01 또는 2026.12 - 현재',
        }),
      ]),
      el('div', { class: 'le-grid-2' }, [
        makeInputField('tags', '태그 (쉼표 구분)', meta.tags || ''),
        makeInputField('order', '순서 고정 (비우면 기간 최신순)', meta.order || '', {
          placeholder: '비워 두면 자동 정렬',
        }),
      ]),
      makeInputField('summary', '한 줄 요약', meta.summary || '', { type: 'textarea', rows: 2 }),
    ])

    const secLinks = el('div', { class: 'le-section' }, [
      el('h3', { class: 'le-section-title', text: '제목 오른쪽 링크 버튼 (서비스 · 릴리즈 · GitHub)' }),
      el('div', { class: 'le-grid-2' }, [
        makeInputField('serviceUrl', '서비스 URL', meta.serviceUrl || '', { placeholder: 'https://... 또는 /asm/' }),
        makeInputField('serviceLabel', '서비스 버튼 글자 (선택)', meta.serviceLabel || '', {
          placeholder: '기본: 서비스 바로가기',
        }),
      ]),
      el('div', { class: 'le-grid-2' }, [
        makeInputField('releaseUrl', '릴리즈 / 다운로드 URL', meta.releaseUrl || '', {
          placeholder: 'https://github.com/.../releases',
        }),
        makeInputField('releaseLabel', '릴리즈 버튼 글자 (선택)', meta.releaseLabel || '', {
          placeholder: '기본: 릴리즈 다운로드',
        }),
      ]),
      makeInputField('repoUrl', 'GitHub 저장소 URL', meta.repoUrl || '', {
        placeholder: 'https://github.com/...',
      }),
    ])

    const extraDetails = el('details', { class: 'le-details' }, [
      el('summary', { text: '스펙 카드 · 추가 링크 · 초안 설정' }),
      el('div', { class: 'le-details-body' }, [
        makeInputField('specRole', '분류 표기 (specRole)', meta.specRole || ''),
        makeInputField('specStack', '구성 기술 (specStack)', meta.specStack || ''),
        makeInputField('specVerify', '검증 방식 (specVerify)', meta.specVerify || ''),
        el('div', { class: 'le-grid-2' }, [
          makeInputField('shortTitle', '좌측 인덱스 짧은 이름', meta.shortTitle || ''),
          makeInputField('externalUrl', '외부 바로이동 URL (Side용)', meta.externalUrl || ''),
        ]),
        el('div', { class: 'le-grid-2' }, [
          makeInputField('primaryLinkLabel', '추가 링크 1 글자', meta.primaryLinkLabel || ''),
          makeInputField('primaryLinkUrl', '추가 링크 1 URL', meta.primaryLinkUrl || ''),
        ]),
        el('div', { class: 'le-grid-2' }, [
          makeInputField('secondaryLinkLabel', '추가 링크 2 글자', meta.secondaryLinkLabel || ''),
          makeInputField('secondaryLinkUrl', '추가 링크 2 URL', meta.secondaryLinkUrl || ''),
        ]),
        makeInputField('factTitle', '안내 박스 제목 (factTitle)', meta.factTitle || ''),
        makeInputField('factReal', '안내 박스 진짜 항목 (factReal)', meta.factReal || ''),
        makeInputField('factSample', '안내 박스 예시 항목 (factSample)', meta.factSample || ''),
        makeInputField('draft', '공개 여부 (draft)', meta.draft || 'false', {
          type: 'select',
          options: [
            ['false', '공개 (false)'],
            ['true', '초안 숨김 (true)'],
          ],
        }),
      ]),
    ])

    const bodyField = makeInputField('__body', '본문 (Markdown)', body || '', { type: 'textarea', mono: true })
    bodyArea = fieldInputs.get('__body')
    const secBody = el('div', { class: 'le-section' }, [
      el('h3', { class: 'le-section-title', text: '본문 편집' }),
      el('p', { class: 'le-tip', text: '왼쪽 실제 화면의 제목이나 문단을 클릭하면 해당 위치로 바로 이동합니다.' }),
      bodyField,
    ])

    frag.append(secBasic, secLinks, extraDetails, secBody)
    return frag
  }

  function buildPostForm(meta, body) {
    const frag = document.createDocumentFragment()
    const secBasic = el('div', { class: 'le-section' }, [
      el('h3', { class: 'le-section-title', text: '글 정보' }),
      makeInputField('title', '글 제목', meta.title || ''),
      el('div', { class: 'le-grid-2' }, [
        makeInputField('date', '작성일 (YYYY-MM-DD)', meta.date || ''),
        makeInputField('topic', '주제 (Topics)', meta.topic || ''),
      ]),
      makeInputField('excerpt', '목록 한 줄 요약', meta.excerpt || '', { type: 'textarea', rows: 2 }),
      makeInputField('draft', '공개 여부 (draft)', meta.draft || 'false', {
        type: 'select',
        options: [
          ['false', '공개 (false)'],
          ['true', '초안 숨김 (true)'],
        ],
      }),
    ])

    const bodyField = makeInputField('__body', '본문 (Markdown)', body || '', { type: 'textarea', mono: true })
    bodyArea = fieldInputs.get('__body')
    const secBody = el('div', { class: 'le-section' }, [
      el('h3', { class: 'le-section-title', text: '본문 편집' }),
      el('p', { class: 'le-tip', text: '왼쪽 실제 화면의 제목이나 문단을 클릭하면 해당 위치로 바로 이동합니다.' }),
      bodyField,
    ])

    frag.append(secBasic, secBody)
    return frag
  }

  function buildSiteForm(siteData, section) {
    const frag = document.createDocumentFragment()
    const secCommon = el('div', { class: 'le-section' }, [
      el('h3', { class: 'le-section-title', text: '공통 정보 (site.json)' }),
      el('div', { class: 'le-grid-2' }, [
        makeInputField('author', '이름 (한글)', siteData.author || ''),
        makeInputField('authorEn', '이름 (영문)', siteData.authorEn || ''),
      ]),
      el('div', { class: 'le-grid-2' }, [
        makeInputField('links.github', 'GitHub URL', siteData.links?.github || ''),
        makeInputField('links.email', '이메일', siteData.links?.email || ''),
      ]),
      makeInputField('copyright', '저작권 표기', siteData.copyright || ''),
    ])

    const secPage = el('div', { class: 'le-section' })
    if (section === 'hub') {
      secPage.append(
        el('h3', { class: 'le-section-title', text: '입구 (/) 문구 (비우면 자동 생략)' }),
        makeInputField('hub.title', '브라우저 탭 제목', siteData.hub?.title || ''),
        makeInputField('hub.headline', '메인 제목 (선택)', siteData.hub?.headline || ''),
        makeInputField('hub.subtext', '보조 문구 (선택)', siteData.hub?.subtext || ''),
        makeInputField('hub.portfolioDesc', 'Portfolio 카드 설명 (선택)', siteData.hub?.portfolioDesc || ''),
        makeInputField('hub.blogDesc', 'Blog 카드 설명 (선택)', siteData.hub?.blogDesc || ''),
      )
    } else if (section === 'portfolio') {
      secPage.append(
        el('h3', { class: 'le-section-title', text: '포트폴리오 (/portfolio/) 문구 (비우면 자동 생략)' }),
        makeInputField('portfolio.title', '브라우저 탭 제목', siteData.portfolio?.title || ''),
        makeInputField('portfolio.headline', '대표 제목 (선택)', siteData.portfolio?.headline || ''),
        makeInputField('portfolio.subtext', '보조 문구 (선택)', siteData.portfolio?.subtext || ''),
        el('div', { class: 'le-grid-2' }, [
          makeInputField('portfolio.securityHeading', '메인 섹션 제목', siteData.portfolio?.securityHeading || ''),
          makeInputField('portfolio.securitySub', '메인 섹션 보조 라벨', siteData.portfolio?.securitySub || ''),
        ]),
        el('div', { class: 'le-grid-2' }, [
          makeInputField('portfolio.sideHeading', '우측 섹션 제목', siteData.portfolio?.sideHeading || ''),
          makeInputField('portfolio.sideDesc', '우측 섹션 설명 (선택)', siteData.portfolio?.sideDesc || ''),
        ]),
      )
    } else {
      secPage.append(
        el('h3', { class: 'le-section-title', text: '블로그 (blog/) 문구 (비우면 자동 생략)' }),
        makeInputField('blog.title', '브라우저 탭 제목', siteData.blog?.title || ''),
        makeInputField('blog.brandName', '상단 블로그 이름', siteData.blog?.brandName || ''),
        makeInputField('blog.heading', '목록 제목', siteData.blog?.heading || ''),
        makeInputField('blog.subtext', '목록 보조 문구 (선택)', siteData.blog?.subtext || ''),
      )
    }

    frag.append(secCommon, secPage)
    return frag
  }

  function setNested(obj, dottedKey, value) {
    const parts = dottedKey.split('.')
    let cur = obj
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {}
      cur = cur[parts[i]]
    }
    cur[parts[parts.length - 1]] = value
  }

  async function saveCurrent() {
    if (!doc || !doc.editable) return
    saveBtn.disabled = true
    setStatus('info', '저장하고 다시 빌드하는 중...')

    try {
      const payload = { kind: doc.kind, path: window.location.pathname, version: doc.version }
      if (doc.kind === 'site') {
        const nextSite = structuredClone(doc.siteData)
        for (const [k, input] of fieldInputs.entries()) {
          setNested(nextSite, k, input.value.trim())
        }
        payload.siteData = nextSite
      } else {
        const meta = {}
        for (const [k, input] of fieldInputs.entries()) {
          if (k === '__body') continue
          meta[k] = input.value.trim()
        }
        payload.meta = meta
        payload.body = fieldInputs.get('__body')?.value ?? ''
      }

      const res = await fetch('/__local_api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const result = await res.json()
      if (!res.ok || !result.ok) {
        setStatus('err', result.error || '저장에 실패했습니다.')
        saveBtn.disabled = false
        return
      }

      dirty = false
      if (doc.kind !== 'site' && payload.meta?.draft === 'true') {
        sessionStorage.removeItem(OPEN_KEY)
        window.location.href = doc.kind === 'project' ? '/portfolio/' : '/'
        return
      }
      sessionStorage.setItem(OPEN_KEY, '1')
      sessionStorage.setItem(MSG_KEY, `저장 완료 (${result.file}) - ${result.output}`)
      sessionStorage.setItem(SCROLL_KEY, String(window.scrollY))
      window.location.reload()
    } catch (err) {
      setStatus('err', `요청 실패: ${err.message}`)
      saveBtn.disabled = false
    }
  }

  function closeDrawer() {
    if (dirty && !window.confirm('저장하지 않은 변경이 있습니다. 편집기를 닫을까요?')) return
    sessionStorage.removeItem(OPEN_KEY)
    document.body.classList.remove('le-open')
    if (drawer) drawer.hidden = true
    if (fab) fab.hidden = false
  }

  async function openDrawer(initialMsg = '') {
    if (!drawer) {
      createDrawerShell()
    }
    sessionStorage.setItem(OPEN_KEY, '1')
    document.body.classList.add('le-open')
    drawer.hidden = false
    if (fab) fab.hidden = true

    const bodyEl = drawer.querySelector('.le-body')
    const fileEl = drawer.querySelector('.le-file')
    bodyEl.innerHTML = ''
    fieldInputs = new Map()
    bodyArea = null
    dirty = false
    saveBtn.textContent = '저장 (⌘S)'
    saveBtn.disabled = true
    setStatus('info', '원본 파일을 불러오는 중...')

    try {
      const res = await fetch(`/__local_api/doc?path=${encodeURIComponent(window.location.pathname)}`)
      doc = await res.json()
      if (!doc.editable) {
        fileEl.textContent = window.location.pathname
        setStatus('info', doc.reason || '이 페이지는 편집할 수 없습니다.')
        return
      }

      fileEl.textContent = doc.file
      saveBtn.disabled = false
      if (doc.kind === 'project') bodyEl.appendChild(buildProjectForm(doc.meta, doc.body))
      else if (doc.kind === 'post') bodyEl.appendChild(buildPostForm(doc.meta, doc.body))
      else if (doc.kind === 'site') bodyEl.appendChild(buildSiteForm(doc.siteData, doc.section))

      if (initialMsg) setStatus('ok', initialMsg)
      else setStatus('', '')
    } catch (err) {
      setStatus('err', `불러오기 실패: ${err.message}`)
    }
  }

  function createDrawerShell() {
    saveBtn = el('button', { type: 'button', class: 'le-btn le-btn-primary', text: '저장 (⌘S)', onclick: saveCurrent })
    const closeBtn = el('button', { type: 'button', class: 'le-btn', text: '닫기', onclick: closeDrawer })
    statusEl = el('p', { class: 'le-status', hidden: '' })

    const resizer = el('div', { class: 'le-resizer', title: '드래그해서 편집기 폭 조절' })
    resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      document.body.classList.add('le-resizing')
      const onMove = (ev) => {
        const next = Math.round(Math.min(Math.max(window.innerWidth - ev.clientX, 440), Math.min(window.innerWidth - 40, 1400)))
        document.documentElement.style.setProperty('--le-width', `${next}px`)
      }
      const onUp = () => {
        document.body.classList.remove('le-resizing')
        const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--le-width'), 10)
        if (Number.isFinite(cur)) localStorage.setItem(WIDTH_KEY, String(cur))
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    })

    drawer = el('aside', { class: 'le-drawer', 'aria-label': '로컬 전용 텍스트 편집기' }, [
      resizer,
      el('div', { class: 'le-head' }, [
        el('div', { class: 'le-head-meta' }, [
          el('span', { class: 'le-badge', text: 'LOCAL ONLY · 배포 미포함' }),
          el('span', { class: 'le-file', text: '' }),
        ]),
        el('div', { class: 'le-head-actions' }, [saveBtn, closeBtn]),
      ]),
      statusEl,
      el('div', { class: 'le-body' }),
    ])
    document.body.appendChild(drawer)
  }

  // 왼쪽 실제 화면의 제목·문단을 클릭하면 편집기의 해당 위치로 점프
  document.addEventListener('click', (e) => {
    if (!document.body.classList.contains('le-open')) return
    if (drawer && drawer.contains(e.target)) return
    if (e.target.closest('a, button')) return

    if (e.target.closest('.detail-banner h1, .article-head h1')) {
      fieldInputs.get('title')?.focus()
      return
    }
    if (e.target.closest('.detail-lead')) {
      fieldInputs.get('summary')?.focus()
      return
    }
    const block = e.target.closest('.prose p, .prose h2, .prose h3, .prose li, .prose blockquote')
    if (block && bodyArea) {
      const sample = block.textContent.trim().replace(/\s+/g, ' ').slice(0, 24)
      if (!sample) return
      const idx = bodyArea.value.indexOf(sample)
      if (idx !== -1) {
        bodyArea.focus()
        bodyArea.setSelectionRange(idx, Math.min(idx + sample.length, bodyArea.value.length))
        // 대략적인 줄 위치로 스크롤
        const lineNo = bodyArea.value.slice(0, idx).split('\n').length
        const lineHeight = 21.45
        bodyArea.scrollTop = Math.max(0, (lineNo - 4) * lineHeight)
      }
    }
  })

  // Cmd+S / Ctrl+S 저장 및 Esc 닫기
  document.addEventListener('keydown', (e) => {
    if (!document.body.classList.contains('le-open')) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (!saveBtn?.disabled) saveCurrent()
    } else if (e.key === 'Escape') {
      closeDrawer()
    }
  })

  window.addEventListener('beforeunload', (e) => {
    if (dirty) {
      e.preventDefault()
      e.returnValue = ''
    }
  })

  fab = el('button', { type: 'button', class: 'le-fab', onclick: () => openDrawer() }, [
    el('span', { class: 'le-fab-dot', 'aria-hidden': 'true' }),
    '로컬 편집',
  ])
  document.body.appendChild(fab)

  // 저장 직후 새로고침 시 편집기와 스크롤 위치 복원
  const savedScroll = sessionStorage.getItem(SCROLL_KEY)
  if (savedScroll !== null) {
    sessionStorage.removeItem(SCROLL_KEY)
    window.scrollTo(0, Number(savedScroll) || 0)
  }
  if (sessionStorage.getItem(OPEN_KEY) === '1') {
    const msg = sessionStorage.getItem(MSG_KEY) || ''
    sessionStorage.removeItem(MSG_KEY)
    openDrawer(msg)
  }
})()
