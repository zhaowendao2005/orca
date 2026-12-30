import { drag } from './browser.mjs'

// Keep the observations next to the PNGs so a failure can be checked without a second run.
function snapshot() {
  const one = (s) => document.querySelector(s),
    all = (s) => [...document.querySelectorAll(s)]
  const text = (e) => e?.innerText.replace(/\s+/g, ' ').trim() || ''
  const read = (s) => text(one(s))
  const box = (s) => one(s)?.getBoundingClientRect()
  const height = (s) => box(s)?.height
  const paths = all('.topo-wires path')
  const selected = box('.topo-row.is-selected')
  const circle = one('.topo-wires circle')
  const lane = (s) => one(`[data-scroll="${s}"]`)
  const segment = (name) => {
    const e = one(`[data-action="children:${name}"]`)
    return e && { disabled: e.disabled, pressed: e.getAttribute('aria-pressed'), text: text(e) }
  }
  const name = one('[data-scroll=l1] .topo-name')
  const css = name && getComputedStyle(name)
  const kpi = one('.kpi-grid')
  return {
    width: innerWidth,
    scale: devicePixelRatio,
    body: one('.topo-body')?.className,
    lanes: all('.lane-head .topo-count').map(text),
    headers: all('.lane-head').map(text),
    laneWidth: one('.topo-lanes-wrap')?.offsetWidth,
    treeWidth: one('.topo-tree-wrap')?.offsetWidth,
    l1: all('[data-scroll=l1] .topo-row').map(text),
    l2: all('[data-scroll=l2] .topo-row').map(text),
    tree: all('[data-scroll=tree] .topo-row').map((e) => [
      text(e),
      e.style.getPropertyValue('--indent') || '0'
    ]),
    scroll: lane('l1')?.scrollTop,
    columns: ['l1', 'l2'].map((s) => [lane(s)?.clientHeight, lane(s)?.scrollHeight]),
    cardHeight: height('.topo-card'),
    bodyHeight: height('.topo-body'),
    aria: one('.topo-resize-handle')?.getAttribute('aria-valuenow'),
    collapsed: !!one('.topo-head.is-collapsed'),
    headHeight: height('.topo-head'),
    count: read('.topo-head .topo-count'),
    wires: paths.map((p) => p.getAttribute('d')),
    wireClasses: paths.map((p) => p.getAttribute('class')),
    bounds: paths.every((p) => {
      const b = p.getBBox()
      return b.y >= 0 && b.y + b.height <= height('.topo-lanes-wrap') + 0.5
    }),
    center: selected && selected.y + selected.height / 2,
    endpoint: circle && box('.topo-wires').top + Number(circle.getAttribute('cy')),
    selected: read('.topo-row.is-selected'),
    crumbs: read('.topo-crumbs'),
    self: segment('self'),
    sub: segment('subtree'),
    kpi: read('.kpi-card'),
    scope: read('.scope-pill'),
    focus: read('.focus-heading strong'),
    origin: read('.request-focus .origin-pill'),
    turns: all('.turns .turn').map((e) => ({
      origin: text(e.querySelector('.origin-pill')),
      turn: text(e.querySelector('.turn-head b')),
      requests: text(e.querySelector('.turn-head small'))
    })),
    filter: one('.lane-head .topo-filter')?.offsetWidth,
    filterValue: one('.lane-head .topo-filter')?.value,
    title: name && {
      full: name.scrollWidth,
      shown: name.clientWidth,
      height: height('[data-scroll=l1] .topo-name'),
      whiteSpace: css.whiteSpace,
      overflow: css.overflow,
      ellipsis: css.textOverflow
    },
    tooltip: one('.topo-tooltip')?.hidden ? '' : read('.topo-tooltip'),
    overflow: Object.fromEntries(
      [
        'html',
        'body',
        '.shell',
        '.content',
        '.topo-card',
        '.topo-head',
        '.topo-body',
        '.kpi-card',
        '.request-focus',
        '.turns',
        '.turn-head'
      ].map((s) => [s, one(s) && [one(s).scrollWidth, one(s).clientWidth]])
    ),
    contentScroll: one('.content').scrollTop,
    grid: kpi && getComputedStyle(kpi).gridTemplateColumns,
    firstTile: box('.kpi-tile')?.width,
    gridWidth: box('.kpi-grid')?.width,
    kpiTop: box('.kpi-card')?.top
  }
}

const contains = (str, ...parts) => parts.every((part) => str.includes(part))
const tree = (s) =>
  ['0', '1', '2', '3', '4'].every((level) => s.tree.some((row) => row[1] === level)) &&
  s.tree.length === 13
const fits = (s) => Object.values(s.overflow).every((pair) => pair && pair[0] <= pair[1])
const normal = (s) => s.bodyHeight === 144 && s.aria === '144' && s.cardHeight === 190

export async function topology(run, open) {
  const measurements = (run.details.measurements = {})
  const expect = (id, pass) => {
    if (!pass) {
      run.issue(id)
    }
  }
  let page
  async function view(width, height) {
    page = await open(width, height)
    await page.locator('.topo-card').waitFor()
    await page
      .locator(width === 700 ? '.topo-wires path' : '.topo-tree-wrap .topo-row')
      .first()
      .waitFor({ state: 'attached' })
  }
  async function record(name, save = true) {
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    )
    const data = await page.evaluate(snapshot)
    measurements[name] = data
    if (save) {
      await run.shot(page, name)
    }
    return data
  }
  const click = (s) => page.locator(s).click()
  const select = (title) =>
    page.locator('.topo-row', { hasText: title }).locator('button.topo-select').click()
  await view(700, 900)
  const a = await record('01-700px-default-lanes')
  expect(
    '01_LANES',
    a.width === 700 &&
      a.body.includes('lanes') &&
      normal(a) &&
      a.lanes.join() === '13,8,4' &&
      a.l1.length === 8 &&
      a.l2.length === 4 &&
      a.headers.every((h, i) => h.startsWith(['L0', 'L1', 'L2+'][i]))
  )
  expect(
    '01_BEZIER',
    a.wires.length > 0 &&
      a.wires.every((d) => /^M.+ C/.test(d)) &&
      ['active', 'included'].every((c) => a.wireClasses.includes(c))
  )
  expect(
    '01_ROOT_KPI',
    a.selected.includes('主代理') &&
      a.scope === '子树 · 13' &&
      contains(a.kpi, '168.6K', '25 次 · 24 轮') &&
      a.focus === '最近请求 #2' &&
      a.origin.includes('主代理')
  )
  expect(
    '01_TURNS',
    a.turns[0]?.origin.includes('主代理') &&
      a.turns[0].turn === '第 21 轮' &&
      a.turns[0].requests === '2 次请求' &&
      new Set(a.turns.filter((t) => t.turn === '第 21 轮' && t.origin).map((t) => t.origin)).size >
        1
  )
  expect(
    '01_DUPLICATES',
    ['#1', '#2'].every((suffix) => a.l1.some((row) => contains(row, '缓存命中率分析', suffix)))
  )
  await click('.topo-toggle-btn')
  const b = await record('02-700px-collapsed')
  expect(
    '02_COMPACT',
    b.collapsed &&
      b.count === '13' &&
      b.cardHeight === 36 &&
      b.headHeight === 34 &&
      !b.body &&
      b.aria === undefined &&
      b.self.text === '本节点' &&
      b.sub.text.includes('子树') &&
      b.sub.pressed === 'true'
  )
  await click('.topo-toggle-btn')
  async function resize(id, name, dy) {
    const handle = page.locator('.topo-resize-handle')
    const before = await record(`${id}-before`, false)
    await drag(page, handle, 0, dy)
    const after = await record(name)
    await handle.dblclick()
    const reset = await record(`${id}-reset`, false)
    expect(
      `${id}_RESIZE`,
      normal(before) &&
        after.bodyHeight === 144 + dy &&
        +after.aria === 144 + dy &&
        after.cardHeight === 190 + dy &&
        normal(reset)
    )
    return after
  }
  const c = await resize('03', '03-700px-resized-tall', 180)
  expect(
    '03_REDRAW',
    c.wires.length > a.wires.length &&
      c.bounds &&
      c.columns.every(([h, scroll]) => h === scroll && h === 290)
  )
  await select('L2 孙代理')
  const d = await record('04-700px-subtree-deep')
  expect(
    '04_DEEP',
    contains(d.selected, 'L2 孙代理', '28.0K') &&
      contains(d.crumbs, '主', '多分支排障', 'L2 孙代理') &&
      contains(d.l2.join(), 'L2 叶子', 'L3 曾孙', 'L4 玄孙')
  )
  expect(
    '04_KPI',
    d.scope === '子树 · 3' &&
      contains(d.kpi, '28.0K', '5 次 · 5 轮', '45%', '0.040 USD') &&
      d.origin.includes('L3 曾孙')
  )
  expect(
    '04_ORIGINS',
    d.turns.length === 5 &&
      ['L3', 'L2', 'L4', 'L3', 'L2'].every((p, i) => d.turns[i].origin.includes(p))
  )
  await click('[data-action="children:self"]')
  const e = await record('05-700px-self-scope')
  expect(
    '05_SELF',
    contains(e.selected, 'L2 孙代理', '12.5K') &&
      e.scope === '本节点' &&
      contains(e.kpi, '12.5K', '2 次 · 2 轮', '0.018 USD') &&
      e.focus === '最近请求 #1' &&
      !e.origin &&
      e.turns.length === 2 &&
      e.turns.every((t) => !t.origin)
  )
  await click('[data-action="children:subtree"]')
  await page.locator('.turns .origin-pill', { hasText: 'L3 曾孙代理' }).first().click()
  const jump = await record('08-pill-jump', false)
  expect('08_JUMP', jump.selected.includes('L3 曾孙') && jump.scope === '子树 · 2')
  await click('.topo-root .topo-select')
  await click('[data-topo=tree]')
  const f = await resize('06', '06-700px-tree-mode', 216)
  expect('06_TREE', f.body.includes('tree') && f.treeWidth > 0 && tree(f))
  await click('[data-topo=lanes]')
  const filter = page.locator('.lane-head .topo-filter')
  await filter.fill('长标题')
  await page.locator('[data-scroll=l1] .topo-row [data-tip]').hover()
  const g = await record('07-700px-filter-and-long-title')
  expect(
    '07_FILTER',
    a.filter &&
      g.filterValue === '长标题' &&
      g.lanes[1] === '1/8' &&
      g.l1.length === 1 &&
      g.l1[0].includes('长标题：排查')
  )
  expect(
    '07_ELLIPSIS',
    g.title.full > g.title.shown &&
      g.title.whiteSpace === 'nowrap' &&
      g.title.overflow === 'hidden' &&
      g.title.ellipsis === 'ellipsis' &&
      g.title.height < 20
  )
  expect(
    '07_TOOLTIP',
    contains(
      g.tooltip,
      'Codex',
      'GPT-5.4',
      '状态未知',
      '长标题',
      '主代理',
      '本节点',
      '22.7K',
      '请求 2',
      '下级 0'
    ) && !/路径[:：]|点击|切换到/.test(g.tooltip)
  )
  await filter.fill('')
  await select('发布前回归检查')
  await page.locator('[data-scroll=l1]').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  const h = await record('08-700px-scroll-and-leaf')
  expect(
    '08_LEAF',
    h.selected.includes('发布前回归检查') &&
      h.scope === '本节点' &&
      h.sub.disabled &&
      h.sub.pressed === 'false' &&
      !h.self.disabled &&
      h.self.pressed === 'true'
  )
  expect(
    '08_ALIGN',
    h.scroll > 0 &&
      h.wires.length > 0 &&
      h.bounds &&
      h.endpoint != null &&
      Math.abs(h.center - h.endpoint) < 0.5
  )
  await page.context().close()
  await view(520, 950)
  const i = await record('09-520px-auto-tree')
  expect(
    '09_AUTO_TREE',
    i.width === 520 &&
      i.body.includes('lanes') &&
      !i.laneWidth &&
      i.treeWidth === 488 &&
      tree(i) &&
      fits(i)
  )
  await page.context().close()
  await view(320, 1100)
  const j = await record('10-320px-narrow-tree')
  expect(
    '10_NARROW',
    j.width === 320 &&
      !j.laneWidth &&
      j.treeWidth === 296 &&
      tree(j) &&
      fits(j) &&
      j.grid.split(' ').length === 2 &&
      Math.abs(j.firstTile - j.gridWidth) < 1 &&
      j.turns.length > 0
  )
  await page.locator('.kpi-card').evaluate((e) => e.scrollIntoView({ block: 'start' }))
  const k = await record('10b-320px-lower-stats-turns')
  expect(
    '10B_LOWER',
    k.contentScroll > j.contentScroll && k.kpiTop < j.kpiTop && k.grid === j.grid && fits(k)
  )
  expect('SHOT_COUNT', run.report.images.length === 11)
}
