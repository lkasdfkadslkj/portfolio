(() => {
  const buttons = Array.from(document.querySelectorAll('[data-topic-filter]'))
  const rows = Array.from(document.querySelectorAll('[data-post-topic]'))
  const emptyNotice = document.getElementById('topic-empty')
  if (buttons.length === 0 || rows.length === 0) return

  function apply(topic) {
    let visible = 0
    for (const row of rows) {
      const show = topic === 'ALL' || row.dataset.postTopic === topic
      row.hidden = !show
      if (show) visible += 1
    }
    for (const btn of buttons) {
      const active = btn.dataset.topicFilter === topic
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-pressed', String(active))
    }
    if (emptyNotice) emptyNotice.hidden = visible > 0
  }

  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const topic = btn.dataset.topicFilter || 'ALL'
      apply(topic)
      const url = new URL(window.location.href)
      if (topic === 'ALL') url.searchParams.delete('topic')
      else url.searchParams.set('topic', topic)
      window.history.replaceState(null, '', url)
    })
  }

  const initial = new URL(window.location.href).searchParams.get('topic')
  if (initial && buttons.some((b) => b.dataset.topicFilter === initial)) {
    apply(initial)
  }
})()
