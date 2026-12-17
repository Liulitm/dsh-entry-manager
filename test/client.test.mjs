import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const SELF = 'dsh-entry-manager'
const NS = 'dshEntryManager'
const STORAGE_KEY = 'dsh-entry-manager:hidden'

const DEFAULT_SLOTS = [
  'main',
  'sidebar.panellist',
  'sidebar.panellist.actions',
  'sidebar.footer.action',
  'conversation.input.left',
  'conversation.input.right',
  'conversation.input.dock',
  'conversation.input.model.options',
  'settings.section',
  'settings.section.icon',
]

const ALLOWED_CSS_TOKENS = new Set([
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l3',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-base',
  '--dsw-alias-interactive-bg-hover',
  '--dsw-alias-brand-primary',
  '--dsh-frame-top-clearance',
  '--dsw-alias-switch-thumb',
  '--dsw-alias-label-primary-foreground',
  '--dsw-focus-ring-width',
  '--dsw-focus-ring-color',
])

function createDocument() {
  const styles = new Map()
  const head = {
    appendChild(element) {
      element.parentNode = head
      if (element.id) styles.set(element.id, element)
      return element
    },
    removeChild(element) {
      if (element.parentNode === head) element.parentNode = null
      if (element.id && styles.get(element.id) === element) styles.delete(element.id)
      return element
    },
  }
  return {
    head,
    styles,
    elements: new Map(),
    getElementById(id) {
      return styles.get(id) ?? this.elements.get(id) ?? null
    },
    createElement(tag) {
      assert.equal(tag, 'style')
      return {
        id: '',
        dataset: {},
        textContent: '',
        parentNode: null,
        remove() {
          if (this.parentNode) this.parentNode.removeChild(this)
        },
      }
    },
  }
}

function createStorage(initial = {}, options = {}) {
  const data = new Map(Object.entries(initial))
  let failWrites = Boolean(options.failWrites)
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      if (failWrites) throw new Error('storage quota exceeded')
      data.set(key, String(value))
    },
    removeItem(key) {
      data.delete(key)
    },
    setFailWrites(value) {
      failWrites = value
    },
  }
}

const Fragment = Symbol('Fragment')
/** Set only while a settings render is in flight; useState stores into this. */
let renderHooks = null
const ReactMock = {
  Fragment,
  createElement(type, props, ...children) {
    const normalized = { ...(props ?? {}) }
    const flat = []
    const append = (child) => {
      if (Array.isArray(child)) child.forEach(append)
      else if (child !== null && child !== undefined && child !== false && child !== true) flat.push(child)
    }
    children.forEach(append)
    if (flat.length === 1) normalized.children = flat[0]
    else if (flat.length > 1) normalized.children = flat
    return { type, props: normalized }
  },
  useSyncExternalStore(_subscribe, getSnapshot) {
    return getSnapshot()
  },
  useState(initial) {
    assert.ok(renderHooks !== null, 'useState may only be called during a render')
    const hooks = renderHooks
    const index = hooks.cursor++
    if (index >= hooks.states.length) hooks.states.push(initial)
    const setState = (next) => {
      hooks.states[index] = typeof next === 'function' ? next(hooks.states[index]) : next
    }
    return [hooks.states[index], setState]
  },
}

function expand(node) {
  if (Array.isArray(node)) return node.flatMap(expand)
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (typeof node !== 'object') return [node]
  if (node.type === Fragment) return expand(node.props.children)
  if (typeof node.type === 'function') return expand(node.type(node.props))
  return [
    {
      type: node.type,
      props: node.props,
      children: expand(node.props.children),
    },
  ]
}

function walk(node, visit) {
  if (typeof node === 'string' || typeof node === 'number') {
    visit(node)
    return
  }
  if (node === null || node === undefined || typeof node !== 'object') return
  visit(node)
  for (const child of node.children) walk(child, visit)
}

function findAll(root, predicate) {
  const result = []
  walk(root, (node) => {
    if (typeof node === 'object' && node !== null && predicate(node)) result.push(node)
  })
  return result
}

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node || typeof node !== 'object') return ''
  return node.children.map(textOf).join('')
}

function createLocale(initial = 'zh') {
  const dictionaries = new Map()
  const listeners = new Set()
  const locale = {
    active: initial,
    listeners,
    setActive(id) {
      locale.active = id
      for (const listener of [...listeners]) listener()
    },
    register(ns, map) {
      dictionaries.set(ns, map)
      return () => {
        if (dictionaries.get(ns) === map) dictionaries.delete(ns)
      }
    },
    bind(ns) {
      return (key, params) => {
        const table = dictionaries.get(ns)?.[locale.active] ?? dictionaries.get(ns)?.en ?? {}
        let template = table[key] ?? key
        if (params) {
          template = template.replace(/\{(\w+)\}/g, (match, name) =>
            name in params ? String(params[name]) : match,
          )
        }
        return template
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return locale
}

function createSlots() {
  const records = new Map()
  const injects = new Map()
  const record = (slot) => {
    if (!records.has(slot)) {
      records.set(slot, { declared: false, entries: [], listeners: new Set() })
    }
    return records.get(slot)
  }
  const notify = (slot) => {
    for (const listener of [...record(slot).listeners]) listener()
  }

  const slots = {
    records,
    declareSlot(slot) {
      const rec = record(slot)
      if (rec.declared) return
      rec.declared = true
      for (const item of [...(injects.get(slot) ?? [])]) item.start()
    },
    undeclareSlot(slot) {
      const rec = record(slot)
      rec.declared = false
      for (const item of [...(injects.get(slot) ?? [])]) item.stop()
      notify(slot)
    },
    entries(slot) {
      return record(slot).entries
    },
    entriesOfSlot(slot) {
      const rec = record(slot)
      if (!rec.declared) return []
      const winners = new Map()
      for (const entry of rec.entries) {
        const id = entry.options.id ?? entry.options.key
        const priority = entry.options.priority ?? 0
        const current = winners.get(id)
        if (current === undefined || priority < (current.options.priority ?? 0)) {
          winners.set(id, entry)
        }
      }
      return [...winners.values()]
    },
    subscribe(slot, listener) {
      const rec = record(slot)
      rec.listeners.add(listener)
      return () => rec.listeners.delete(listener)
    },
    register(options, component) {
      const rec = record(options.name)
      if (!rec.declared) {
        throw new Error(`slot "${options.name}" is not declared`)
      }
      const priority = options.priority ?? 0
      const id = options.id ?? options.key
      if (id === undefined) throw new Error(`slot "${options.name}" requires options.id or options.key`)
      if (
        rec.entries.some(
          (entry) =>
            (entry.options.id ?? entry.options.key) === id &&
            (entry.options.priority ?? 0) === priority,
        )
      ) {
        throw new Error(`slot "${options.name}" already has an entry with cell "${id}" at priority ${priority}`)
      }
      const entry = {
        options: { ...options, priority },
        component,
        registrant: options.registrant ?? SELF,
        module: SELF,
      }
      rec.entries.push(entry)
      notify(options.name)
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        const index = rec.entries.indexOf(entry)
        if (index >= 0) rec.entries.splice(index, 1)
        notify(options.name)
      }
    },
    inject(slot, callback) {
      const rec = record(slot)
      const item = {
        active: null,
        cancelled: false,
        start() {
          if (item.cancelled || item.active !== null) return
          const cleanup = callback()
          item.active = typeof cleanup === 'function' ? cleanup : () => {}
        },
        stop() {
          if (item.active === null) return
          const cleanup = item.active
          item.active = null
          cleanup()
        },
      }
      if (!injects.has(slot)) injects.set(slot, new Set())
      injects.get(slot).add(item)
      if (rec.declared) item.start()
      return () => {
        item.cancelled = true
        injects.get(slot)?.delete(item)
        item.stop()
      }
    },
    addEntry(slot, options, component = () => null) {
      const rec = record(slot)
      const entry = {
        options: { ...options, priority: options.priority ?? 0 },
        component,
        registrant: options.registrant ?? 'test-plugin',
        module: options.registrant ?? 'test-plugin',
      }
      rec.entries.push(entry)
      notify(slot)
      return () => {
        const index = rec.entries.indexOf(entry)
        if (index >= 0) rec.entries.splice(index, 1)
        notify(slot)
      }
    },
    listenerCount(slot) {
      return record(slot).listeners.size
    },
    totalListeners() {
      let count = 0
      for (const rec of records.values()) count += rec.listeners.size
      return count
    },
  }
  return slots
}

function createGuideRegistry(entries = []) {
  let current = entries
  const listeners = new Set()
  return {
    listeners,
    guide() {
      return current
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setEntries(next) {
      current = next
      for (const listener of [...listeners]) listener()
    },
  }
}

function createHarness(options = {}) {
  const storage = options.storage ?? createStorage()
  const document = options.document ?? createDocument()
  const locale = options.locale ?? createLocale(options.localeId ?? 'zh')
  const slots = options.slots ?? createSlots()
  const declaredSlots = options.declaredSlots ?? DEFAULT_SLOTS
  for (const slot of declaredSlots) slots.declareSlot(slot)

  const panelInfo = { activePanelId: options.activePanelId ?? null, calls: [] }
  const layout = {
    panelInfo,
    selectPanel(id) {
      panelInfo.calls.push(id)
      panelInfo.activePanelId = id
    },
  }

  const effects = []
  const serviceCallbacks = []
  const ctx = {
    slots,
    locale,
    layout,
    effect(factory, label) {
      const cleanup = factory()
      let disposed = false
      const dispose = () => {
        if (disposed) return
        disposed = true
        if (typeof cleanup === 'function') cleanup()
      }
      effects.push({ label, dispose })
      return dispose
    },
    inject(services, callback) {
      assert.deepEqual(Array.from(services), ['sidebarRightTabs'])
      const item = { callback, active: null, disposed: false }
      serviceCallbacks.push(item)
      return {
        dispose() {
          item.disposed = true
          if (item.active !== null) {
            const cleanup = item.active
            item.active = null
            cleanup()
          }
        },
      }
    },
  }

  let captured
  const window = {
    __ModuleLoader__: {
      load(module) {
        captured = module
      },
    },
    localStorage: storage,
  }
  vm.runInNewContext(SOURCE, { window, document, console }, { filename: 'client.js' })
  assert.equal(captured.id, SELF)
  const plugin = captured.factory((name) => {
    assert.equal(name, 'react')
    return ReactMock
  })
  plugin.apply(ctx)

  const harness = {
    storage,
    document,
    locale,
    slots,
    panelInfo,
    effects,
    ctx,
    plugin,
    hookStates: [],
    provideGuide(registry) {
      const injected = { get: (name) => (name === 'sidebarRightTabs' ? registry : undefined) }
      for (const item of serviceCallbacks) {
        if (item.disposed) continue
        const cleanup = item.callback(injected)
        if (typeof cleanup === 'function') item.active = cleanup
      }
      return registry
    },
    renderSettings() {
      const entry = slots.entries('settings.section').find((candidate) => candidate.options.id === SELF)
      assert.ok(entry, 'settings section is registered')
      const injected = entry.options.inject()
      const props = {
        ...injected,
        t: locale.bind(NS),
        usePanelInfo: (selector) => selector({ activePanelId: panelInfo.activePanelId }),
      }
      renderHooks = { states: harness.hookStates, cursor: 0 }
      let nodes
      try {
        nodes = expand(entry.component(props))
      } finally {
        renderHooks = null
      }
      assert.equal(nodes.length, 1, 'the settings page has one root element')
      return nodes[0]
    },
    dispose() {
      for (const item of [...effects].reverse()) item.dispose()
    },
  }
  return harness
}

function styleText(harness, id) {
  return harness.document.getElementById(id)?.textContent ?? ''
}

function pageStyles(harness) {
  return styleText(harness, `${SELF}/page.css`)
}
function panelStyles(harness) {
  return styleText(harness, `${SELF}/panel.css`)
}
const PANEL_UNPIN_CSS = '[class*="panelList"] [class*="panelUnpin"]{display:none!important}'
function guideStyles(harness) {
  return styleText(harness, `${SELF}/guide.css`)
}

function switchFor(root, title) {
  const matches = findAll(
    root,
    (node) => node.type === 'button' && node.props.role === 'switch' && node.props['aria-label'] === title,
  )
  assert.equal(matches.length, 1, `expected one switch titled "${title}", got ${matches.length}`)
  return matches[0]
}

function switchTitles(root) {
  return findAll(root, (node) => node.type === 'button' && node.props.role === 'switch').map(
    (node) => node.props['aria-label'],
  )
}

function groupTitles(root) {
  return findAll(root, (node) => node.props.className === 'dem-groupTitle').map(textOf)
}

function hiddenInStorage(harness) {
  const raw = harness.storage.getItem(STORAGE_KEY)
  return raw === null ? null : JSON.parse(raw)
}

function shadowsIn(harness, slot) {
  return harness.slots
    .entries(slot)
    .filter((entry) => entry.registrant === SELF)
    .map((entry) => ({
      id: entry.options.id,
      priority: entry.options.priority,
      component: entry.component,
    }))
}

function winnerIn(harness, slot, id) {
  return harness.slots.entriesOfSlot(slot).find((entry) => entry.options.id === id)
}

function addSampleEntries(harness, labels = {}) {
  const { slots, locale } = harness
  const label = (key, fallbackZh, fallbackEn) =>
    labels[key] ?? (() => (locale.active === 'zh' ? fallbackZh : fallbackEn))

  slots.addEntry('sidebar.panellist', {
    id: 'plugins',
    order: 0,
    label: label('plugins', '插件', 'Plugins'),
    registrant: 'dsh-market',
  })
  slots.addEntry('sidebar.panellist', {
    id: 'schedules',
    order: 10,
    label: label('schedules', '自动化任务', 'Schedules'),
    registrant: 'Nv',
  })
  slots.addEntry('sidebar.panellist.actions', {
    id: 'entry-customization',
    order: 0,
    registrant: 'Nv',
  })

  slots.addEntry('sidebar.footer.action', {
    id: 'cordis-panel',
    order: 0,
    label: label('cordis-panel', 'Cordis 面板', 'Cordis panel'),
    registrant: 'Nv',
  })
  slots.addEntry('sidebar.footer.action', {
    id: 'cost-meter',
    order: 0,
    label: label('cost-meter', '费用', 'Cost'),
    registrant: 'd',
  })

  slots.addEntry('conversation.input.left', {
    id: 'agent-preset',
    order: 0,
    label: label('agent-preset', '预设', 'Preset'),
    registrant: 'Nv',
  })
  slots.addEntry('conversation.input.left', {
    id: 'dsh-design-studio-toggle',
    order: 20,
    label: label('design', '设计台', 'Design studio'),
    registrant: 'dsh-design-studio',
  })
  slots.addEntry('conversation.input.right', {
    id: 'dsh-connect-trae-composer-points',
    order: 4,
    label: label('points', '积分', 'Credits'),
    registrant: 'dsh-connect-trae-client',
  })
  slots.addEntry('conversation.input.dock', {
    id: 'todo',
    order: 0,
    label: label('todo', '待办', 'Todo'),
    registrant: 'conversation-todo-dock',
  })
  slots.addEntry('conversation.input.dock', {
    id: 'goal',
    order: 10,
    label: label('goal', '目标', 'Goal'),
    registrant: 'Nv',
  })
  slots.addEntry('conversation.input.dock', {
    id: 'queue',
    order: 20,
    label: label('queue', '队列', 'Queue'),
    registrant: 'conversation-queue-dock',
  })
  slots.addEntry('conversation.input.dock', {
    id: 'genui-panel',
    order: 50,
    label: label('genui', '面板', 'Panel'),
    registrant: 'Nv',
  })
  slots.addEntry('conversation.input.dock', {
    id: 'cost-meter-qstrip',
    order: 100,
    label: label('qstrip', '费用条', 'Cost strip'),
    registrant: 'd',
  })
  slots.addEntry('conversation.input.model.options', {
    id: 'agent-team',
    order: 0,
    label: label('team', '智能体团队', 'Agent team'),
    registrant: 'Nv',
  })
}

function sampleGuide() {
  return createGuideRegistry([
    { id: 'files', kind: 'files', providerId: 'files', order: 0, title: () => '文件' },
    { id: 'browser', kind: 'browser', providerId: 'browser', order: 1, title: () => '浏览器' },
    { id: 'terminal', kind: 'terminal', providerId: 'terminal', order: 2, title: () => '终端' },
  ])
}

function bootSample(overrides = {}) {
  const harness = createHarness(overrides)
  addSampleEntries(harness, overrides.labels)
  harness.provideGuide(overrides.guide ?? sampleGuide())
  return harness
}

test('manifest, exports, locale metadata and icon are complete', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(manifest.name, 'dsh-entry-manager')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  for (const target of ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-conversation']) {
    assert.ok(manifest.dsh.client.inject.includes(target))
  }
  for (const exported of ['./index.js', './client.js', './locale/*.json', './icon.svg']) {
    assert.ok(Object.values(manifest.exports).includes(exported), `export ${exported}`)
  }
  for (const file of [
    'index.js',
    'client.js',
    'cordis.patch.yml',
    'icon.svg',
    'README.md',
    'locale/zh.json',
    'locale/en.json',
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `missing ${file}`)
  }
  assert.ok(manifest.files.includes('locale/*.json'))
  assert.ok(manifest.files.includes('icon.svg'))

  for (const locale of ['zh', 'en']) {
    const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', `${locale}.json`), 'utf8')).meta
    assert.ok(meta.title.length > 0)
    assert.ok(meta.description.length > 30)
  }
  const zh = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', 'zh.json'), 'utf8'))
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', 'en.json'), 'utf8'))
  assert.equal(zh.meta.title, '入口管理')
  assert.equal(en.meta.title, 'Entry manager')

  const icon = fs.readFileSync(path.join(ROOT, 'icon.svg'), 'utf8')
  assert.match(icon, /^<svg\b[^>]*width="36"[^>]*height="36"[^>]*viewBox="0 0 36 36"/)
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
  for (const forbidden of ['<script', '<style', '<image', '<foreignObject', 'onload=']) {
    assert.ok(!icon.includes(forbidden), `icon must not contain ${forbidden}`)
  }
  assert.ok(!icon.includes('<rect x="0" y="0" width="36" height="36"'), 'icon must not draw a full tile')

  assert.doesNotThrow(() => new vm.Script(SOURCE, { filename: 'client.js' }))
  assert.match(fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8'), /export function apply\s*\(\s*\)/)
})

test('fresh install lists all live entries, excludes official composer core, and uses theme tokens', () => {
  const harness = bootSample()
  assert.deepEqual(Array.from(harness.plugin.inject), ['slots', 'locale', 'layout'])

  const section = harness.slots.entries('settings.section').find((entry) => entry.options.id === SELF)
  assert.ok(section)
  assert.equal(section.options.order, 30)
  assert.equal(section.options.locale, NS)
  assert.equal(section.options.label(), '入口管理')
  const icon = harness.slots.entries('settings.section.icon').find((entry) => entry.options.id === SELF)
  assert.ok(icon)
  assert.equal(icon.component({ size: 16 }).props.width, 16)

  assert.ok(pageStyles(harness).length > 1000)
  assert.equal(panelStyles(harness), PANEL_UNPIN_CSS)
  assert.equal(guideStyles(harness), '')
  assert.equal(harness.document.getElementById(`${SELF}/page.css`).dataset.plugin, SELF)

  const page = harness.renderSettings()
  assert.equal(textOf(findAll(page, (node) => node.props.className === 'dem-title')[0]), '入口管理')
  assert.equal(
    textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]),
    '共 15 个入口，已隐藏 0 个',
  )
  assert.deepEqual(groupTitles(page), [
    '左侧栏 · 面板入口',
    '左侧栏 · 底部操作',
    '右侧栏 · 开始页卡片',
    '输入栏入口',
  ])
  const titles = switchTitles(page)
  assert.equal(titles.length, 15)
  assert.ok(titles.includes('「更多」菜单'))
  for (const excluded of ['待办', '目标', '队列']) assert.ok(!titles.includes(excluded))
  for (const title of ['入口管理', '插件', '自动化任务', 'Cordis 面板', '费用', '文件', '浏览器', '终端', '设计台', '智能体团队']) {
    assert.ok(titles.includes(title), `lists ${title}`)
  }
  for (const node of findAll(page, (candidate) => candidate.props.role === 'switch')) {
    assert.equal(node.props['aria-checked'], true)
  }
  const metaTexts = findAll(page, (node) => node.props.className === 'dem-meta').map(textOf)
  assert.ok(metaTexts.includes('注册者: dsh-entry-manager · dsh-entry-manager'))
  assert.ok(metaTexts.includes('注册者: dsh-market · plugins'))
  assert.ok(metaTexts.includes('注册者: dsh-design-studio · dsh-design-studio-toggle'))
  const subTitles = findAll(page, (node) => node.props.className === 'dem-subTitle').map(textOf)
  assert.deepEqual(subTitles, ['左侧工具', '右侧工具', '上方工具条', '模型菜单'])
  assert.equal(shadowsIn(harness, 'sidebar.footer.action').length, 0)
  assert.equal(shadowsIn(harness, 'conversation.input.left').length, 0)

  const css = pageStyles(harness)
  const tokens = css.match(/--[a-zA-Z0-9-]+/g) ?? []
  assert.ok(tokens.length > 10)
  for (const token of tokens) assert.ok(ALLOWED_CSS_TOKENS.has(token), `unexpected CSS token ${token}`)
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), false, 'page CSS must not hard-code colors')
})

test('panel and More toggles write CSS, persist choices, and leave the active panel', () => {
  const harness = bootSample({ activePanelId: 'schedules' })
  let page = harness.renderSettings()
  switchFor(page, '自动化任务').props.onClick()

  assert.deepEqual(hiddenInStorage(harness), ['panel::schedules'])
  assert.deepEqual(harness.panelInfo.calls, [null])
  assert.equal(harness.panelInfo.activePanelId, null)
  assert.ok(panelStyles(harness).includes('[class*="panelList"] button[aria-label="自动化任务"]'))
  assert.ok(panelStyles(harness).includes('[class*="panelList"] [class*="panelEntry"]:has(button[aria-label="自动化任务"])'))
  assert.ok(panelStyles(harness).endsWith('{display:none!important}'))
  assert.equal(harness.slots.entries('sidebar.panellist').filter((entry) => entry.registrant === SELF).length, 1)

  page = harness.renderSettings()
  assert.equal(switchFor(page, '自动化任务').props['aria-checked'], false)
  assert.equal(textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]), '共 15 个入口，已隐藏 1 个')

  switchFor(page, '自动化任务').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), [])
  assert.equal(panelStyles(harness), PANEL_UNPIN_CSS)
  assert.deepEqual(harness.panelInfo.calls, [null])

  page = harness.renderSettings()
  switchFor(page, '「更多」菜单').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), ['panel::__more__'])
  assert.ok(panelStyles(harness).includes('[class*="panelList"] button[aria-haspopup="menu"]'))
  assert.ok(panelStyles(harness).includes('[class*="panelList"] [class*="moreAnchor"]:has(button[aria-haspopup="menu"])'))

  page = harness.renderSettings()
  switchFor(page, '「更多」菜单').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), [])
  assert.equal(panelStyles(harness), PANEL_UNPIN_CSS)
})

test('the left-sidebar launcher opens the shared manager page and can hide itself', () => {
  const harness = bootSample({ activePanelId: SELF })
  const launcher = harness.slots.entries('sidebar.panellist').find((entry) => entry.options.id === SELF)
  assert.ok(launcher)
  assert.equal(launcher.options.order, 40)
  assert.equal(launcher.options.locale, NS)
  assert.equal(launcher.options.label(), '入口管理')
  const glyph = launcher.component({ size: 16, active: false })
  assert.equal(glyph.props.width, 16)
  assert.equal(glyph.props.height, 16)

  const panel = harness.slots.entries('main').find((entry) => entry.options.key === SELF)
  assert.ok(panel)
  assert.equal(panel.options.locale, NS)
  const injected = panel.options.inject()
  assert.equal(typeof injected.toggle, 'function')
  assert.equal(typeof injected.selectPanel, 'function')
  const renderMain = () => {
    renderHooks = { states: harness.hookStates, cursor: 0 }
    try {
      return expand(panel.component({
        ...injected,
        t: harness.locale.bind(NS),
        usePanelInfo: (selector) => selector({ activePanelId: harness.panelInfo.activePanelId }),
      }))[0]
    } finally {
      renderHooks = null
    }
  }
  let page = renderMain()
  assert.equal(page.props.className, 'dem-panel')
  assert.equal(textOf(findAll(page, (node) => node.props.className === 'dem-title')[0]), '入口管理')
  assert.ok(switchTitles(page).includes('入口管理'))
  assert.equal(switchFor(page, '入口管理').props['aria-checked'], true)
  assert.equal(
    textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]),
    '共 15 个入口，已隐藏 0 个',
  )

  // Turning off the launcher's own switch hides its sidebar row and, because
  // that panel is open right now, leaves it for the conversation view.
  switchFor(page, '入口管理').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), ['panel::dsh-entry-manager'])
  assert.deepEqual(harness.panelInfo.calls, [null])
  assert.equal(harness.panelInfo.activePanelId, null)
  assert.ok(panelStyles(harness).includes('[class*="panelList"] button[aria-label="入口管理"]'))
  assert.ok(panelStyles(harness).includes('[class*="panelList"] [class*="panelEntry"]:has(button[aria-label="入口管理"])'))
  assert.ok(panelStyles(harness).includes('[class*="panelList"] [class*="panelUnpin"]'))

  page = renderMain()
  assert.equal(switchFor(page, '入口管理').props['aria-checked'], false)
  assert.equal(
    textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]),
    '共 15 个入口，已隐藏 1 个',
  )
  switchFor(page, '入口管理').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), [])
  assert.equal(panelStyles(harness), PANEL_UNPIN_CSS)
  page = renderMain()
  assert.equal(switchFor(page, '入口管理').props['aria-checked'], true)

  harness.locale.setActive('en')
  assert.equal(launcher.options.label(), 'Entry manager')
})

test('a stored self-hide record is treated as a live switch for the launcher', () => {
  const storage = createStorage({ [STORAGE_KEY]: JSON.stringify(['panel::dsh-entry-manager']) })
  const harness = bootSample({ storage })
  let page = harness.renderSettings()
  assert.equal(switchFor(page, '入口管理').props['aria-checked'], false)
  assert.ok(panelStyles(harness).includes('[class*="panelList"] button[aria-label="入口管理"]'))
  assert.ok(panelStyles(harness).includes('[class*="panelList"] [class*="panelEntry"]:has(button[aria-label="入口管理"])'))
  assert.ok(panelStyles(harness).includes('[class*="panelList"] [class*="panelUnpin"]'))
  assert.equal(groupTitles(page).includes('已不存在的记录'), false)
  assert.equal(
    textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]),
    '共 15 个入口，已隐藏 1 个',
  )
  switchFor(page, '入口管理').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), [])
  assert.equal(panelStyles(harness), PANEL_UNPIN_CSS)
  page = harness.renderSettings()
  assert.equal(switchFor(page, '入口管理').props['aria-checked'], true)
})

test('panel labels with quotes or backslashes are escaped in the CSS selector', () => {
  const harness = createHarness()
  harness.slots.addEntry('sidebar.panellist', {
    id: 'weird',
    order: 0,
    label: 'A "quoted" \\ path',
    registrant: 'tester',
  })
  harness.slots.addEntry('sidebar.panellist.actions', { id: 'entry-customization', order: 0 })
  const page = harness.renderSettings()
  switchFor(page, 'A "quoted" \\ path').props.onClick()
  assert.ok(
    panelStyles(harness).includes('[class*="panelList"] button[aria-label="A \\"quoted\\" \\\\ path"]'),
  )
  assert.ok(
    panelStyles(harness).includes(
      '[class*="panelList"] [class*="panelEntry"]:has(button[aria-label="A \\"quoted\\" \\\\ path"])',
    ),
  )
})

test('footer and composer toggles shadow entries while keeping the original rows listed', () => {
  const harness = bootSample()
  let page = harness.renderSettings()

  switchFor(page, '费用').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), ['footer::cost-meter'])
  let footerShadows = shadowsIn(harness, 'sidebar.footer.action')
  assert.equal(footerShadows.length, 1)
  assert.equal(footerShadows[0].id, 'cost-meter')
  assert.equal(footerShadows[0].priority, -1)
  assert.equal(footerShadows[0].component(), null)
  assert.equal(winnerIn(harness, 'sidebar.footer.action', 'cost-meter').registrant, SELF)
  assert.equal(harness.slots.entries('sidebar.footer.action').filter((entry) => entry.options.id === 'cost-meter').length, 2)

  page = harness.renderSettings()
  assert.equal(switchFor(page, '费用').props['aria-checked'], false)
  assert.equal(textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]), '共 15 个入口，已隐藏 1 个')

  switchFor(page, '设计台').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), ['footer::cost-meter', 'composer::conversation.input.left::dsh-design-studio-toggle'])
  let leftShadows = shadowsIn(harness, 'conversation.input.left')
  assert.equal(leftShadows.length, 1)
  assert.equal(leftShadows[0].id, 'dsh-design-studio-toggle')
  assert.equal(leftShadows[0].priority, -1)
  assert.equal(winnerIn(harness, 'conversation.input.left', 'dsh-design-studio-toggle').registrant, SELF)

  page = harness.renderSettings()
  assert.equal(switchFor(page, '设计台').props['aria-checked'], false)
  assert.equal(switchTitles(page).length, 15)

  switchFor(page, '设计台').props.onClick()
  assert.equal(shadowsIn(harness, 'conversation.input.left').length, 0)
  assert.equal(winnerIn(harness, 'conversation.input.left', 'dsh-design-studio-toggle').registrant, 'dsh-design-studio')
  assert.deepEqual(hiddenInStorage(harness), ['footer::cost-meter'])

  page = harness.renderSettings()
  switchFor(page, '费用').props.onClick()
  assert.equal(shadowsIn(harness, 'sidebar.footer.action').length, 0)
  assert.equal(winnerIn(harness, 'sidebar.footer.action', 'cost-meter').registrant, 'd')
  assert.deepEqual(hiddenInStorage(harness), [])
})

test('official composer core entries are never listed or shadowed even if a hidden key names them', () => {
  const storage = createStorage({
    [STORAGE_KEY]: JSON.stringify([
      'composer::conversation.input.dock::todo',
      'composer::conversation.input.dock::goal',
      'composer::conversation.input.dock::queue',
    ]),
  })
  const harness = bootSample({ storage })
  assert.equal(shadowsIn(harness, 'conversation.input.dock').length, 0)
  for (const id of ['todo', 'goal', 'queue']) {
    assert.equal(winnerIn(harness, 'conversation.input.dock', id).registrant.includes(SELF), false)
  }
  const page = harness.renderSettings()
  const titles = switchTitles(page)
  for (const title of ['待办', '目标', '队列']) assert.ok(!titles.includes(title))
  assert.equal(textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]), '共 15 个入口，已隐藏 0 个')
  assert.deepEqual(groupTitles(page).at(-1), '已不存在的记录')
  const staleTitles = findAll(page, (node) => node.props.className === 'dem-label')
    .map(textOf)
    .filter((value) => value.includes('conversation.input.dock / '))
  assert.deepEqual(staleTitles, [
    'conversation.input.dock / todo',
    'conversation.input.dock / goal',
    'conversation.input.dock / queue',
  ])
})

test('guide cards hide through CSS, follow registry changes, and stale records can be removed', () => {
  const guide = sampleGuide()
  const harness = bootSample({ guide })
  let page = harness.renderSettings()

  switchFor(page, '浏览器').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), ['guide::browser'])
  assert.ok(guideStyles(harness).includes('[data-sidebar-right-guide-entry="browser"]'))
  assert.ok(
    guideStyles(harness).includes(
      '[data-sidebar-right-guide] [class*="entryCell"]:has([data-sidebar-right-guide-entry="browser"])',
    ),
  )
  assert.ok(guideStyles(harness).endsWith('{display:none!important}'))

  page = harness.renderSettings()
  assert.equal(switchFor(page, '浏览器').props['aria-checked'], false)
  assert.ok(switchTitles(page).includes('浏览器'))

  guide.setEntries([
    ...guide.guide(),
    { id: 'docs', kind: 'docs', providerId: 'docs', order: 3, title: () => '文档' },
  ])
  page = harness.renderSettings()
  assert.ok(switchTitles(page).includes('文档'))
  assert.equal(switchFor(page, '文档').props['aria-checked'], true)

  switchFor(page, '文档').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), ['guide::browser', 'guide::docs'])
  assert.ok(guideStyles(harness).includes('[data-sidebar-right-guide-entry="docs"]'))

  guide.setEntries(guide.guide().filter((entry) => entry.kind !== 'docs'))
  page = harness.renderSettings()
  assert.ok(!switchTitles(page).includes('文档'))
  assert.ok(guideStyles(harness).includes('[data-sidebar-right-guide-entry="docs"]'))
  assert.equal(groupTitles(page).at(-1), '已不存在的记录')
  const remove = findAll(page, (node) => node.type === 'button' && node.props.className === 'dem-remove')
  assert.equal(remove.length, 1)
  remove[0].props.onClick()
  assert.deepEqual(hiddenInStorage(harness), ['guide::browser'])
  assert.equal(guideStyles(harness).includes('[data-sidebar-right-guide-entry="docs"]'), false)
  page = harness.renderSettings()
  assert.ok(!groupTitles(page).includes('已不存在的记录'))

  switchFor(page, '浏览器').props.onClick()
  assert.equal(guideStyles(harness), '')
})

test('locale switches update page copy, labels, and CSS selectors without changing stored keys', () => {
  const guide = createGuideRegistry([
    {
      id: 'browser',
      kind: 'browser',
      providerId: 'browser',
      order: 0,
      title: () => (harnessRef.locale.active === 'zh' ? '浏览器' : 'Browser'),
    },
  ])
  const harness = createHarness({ guide })
  const harnessRef = harness
  addSampleEntries(harness)
  harness.provideGuide(guide)

  let page = harness.renderSettings()
  switchFor(page, '自动化任务').props.onClick()
  switchFor(page, '浏览器').props.onClick()
  assert.ok(panelStyles(harness).includes('自动化任务'))
  assert.ok(panelStyles(harness).includes('[class*="panelList"] [class*="panelEntry"]'))

  harness.locale.setActive('en')
  page = harness.renderSettings()
  assert.equal(textOf(findAll(page, (node) => node.props.className === 'dem-title')[0]), 'Entry manager')
  assert.equal(
    textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]),
    '13 entries, 2 hidden',
  )
  assert.equal(switchFor(page, 'Schedules').props['aria-checked'], false)
  assert.equal(switchFor(page, 'Browser').props['aria-checked'], false)
  assert.equal(switchFor(page, 'Design studio').props['aria-checked'], true)
  assert.deepEqual(groupTitles(page), [
    'Left sidebar · Panel entries',
    'Left sidebar · Footer actions',
    'Right sidebar · Start-page cards',
    'Composer entries',
  ])
  assert.ok(panelStyles(harness).includes('[class*="panelList"] button[aria-label="Schedules"]'))
  assert.ok(!panelStyles(harness).includes('自动化任务'))
  assert.ok(guideStyles(harness).includes('[data-sidebar-right-guide-entry="browser"]'))
  assert.deepEqual(hiddenInStorage(harness), ['panel::schedules', 'guide::browser'])

  switchFor(page, 'Schedules').props.onClick()
  assert.equal(panelStyles(harness), PANEL_UNPIN_CSS)
  assert.deepEqual(hiddenInStorage(harness), ['guide::browser'])
})

test('legacy choices migrate once into the unified key and legacy keys stay untouched', () => {
  const legacy = {
    'dsh-sidebar-manager:hidden': JSON.stringify(['plugins', '__more__', 'plugins']),
    'dsh-sidebar-manager:footer-hidden': JSON.stringify(['cost-meter']),
    'dsh-sidebar-manager:guide-hidden': JSON.stringify(['browser']),
    'dsh-composer-manager:hidden': JSON.stringify([
      'conversation.input.left::dsh-design-studio-toggle',
      'legacy-without-separator',
    ]),
  }
  const storage = createStorage(legacy)
  const harness = bootSample({ storage })

  assert.deepEqual(hiddenInStorage(harness), [
    'panel::plugins',
    'panel::__more__',
    'footer::cost-meter',
    'guide::browser',
    'composer::conversation.input.left::dsh-design-studio-toggle',
  ])
  for (const [key, value] of Object.entries(legacy)) assert.equal(storage.getItem(key), value)

  let page = harness.renderSettings()
  assert.equal(switchFor(page, '插件').props['aria-checked'], false)
  assert.equal(switchFor(page, '「更多」菜单').props['aria-checked'], false)
  assert.equal(switchFor(page, '费用').props['aria-checked'], false)
  assert.equal(switchFor(page, '浏览器').props['aria-checked'], false)
  assert.equal(switchFor(page, '设计台').props['aria-checked'], false)
  assert.equal(textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]), '共 15 个入口，已隐藏 5 个')
  assert.ok(panelStyles(harness).includes('aria-label="插件"'))
  assert.ok(panelStyles(harness).includes('aria-haspopup="menu"'))
  assert.ok(guideStyles(harness).includes('[data-sidebar-right-guide-entry="browser"]'))
  assert.equal(shadowsIn(harness, 'sidebar.footer.action').length, 1)
  assert.equal(shadowsIn(harness, 'conversation.input.left').length, 1)

  const alreadyUnified = createStorage({
    ...legacy,
    [STORAGE_KEY]: JSON.stringify([]),
  })
  const second = bootSample({ storage: alreadyUnified })
  assert.deepEqual(hiddenInStorage(second), [])
  assert.equal(panelStyles(second), PANEL_UNPIN_CSS)
  assert.equal(guideStyles(second), '')
  assert.equal(shadowsIn(second, 'sidebar.footer.action').length, 0)
  assert.equal(shadowsIn(second, 'conversation.input.left').length, 0)
  page = second.renderSettings()
  for (const node of findAll(page, (candidate) => candidate.props.role === 'switch')) {
    assert.equal(node.props['aria-checked'], true)
  }
})

test('unified store drops duplicate and malformed records', () => {
  const storage = createStorage({
    [STORAGE_KEY]: JSON.stringify([
      'panel::plugins',
      'panel::plugins',
      'unknown::thing',
      'composer::no-slot-separator',
      'footer::',
      'guide::files',
      null,
      42,
    ]),
  })
  const harness = bootSample({ storage })
  const page = harness.renderSettings()
  assert.equal(textOf(findAll(page, (node) => node.props.className === 'dem-stats')[0]), '共 15 个入口，已隐藏 2 个')
  assert.equal(switchFor(page, '插件').props['aria-checked'], false)
  assert.equal(switchFor(page, '文件').props['aria-checked'], false)
  assert.equal(groupTitles(page).includes('已不存在的记录'), false)
})

test('late slot declarations and a late sidebarRightTabs service still apply correctly', () => {
  const storage = createStorage({
    [STORAGE_KEY]: JSON.stringify([
      'footer::cost-meter',
      'composer::conversation.input.left::dsh-design-studio-toggle',
      'guide::browser',
    ]),
  })
  const lateSlots = [
    'sidebar.panellist',
    'sidebar.panellist.actions',
    'settings.section',
    'settings.section.icon',
  ]
  const harness = createHarness({ storage, declaredSlots: lateSlots })
  addSampleEntries(harness)
  // The footer and composer slots are still undeclared; nothing may throw.
  assert.equal(shadowsIn(harness, 'sidebar.footer.action').length, 0)
  assert.equal(harness.slots.entriesOfSlot('sidebar.footer.action').length, 0)
  let page = harness.renderSettings()
  assert.equal(switchFor(page, '费用').props['aria-checked'], false)

  harness.slots.declareSlot('sidebar.footer.action')
  harness.slots.declareSlot('conversation.input.left')
  assert.equal(shadowsIn(harness, 'sidebar.footer.action').length, 1)
  assert.equal(shadowsIn(harness, 'conversation.input.left').length, 1)
  // Shadow registrations landed before the original entries were re-added.
  harness.slots.addEntry('sidebar.footer.action', {
    id: 'cost-meter',
    order: 0,
    label: '费用',
    registrant: 'd',
  })
  harness.slots.addEntry('conversation.input.left', {
    id: 'dsh-design-studio-toggle',
    order: 20,
    label: '设计台',
    registrant: 'dsh-design-studio',
  })
  assert.equal(winnerIn(harness, 'sidebar.footer.action', 'cost-meter').registrant, SELF)
  assert.equal(winnerIn(harness, 'conversation.input.left', 'dsh-design-studio-toggle').registrant, SELF)
  page = harness.renderSettings()
  assert.equal(switchFor(page, '费用').props['aria-checked'], false)
  assert.equal(switchFor(page, '设计台').props['aria-checked'], false)

  const firstGuide = createGuideRegistry([
    { id: 'browser', kind: 'browser', providerId: 'browser', order: 0, title: () => '浏览器' },
  ])
  harness.provideGuide(firstGuide)
  assert.equal(firstGuide.listeners.size, 1)
  assert.ok(guideStyles(harness).includes('[data-sidebar-right-guide-entry="browser"]'))
  page = harness.renderSettings()
  assert.equal(switchFor(page, '浏览器').props['aria-checked'], false)

  const secondGuide = createGuideRegistry([
    { id: 'browser', kind: 'browser', providerId: 'new-provider', order: 0, title: () => '新浏览器' },
    { id: 'files', kind: 'files', providerId: 'files', order: 1, title: () => '文件' },
  ])
  harness.provideGuide(secondGuide)
  assert.equal(firstGuide.listeners.size, 0)
  assert.equal(secondGuide.listeners.size, 1)
  page = harness.renderSettings()
  assert.ok(switchTitles(page).includes('新浏览器'))
  assert.ok(!switchTitles(page).includes('浏览器'))
  assert.ok(guideStyles(harness).includes('[data-sidebar-right-guide-entry="browser"]'))
  assert.equal(harness.document.styles.size, 3)
})

test('storage write failure keeps in-memory state, shows a warning, and recovers later', () => {
  const storage = createStorage({}, { failWrites: true })
  const harness = bootSample({ storage })
  let page = harness.renderSettings()
  assert.equal(findAll(page, (node) => node.props.className === 'dem-warning').length, 0)

  switchFor(page, '设计台').props.onClick()
  assert.equal(hiddenInStorage(harness), null)
  assert.equal(shadowsIn(harness, 'conversation.input.left').length, 1)
  page = harness.renderSettings()
  assert.equal(switchFor(page, '设计台').props['aria-checked'], false)
  assert.equal(
    textOf(findAll(page, (node) => node.props.className === 'dem-warning')[0]),
    '无法写入本机存储，本次更改只在当前页面生效。',
  )

  storage.setFailWrites(false)
  switchFor(page, '费用').props.onClick()
  assert.deepEqual(hiddenInStorage(harness), [
    'composer::conversation.input.left::dsh-design-studio-toggle',
    'footer::cost-meter',
  ])
  page = harness.renderSettings()
  assert.equal(findAll(page, (node) => node.props.className === 'dem-warning').length, 0)
})

test('failed legacy migration still applies choices this session and shows the warning', () => {
  const storage = createStorage(
    { 'dsh-sidebar-manager:hidden': JSON.stringify(['plugins']) },
    { failWrites: true },
  )
  const harness = bootSample({ storage })
  assert.equal(hiddenInStorage(harness), null)
  assert.ok(panelStyles(harness).includes('aria-label="插件"'))
  const page = harness.renderSettings()
  assert.equal(switchFor(page, '插件').props['aria-checked'], false)
  assert.equal(findAll(page, (node) => node.props.className === 'dem-warning').length, 1)
})

test('disposing removes styles, shadows, settings entries, and all subscriptions', () => {
  const guide = sampleGuide()
  const harness = bootSample({ guide })
  let page = harness.renderSettings()
  switchFor(page, '插件').props.onClick()
  switchFor(page, '费用').props.onClick()
  switchFor(page, '设计台').props.onClick()
  switchFor(page, '浏览器').props.onClick()
  assert.equal(harness.document.styles.size, 3)
  assert.ok(panelStyles(harness).length > 0)
  assert.ok(guideStyles(harness).length > 0)
  assert.equal(shadowsIn(harness, 'sidebar.footer.action').length, 1)
  assert.equal(shadowsIn(harness, 'conversation.input.left').length, 1)
  assert.equal(guide.listeners.size, 1)
  assert.ok(harness.slots.entries('settings.section').some((entry) => entry.options.id === SELF))
  assert.ok(harness.slots.entries('settings.section.icon').some((entry) => entry.options.id === SELF))
  assert.ok(harness.slots.entries('main').some((entry) => entry.options.key === SELF))
  assert.ok(harness.slots.entries('sidebar.panellist').some((entry) => entry.options.id === SELF))
  assert.ok(harness.slots.totalListeners() > 0)
  assert.ok(harness.locale.listeners.size > 0)

  harness.dispose()

  assert.equal(harness.document.styles.size, 0)
  assert.equal(shadowsIn(harness, 'sidebar.footer.action').length, 0)
  assert.equal(shadowsIn(harness, 'conversation.input.left').length, 0)
  assert.equal(winnerIn(harness, 'sidebar.footer.action', 'cost-meter').registrant, 'd')
  assert.equal(winnerIn(harness, 'conversation.input.left', 'dsh-design-studio-toggle').registrant, 'dsh-design-studio')
  assert.equal(guide.listeners.size, 0)
  assert.equal(harness.slots.totalListeners(), 0)
  assert.equal(harness.locale.listeners.size, 0)
  assert.equal(harness.slots.entries('settings.section').some((entry) => entry.options.id === SELF), false)
  assert.equal(harness.slots.entries('settings.section.icon').some((entry) => entry.options.id === SELF), false)
  assert.equal(harness.slots.entries('main').some((entry) => entry.options.key === SELF), false)
  assert.equal(harness.slots.entries('sidebar.panellist').some((entry) => entry.options.id === SELF), false)
  // The persisted choice survives teardown.
  assert.deepEqual(hiddenInStorage(harness), [
    'panel::plugins',
    'footer::cost-meter',
    'composer::conversation.input.left::dsh-design-studio-toggle',
    'guide::browser',
  ])
})

function tabsOf(root) {
  return findAll(root, (node) => node.type === 'button' && node.props.role === 'tab')
}

function tabPanelsOf(root) {
  return findAll(root, (node) => node.props.role === 'tabpanel')
}

function tabState(root) {
  return tabsOf(root).map((tab) => ({
    label: tab.children[0],
    count: Number(textOf(tab.children[1])),
    selected: tab.props['aria-selected'],
    tabIndex: tab.props.tabIndex,
    controls: tab.props['aria-controls'],
    id: tab.props.id,
  }))
}

function tabFor(root, label) {
  const match = tabsOf(root).filter((tab) => tab.children[0] === label)
  assert.equal(match.length, 1, `expected one tab labeled "${label}", got ${match.length}`)
  return match[0]
}

function visiblePanelKeys(root) {
  return tabPanelsOf(root).filter((panel) => panel.props.hidden !== true).map((panel) => panel.props.id)
}

test('settings page is split into four tabs and only the active panel is shown', () => {
  const harness = bootSample()
  let page = harness.renderSettings()

  const list = findAll(page, (node) => node.props.role === 'tablist')
  assert.equal(list.length, 1)
  assert.equal(list[0].props['aria-label'], '入口分类')
  assert.deepEqual(tabState(page), [
    { label: '面板入口', count: 4, selected: true, tabIndex: 0, controls: 'dem-tabpanel-panels', id: 'dem-tab-panels' },
    { label: '底部操作', count: 2, selected: false, tabIndex: -1, controls: 'dem-tabpanel-footers', id: 'dem-tab-footers' },
    { label: '开始页卡片', count: 3, selected: false, tabIndex: -1, controls: 'dem-tabpanel-guides', id: 'dem-tab-guides' },
    { label: '输入栏', count: 6, selected: false, tabIndex: -1, controls: 'dem-tabpanel-composers', id: 'dem-tab-composers' },
  ])
  assert.deepEqual(
    tabPanelsOf(page).map((panel) => panel.props.id),
    ['dem-tabpanel-panels', 'dem-tabpanel-footers', 'dem-tabpanel-guides', 'dem-tabpanel-composers'],
  )
  for (const panel of tabPanelsOf(page)) {
    assert.equal(panel.props['aria-labelledby'], panel.props.id.replace('dem-tabpanel-', 'dem-tab-'))
  }
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-panels'])
  // All four cards still exist in the DOM so hidden panels keep their state and rows are addressable.
  assert.equal(tabPanelsOf(page).length, 4)
  assert.deepEqual(groupTitles(page), [
    '左侧栏 · 面板入口',
    '左侧栏 · 底部操作',
    '右侧栏 · 开始页卡片',
    '输入栏入口',
  ])

  // The tab bar sits above the panels, and the four cards are no longer stacked directly under the header.
  const tabbox = findAll(page, (node) => node.props.className === 'dem-tabbox')
  assert.equal(tabbox.length, 1)
  assert.equal(tabbox[0].children[0].props.role, 'tablist')
  assert.equal(tabbox[0].children.length, 5)
  assert.equal(findAll(page, (node) => node.props.className === 'dem-tabpanel').length, 4)
})

test('clicking a tab switches the selected tab and its panel, and toggles persist across tabs', () => {
  const harness = bootSample()
  let page = harness.renderSettings()
  tabFor(page, '开始页卡片').props.onClick()
  page = harness.renderSettings()
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-guides'])
  assert.deepEqual(tabState(page).map((tab) => tab.selected), [false, false, true, false])
  assert.deepEqual(tabState(page).map((tab) => tab.tabIndex), [-1, -1, 0, -1])

  // Toggle a card inside the active tab, then switch away and back: the choice sticks and the count updates.
  switchFor(page, '浏览器').props.onClick()
  page = harness.renderSettings()
  assert.deepEqual(tabState(page).map((tab) => tab.count), [4, 2, 3, 6])
  assert.equal(switchFor(page, '浏览器').props['aria-checked'], false)

  tabFor(page, '底部操作').props.onClick()
  page = harness.renderSettings()
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-footers'])
  assert.equal(switchFor(page, '浏览器').props['aria-checked'], false)
  switchFor(page, '费用').props.onClick()
  page = harness.renderSettings()
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-footers'])
  assert.deepEqual(tabState(page).map((tab) => tab.count), [4, 2, 3, 6])

  tabFor(page, '输入栏').props.onClick()
  page = harness.renderSettings()
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-composers'])
  switchFor(page, '设计台').props.onClick()
  page = harness.renderSettings()
  assert.deepEqual(hiddenInStorage(harness), ['guide::browser', 'footer::cost-meter', 'composer::conversation.input.left::dsh-design-studio-toggle'])
  assert.ok(guideStyles(harness).includes('[data-sidebar-right-guide-entry="browser"]'))
  assert.equal(shadowsIn(harness, 'sidebar.footer.action').length, 1)
  assert.equal(shadowsIn(harness, 'conversation.input.left').length, 1)

  // The panel tab still lists every panel entry; its switches were never removed by tab switching.
  tabFor(page, '面板入口').props.onClick()
  page = harness.renderSettings()
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-panels'])
  assert.ok(switchTitles(page).includes('插件'))
  assert.ok(switchTitles(page).includes('自动化任务'))
  // Hidden counts on the switches reflect choices made in other tabs.
  assert.equal(switchFor(page, '浏览器').props['aria-checked'], false)
  assert.equal(switchFor(page, '费用').props['aria-checked'], false)
  assert.equal(switchFor(page, '设计台').props['aria-checked'], false)
})

test('tab counts follow live registrations and the More button availability', () => {
  const harness = bootSample()
  let page = harness.renderSettings()
  assert.deepEqual(tabState(page).map((tab) => tab.count), [4, 2, 3, 6])

  const removeMore = harness.slots.addEntry // keep reference to slots helper
  assert.equal(typeof removeMore, 'function')
  harness.slots.undeclareSlot('sidebar.panellist.actions')
  harness.slots.declareSlot('sidebar.panellist.actions')
  page = harness.renderSettings()
  assert.deepEqual(tabState(page).map((tab) => tab.count), [3, 2, 3, 6])
  assert.ok(!switchTitles(page).includes('「更多」菜单'))

  harness.slots.addEntry('sidebar.panellist.actions', { id: 'entry-customization', order: 0, registrant: 'Nv' })
  page = harness.renderSettings()
  assert.deepEqual(tabState(page).map((tab) => tab.count), [4, 2, 3, 6])
  assert.ok(switchTitles(page).includes('「更多」菜单'))

  const late = bootSample({ guide: createGuideRegistry([]) })
  page = late.renderSettings()
  assert.deepEqual(tabState(page).map((tab) => tab.count), [4, 2, 0, 6])
})

test('arrow keys, Home and End move between tabs and focus follows the selection', () => {
  const harness = bootSample()
  const focused = []
  const document = harness.document
  for (const key of ['panels', 'footers', 'guides', 'composers']) {
    document.elements.set('dem-tab-' + key, {
      id: 'dem-tab-' + key,
      focus() {
        focused.push(key)
      },
    })
  }

  let page = harness.renderSettings()
  const press = (label, key) => {
    let prevented = false
    tabFor(page, label).props.onKeyDown({
      key,
      preventDefault() {
        prevented = true
      },
    })
    assert.equal(prevented, true, `${key} should prevent default scrolling`)
    page = harness.renderSettings()
  }

  press('面板入口', 'ArrowRight')
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-footers'])
  press('底部操作', 'ArrowRight')
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-guides'])
  press('开始页卡片', 'ArrowRight')
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-composers'])
  press('输入栏', 'ArrowRight')
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-panels'])
  press('面板入口', 'ArrowLeft')
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-composers'])
  press('输入栏', 'Home')
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-panels'])
  press('面板入口', 'End')
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-composers'])
  assert.deepEqual(focused, ['footers', 'guides', 'composers', 'panels', 'composers', 'panels', 'composers'])

  // Unrelated keys are ignored and do not move focus or change the tab.
  const before = visiblePanelKeys(page)
  tabFor(page, '输入栏').props.onKeyDown({ key: 'a' })
  page = harness.renderSettings()
  assert.deepEqual(visiblePanelKeys(page), before)
  assert.equal(focused.length, 7)
})

test('tab labels and counts localize without losing the active tab', () => {
  const harness = bootSample()
  let page = harness.renderSettings()
  tabFor(page, '底部操作').props.onClick()
  harness.locale.setActive('en')
  page = harness.renderSettings()
  assert.deepEqual(tabState(page).map((tab) => tab.label), ['Panels', 'Footer actions', 'Guide cards', 'Composer'])
  assert.deepEqual(tabState(page).map((tab) => tab.selected), [false, true, false, false])
  assert.deepEqual(visiblePanelKeys(page), ['dem-tabpanel-footers'])
  assert.equal(findAll(page, (node) => node.props.role === 'tablist')[0].props['aria-label'], 'Entry categories')
})

test('stale records stay visible below the tabs regardless of the active tab', () => {
  const guide = sampleGuide()
  const harness = bootSample({ guide })
  let page = harness.renderSettings()
  switchFor(page, '浏览器').props.onClick()
  guide.setEntries(guide.guide().filter((entry) => entry.kind !== 'browser'))
  page = harness.renderSettings()
  assert.ok(groupTitles(page).includes('已不存在的记录'))
  assert.equal(findAll(page, (node) => node.props.className === 'dem-remove').length, 1)
  tabFor(page, '输入栏').props.onClick()
  page = harness.renderSettings()
  assert.ok(groupTitles(page).includes('已不存在的记录'))
  assert.equal(findAll(page, (node) => node.props.className === 'dem-remove').length, 1)
  // Stale group is outside the tabbox, after it.
  const tabbox = findAll(page, (node) => node.props.className === 'dem-tabbox')[0]
  assert.equal(tabbox.children.length, 5)
})
