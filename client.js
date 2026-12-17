/**
 * dsh-entry-manager — client half.
 *
 * One settings page for the entry points other plugins inject into DSH:
 *
 * - Left sidebar panel icons (`sidebar.panellist`, plus the panel list's More
 *   button) are painted by ui-sidebar itself. They are hidden with a stylesheet
 *   keyed by the label the sidebar paints, and the whole panel-entry wrapper is
 *   hidden so no gap or orphaned unpin button is left behind.
 * - Left sidebar footer actions (`sidebar.footer.action`) and composer entries
 *   (`conversation.input.left` / `.right` / `.dock` / `.model.options`) are
 *   whole components in list slots. A same-id registration at priority -1
 *   shadows the original with a component that renders null. The raw ledger is
 *   read for the settings list and our own shadows are filtered out, so a
 *   hidden entry stays listed and can be turned back on.
 * - Right sidebar start-page cards come from the `sidebarRightTabs` service.
 *   Each card carries `data-sidebar-right-guide-entry=<kind>` and sits inside
 *   an `entryCell` wrapper; both the card and its wrapper are hidden by a
 *   stylesheet. Open tabs and the right sidebar's own chrome are untouched.
 *
 * Choices live in one localStorage key. On first run, when that key is absent,
 * the four legacy keys written by dsh-sidebar-manager and dsh-composer-manager
 * are read once and migrated into it; the legacy keys are left untouched.
 */
window.__ModuleLoader__.load({
  id: 'dsh-entry-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dshEntryManager'
    const SELF = 'dsh-entry-manager'
    const STORAGE_KEY = 'dsh-entry-manager:hidden'
    const PAGE_STYLE_ID = 'dsh-entry-manager/page.css'
    const PANEL_STYLE_ID = 'dsh-entry-manager/panel.css'
    const GUIDE_STYLE_ID = 'dsh-entry-manager/guide.css'

    // The sidebar row id and the main-panel key share this value.
    const PANEL_ID = SELF
    const PANEL_SLOT = 'sidebar.panellist'
    const PANEL_ACTIONS_SLOT = 'sidebar.panellist.actions'
    const FOOTER_SLOT = 'sidebar.footer.action'
    const GUIDE_SERVICE = 'sidebarRightTabs'
    const MORE_ID = '__more__'
    const TAB_KEYS = ['panels', 'footers', 'guides', 'composers']

    const PREFIX = {
      panel: 'panel::',
      footer: 'footer::',
      guide: 'guide::',
      composer: 'composer::',
    }

    // Composer tool rows that plugins may contribute entries to. Permission
    // and model selectors are official single controls and stay out of scope.
    const COMPOSER_SLOTS = [
      { slot: 'conversation.input.left', short: 'left' },
      { slot: 'conversation.input.right', short: 'right' },
      { slot: 'conversation.input.dock', short: 'dock' },
      { slot: 'conversation.input.model.options', short: 'options' },
    ]

    // Official core dock entries shipped by DSH itself. They are present in
    // every environment, so excluding them by id is stable and shareable.
    const OFFICIAL_CORE_IDS = new Set(['todo', 'goal', 'queue'])

    // Legacy stores are only read when the unified key does not exist yet.
    const LEGACY_STORES = [
      { key: 'dsh-sidebar-manager:hidden', map: (value) => PREFIX.panel + value },
      { key: 'dsh-sidebar-manager:footer-hidden', map: (value) => PREFIX.footer + value },
      { key: 'dsh-sidebar-manager:guide-hidden', map: (value) => PREFIX.guide + value },
      {
        key: 'dsh-composer-manager:hidden',
        map: (value) => (value.includes('::') ? PREFIX.composer + value : null),
      },
    ]

    /** Copy for the settings page: Chinese is the key-set source of truth. */
    const zh = {
      navLabel: '入口管理',
      title: '入口管理',
      intro:
        '开关打开表示入口显示，关掉则隐藏。修改立即生效，选择保存在本机，重启后继续生效。这里只控制入口是否显示，不会停用对应插件的功能。',
      stats: '共 {total} 个入口，已隐藏 {hidden} 个',
      panelsTitle: '左侧栏 · 面板入口',
      panelsHint: '侧栏顶部那列全局面板图标。',
      footerTitle: '左侧栏 · 底部操作',
      footerHint: '设置按钮旁边那排操作。',
      guideTitle: '右侧栏 · 开始页卡片',
      guideHint: '右侧栏打开时那张卡片网格。只隐藏卡片本身，已经打开的页签不受影响。',
      composerTitle: '输入栏入口',
      composerHint:
        '输入框工具行和模型菜单里由插件注册的入口。权限修改与模型选择是官方核心控件，不在本页。',
      tabsLabel: '入口分类',
      tabPanels: '面板入口',
      tabFooters: '底部操作',
      tabGuides: '开始页卡片',
      tabComposers: '输入栏',
      moreName: '「更多」菜单',
      moreDesc: '面板列表末尾的菜单按钮。关掉后，其它插件放在里面的功能也会一并隐藏。',
      left: '左侧工具',
      right: '右侧工具',
      dock: '上方工具条',
      options: '模型菜单',
      registeredBy: '注册者',
      gone: '已不存在',
      staleTitle: '已不存在的记录',
      staleHint: '这些入口曾经被隐藏，但现在没有插件注册它们了。可以删掉记录。',
      empty: '当前没有条目。',
      emptyComposer: '当前没有由插件注册的输入栏入口。',
      remove: '删除记录',
      saveFailed: '无法写入本机存储，本次更改只在当前页面生效。',
    }

    /** English counterpart, same key set. */
    const en = {
      navLabel: 'Entry manager',
      title: 'Entry manager',
      intro:
        'A switch that is on means the entry shows; turn it off to hide it. Changes take effect immediately and choices are stored on this machine. This only controls whether an entry is visible; it does not disable the plugin behind it.',
      stats: '{total} entries, {hidden} hidden',
      panelsTitle: 'Left sidebar · Panel entries',
      panelsHint: 'The global panel icons at the top of the sidebar.',
      footerTitle: 'Left sidebar · Footer actions',
      footerHint: 'The actions beside the Settings button.',
      guideTitle: 'Right sidebar · Start-page cards',
      guideHint:
        'The card grid on the right sidebar start page. Only the cards are hidden; tabs you already opened stay as they are.',
      composerTitle: 'Composer entries',
      composerHint:
        'Entries registered by plugins in the composer tool rows and model menu. Permission and model selectors are official core controls and are not listed here.',
      tabsLabel: 'Entry categories',
      tabPanels: 'Panels',
      tabFooters: 'Footer actions',
      tabGuides: 'Guide cards',
      tabComposers: 'Composer',
      moreName: '“More” menu',
      moreDesc:
        'The menu button at the end of the panel list. Turning it off also hides whatever other plugins put inside it.',
      left: 'Left tools',
      right: 'Right tools',
      dock: 'Above composer',
      options: 'Model menu',
      registeredBy: 'Registered by',
      gone: 'no longer registered',
      staleTitle: 'Records for entries that no longer exist',
      staleHint: 'These entries were hidden once, but no plugin registers them now. You can drop the record.',
      empty: 'There are no entries right now.',
      emptyComposer: 'There are no plugin-registered composer entries right now.',
      remove: 'Remove record',
      saveFailed: 'This machine’s storage refused the write, so this change only lasts for the current page.',
    }

    /**
     * Page styles. Colors and focus rings use host theme tokens so light and
     * dark themes follow the rest of Settings. The switch copies the official
     * primitive's appearance; the two switch-only tokens carry listed
     * fallbacks for older theme builds.
     */
    const PAGE_CSS = [
      '.dem-root{display:flex;flex-direction:column;gap:24px;padding:8px 0;min-width:0;color:var(--dsw-alias-label-primary);font-size:14px}',
      // Main-area host for the same page: the wrapper owns scrolling and padding.
      '.dem-panel{box-sizing:border-box;flex:1 1 auto;height:100%;min-height:0;overflow-y:auto;padding:24px clamp(20px,4vw,48px) 40px}',
      '.dem-panel>.dem-root{max-width:960px;margin:0 auto}',
      // On macOS the hidden title bar would cover the page head; clear it.
      'html[data-platform="darwin"] .dem-panel{padding-top:calc(24px + var(--dsh-frame-top-clearance,0px))}',
      '.dem-head{display:flex;flex-direction:column;gap:6px}',
      '.dem-title{margin:0;font-size:18px;line-height:28px;font-weight:500}',
      '.dem-intro{margin:0;color:var(--dsw-alias-label-secondary);line-height:1.6}',
      '.dem-stats{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.dem-warning{margin:0;padding:8px 10px;border:0.5px solid var(--dsw-alias-state-warn-primary);border-radius:8px;color:var(--dsw-alias-state-warn-primary);font-size:12px;line-height:1.6}',
      '.dem-tabbox{display:flex;flex-direction:column;gap:16px;min-width:0}',
      '.dem-tabs{display:flex;align-items:stretch;gap:2px;border-bottom:0.5px solid var(--dsw-alias-border-l1);overflow-x:auto;scrollbar-width:none}',
      '.dem-tabs::-webkit-scrollbar{display:none}',
      '.dem-tab{position:relative;display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;padding:8px 12px 10px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:13px;line-height:20px;font-weight:500;cursor:pointer;border-radius:8px 8px 0 0;white-space:nowrap}',
      '.dem-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}',
      '.dem-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary)}',
      '.dem-tab[aria-selected="true"]::after{content:"";position:absolute;left:8px;right:8px;bottom:-0.5px;height:2px;border-radius:2px;background:var(--dsw-alias-brand-primary)}',
      '.dem-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}',
      '.dem-tabCount{box-sizing:border-box;min-width:16px;padding:0 5px;border-radius:999px;font-size:11px;line-height:16px;font-weight:500;text-align:center;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-interactive-bg-hover)}',
      '.dem-tab[aria-selected="true"] .dem-tabCount{color:var(--dsw-alias-brand-primary)}',
      '.dem-tabpanel{min-width:0}',
      '.dem-tabpanel[hidden]{display:none}',
      '.dem-group{display:flex;flex-direction:column;gap:8px;min-width:0}',
      '.dem-groupTitle{margin:0;font-size:13px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.dem-groupHint{margin:-2px 0 2px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}',
      '.dem-card{min-width:0;padding:4px 8px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}',
      '.dem-row{display:flex;align-items:center;gap:12px;padding:10px 8px;border-radius:8px}',
      '.dem-row:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dem-rowMain{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
      '.dem-label{font-size:14px;line-height:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dem-meta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dem-desc{white-space:normal;line-height:1.5}',
      '.dem-empty{margin:0;padding:12px 8px;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:1.6}',
      '.dem-subgroup + .dem-subgroup{margin-top:2px;padding-top:2px;border-top:0.5px solid var(--dsw-alias-border-l1)}',
      '.dem-subTitle{padding:8px 8px 2px;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-tertiary)}',
      '.dem-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);cursor:pointer;transition:background .12s ease}',
      '.dem-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary)}',
      '.dem-switch:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
      '.dem-knob{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb,var(--dsw-alias-bg-layer-1));transition:transform .12s ease,background .12s ease}',
      '.dem-switch[aria-checked="true"] .dem-knob{background:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base));transform:translateX(16px)}',
      '.dem-remove{flex:none;padding:4px 10px;font-family:inherit;font-size:12px;line-height:20px;border-radius:6px;cursor:pointer;color:var(--dsw-alias-label-secondary);background:transparent;border:1px solid var(--dsw-alias-border-l1)}',
      '.dem-remove:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.dem-remove:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
      '@media (prefers-reduced-motion: reduce){.dem-switch,.dem-knob{transition:none}}',
    ].join('')

    /** A minimal observable snapshot store; no Harness package required. */
    function createStore(initial) {
      let snapshot = initial
      const listeners = new Set()
      return {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        set(next) {
          if (Object.is(next, snapshot)) return
          snapshot = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    function safeCall(fn) {
      try {
        return fn()
      } catch {
        return undefined
      }
    }

    /** Run a subscription factory, returning its disposer or a no-op. */
    function safeSubscribe(factory) {
      const disposer = safeCall(factory)
      return typeof disposer === 'function' ? disposer : () => {}
    }

    /** Resolve a slot label, which may be a thunk, to a plain string. */
    function resolveLabel(label) {
      const value = typeof label === 'function' ? safeCall(label) : label
      return typeof value === 'string' && value !== '' ? value : undefined
    }

    /** Quote a value for a CSS attribute selector string. */
    function quoteAttribute(value) {
      return (
        '"' +
        String(value)
          .replace(/\\/g, '\\\\')
          .replace(/"/g, '\\"')
          .replace(/\n/g, '\\a ')
          .replace(/\r/g, '\\d ')
          .replace(/\f/g, '\\c ') +
        '"'
      )
    }

    /** One `[data-sidebar-right-guide-entry="<kind>"]` selector. */
    function guideSelector(kind) {
      return '[data-sidebar-right-guide-entry=' + quoteAttribute(kind) + ']'
    }

    /**
     * Hide chosen panel rows together with their wrapper, so the panel list's
     * gap does not leave an empty row behind. Rows are addressed by the label
     * the sidebar paints from this same ledger, so a locale switch changes the
     * selectors along with the labels. The More button is the only panel-list
     * button with `aria-haspopup="menu"`.
     *
     * The sidebar's hover-only unpin control is hidden in every panel row: it
     * removes an entry through in-memory state and is easy to hit by accident,
     * while this manager's switches are the place to toggle panels. The More
     * menu's own pin action sits outside `panelList` and stays available.
     */
    function buildPanelCss(hiddenIds, rows) {
      const selectors = new Set()
      selectors.add('[class*="panelList"] [class*="panelUnpin"]')
      for (const id of hiddenIds) {
        if (id === MORE_ID) {
          selectors.add('[class*="panelList"] button[aria-haspopup="menu"]')
          selectors.add('[class*="panelList"] [class*="moreAnchor"]:has(button[aria-haspopup="menu"])')
          continue
        }
        const row = rows.find((candidate) => candidate.id === id)
        if (row === undefined) continue
        const attr = quoteAttribute(row.label)
        selectors.add('[class*="panelList"] button[aria-label=' + attr + ']')
        selectors.add('[class*="panelList"] [class*="panelEntry"]:has(button[aria-label=' + attr + '])')
      }
      return [...selectors].join(',\n') + '{display:none!important}'
    }

    /**
     * Hide start-page cards by the `kind` the host paints on each one. Each
     * card button sits inside an `entryCell` wrapper that is the flex child of
     * the guide column; hiding both removes the card and its gap contribution.
     */
    function buildGuideCss(hiddenKinds) {
      const selectors = []
      for (const kind of hiddenKinds) {
        const card = guideSelector(kind)
        selectors.push(card)
        selectors.push('[data-sidebar-right-guide] [class*="entryCell"]:has(' + card + ')')
      }
      if (selectors.length === 0) return ''
      return selectors.join(',\n') + '{display:none!important}'
    }

    /** Load one legacy or unified array, distinguishing "missing" from "empty". */
    function readStoredArray(key) {
      try {
        const raw = window.localStorage.getItem(key)
        if (raw === null) return { present: false, values: [] }
        const parsed = JSON.parse(raw)
        return {
          present: true,
          values: Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : [],
        }
      } catch {
        return { present: true, values: [] }
      }
    }

    /** Accept only well-formed keys from our four namespaces. */
    function normalizeKey(value) {
      if (typeof value !== 'string') return null
      for (const prefix of [PREFIX.panel, PREFIX.footer, PREFIX.guide]) {
        if (value.startsWith(prefix)) return value.length > prefix.length ? value : null
      }
      if (value.startsWith(PREFIX.composer)) {
        const rest = value.slice(PREFIX.composer.length)
        const separator = rest.indexOf('::')
        if (separator <= 0 || separator + 2 >= rest.length) return null
        return value
      }
      return null
    }

    function normalizeHidden(values) {
      const seen = new Set()
      const result = []
      for (const value of values) {
        const key = normalizeKey(value)
        if (key === null || seen.has(key)) continue
        seen.add(key)
        result.push(key)
      }
      return result
    }

    function writeHidden(ids) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids))
        return true
      } catch {
        return false
      }
    }

    /**
     * Load the unified store, or migrate the legacy stores once when the
     * unified key does not exist. `ok` reports whether the initial migration
     * could be written; a failed write still honours the choices this session.
     */
    function loadHidden() {
      const current = readStoredArray(STORAGE_KEY)
      if (current.present) return { ids: normalizeHidden(current.values), ok: true }

      const migrated = []
      for (const legacy of LEGACY_STORES) {
        const stored = readStoredArray(legacy.key)
        if (!stored.present) continue
        for (const value of stored.values) {
          const mapped = legacy.map(value)
          if (mapped !== null) migrated.push(mapped)
        }
      }
      const ids = normalizeHidden(migrated)
      return { ids, ok: ids.length === 0 ? true : writeHidden(ids) }
    }

    /** Install a stylesheet once, keyed by id, and update its text. */
    function ensureStyle(id, css) {
      let style = document.getElementById(id)
      if (style === null) {
        style = document.createElement('style')
        style.id = id
        style.dataset.plugin = SELF
        document.head.appendChild(style)
      }
      if (style.dataset !== undefined) style.dataset.plugin = SELF
      if (style.textContent !== css) style.textContent = css
      return style
    }

    function removeStyle(style) {
      if (style === null || style === undefined) return
      if (style.parentNode) style.parentNode.removeChild(style)
      else if (typeof style.remove === 'function') style.remove()
    }

    function idsWithPrefix(hidden, prefix) {
      return hidden.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
    }

    /** Read the panel rows the sidebar actually renders (winning cell entries). */
    function readPanels(ctx) {
      const stored = safeCall(() => ctx.slots.entriesOfSlot(PANEL_SLOT))
      if (!Array.isArray(stored)) return []
      const rows = []
      const seen = new Set()
      for (const entry of stored) {
        const options = entry?.options
        const id = options?.id
        if (typeof id !== 'string' || id === '' || seen.has(id)) continue
        seen.add(id)
        rows.push({
          key: PREFIX.panel + id,
          id,
          label: resolveLabel(options.label) ?? id,
          order: typeof options.order === 'number' ? options.order : 0,
          registrant: typeof entry.registrant === 'string' ? entry.registrant : '',
        })
      }
      rows.sort((left, right) => left.order - right.order)
      return rows
    }

    function hasPanelActions(ctx) {
      const stored = safeCall(() => ctx.slots.entriesOfSlot(PANEL_ACTIONS_SLOT))
      return Array.isArray(stored) && stored.length > 0
    }

    /**
     * Read one list slot from the raw ledger so our own shadow registration
     * does not erase the original entry from the settings list.
     */
    function readSlotRows(ctx, slot, prefix, excludeCore) {
      const stored = safeCall(() => ctx.slots.entries(slot))
      if (!Array.isArray(stored)) return []
      const rows = []
      const seen = new Set()
      for (const entry of stored) {
        const options = entry?.options
        const id = options?.id
        if (typeof id !== 'string' || id === '' || seen.has(id)) continue
        if (entry.registrant === SELF) continue
        if (excludeCore && OFFICIAL_CORE_IDS.has(id)) continue
        seen.add(id)
        rows.push({
          key: prefix + id,
          slot,
          id,
          label: resolveLabel(options.label) ?? id,
          order: typeof options.order === 'number' ? options.order : 0,
          registrant: typeof entry.registrant === 'string' ? entry.registrant : '',
        })
      }
      rows.sort((left, right) => left.order - right.order)
      return rows
    }

    function readComposer(ctx) {
      return COMPOSER_SLOTS.flatMap(({ slot, short }) =>
        readSlotRows(ctx, slot, PREFIX.composer + slot + '::', true).map((row) => ({
          ...row,
          short,
        })),
      )
    }

    /**
     * Read the right sidebar's start-page cards. `sidebarRightTabs` is a plain
     * service: `guide()` returns the flattened card list and `subscribe()`
     * notifies when tab types change.
     */
    function readGuide(registry) {
      if (registry === undefined || registry === null) return []
      const entries = safeCall(() => registry.guide())
      if (!Array.isArray(entries)) return []
      const rows = []
      const seen = new Set()
      for (const entry of entries) {
        const kind = entry?.kind
        if (typeof kind !== 'string' || kind === '' || seen.has(kind)) continue
        seen.add(kind)
        rows.push({
          key: PREFIX.guide + kind,
          id: kind,
          label: resolveLabel(entry.title) ?? kind,
          order: typeof entry.order === 'number' ? entry.order : 0,
          registrant:
            typeof entry.providerId === 'string' && entry.providerId !== '' ? entry.providerId : '',
        })
      }
      rows.sort((left, right) => left.order - right.order)
      return rows
    }

    function sameRows(left, right) {
      if (left.length !== right.length) return false
      for (let index = 0; index < left.length; index++) {
        const a = left[index]
        const b = right[index]
        if (
          a.key !== b.key ||
          a.id !== b.id ||
          a.slot !== b.slot ||
          a.short !== b.short ||
          a.label !== b.label ||
          a.order !== b.order ||
          a.registrant !== b.registrant
        ) {
          return false
        }
      }
      return true
    }

    /**
     * Shadow hidden ids in one list slot with a null component. The slot's
     * declaration may arrive after this plugin applies, so registration waits
     * inside `ctx.slots.inject` and tears down if the declaration collapses.
     */
    function installShadowSlot(ctx, slot, prefix, hiddenStore, isProtected) {
      return ctx.effect(
        () =>
          ctx.slots.inject(slot, () => {
            const shadows = new Map()
            let stopped = false

            const release = (id) => {
              const dispose = shadows.get(id)
              if (dispose === undefined) return
              shadows.delete(id)
              safeCall(dispose)
            }

            const acquire = (id) => {
              if (stopped || shadows.has(id)) return
              let registered = false
              const dispose = ctx.effect(() => {
                try {
                  const unregister = ctx.slots.register(
                    {
                      name: slot,
                      id,
                      order: 0,
                      priority: -1,
                      registrant: SELF,
                    },
                    ShadowEntry,
                  )
                  registered = true
                  return typeof unregister === 'function' ? unregister : () => {}
                } catch {
                  // One cell that cannot be taken must not take the plugin down.
                  return () => {}
                }
              }, 'entry-manager: shadow ' + slot + '/' + id)
              if (registered) shadows.set(id, dispose)
              else safeCall(dispose)
            }

            const reconcile = () => {
              if (stopped) return
              const wanted = new Set()
              for (const key of hiddenStore.getSnapshot()) {
                if (!key.startsWith(prefix)) continue
                const id = key.slice(prefix.length)
                if (id === '') continue
                if (typeof isProtected === 'function' && isProtected(id)) continue
                wanted.add(id)
              }
              for (const id of [...shadows.keys()]) if (!wanted.has(id)) release(id)
              for (const id of wanted) acquire(id)
            }

            reconcile()
            const stop = hiddenStore.subscribe(reconcile)
            return () => {
              stopped = true
              stop()
              for (const dispose of [...shadows.values()]) safeCall(dispose)
              shadows.clear()
            }
          }),
        'entry-manager: shadows ' + slot,
      )
    }

    /** Renders nothing; it exists only to shadow one footer or composer entry. */
    function ShadowEntry() {
      return null
    }

    /** One settings row: a title, optional metadata lines, and a switch. */
    function SwitchRow(props) {
      const { title, meta, description, checked, onToggle } = props
      const children = [
        h('span', { className: 'dem-label', title, key: 'title' }, title),
      ]
      if (meta !== undefined && meta !== '') {
        children.push(h('span', { className: 'dem-meta', key: 'meta' }, meta))
      }
      if (description !== undefined && description !== '') {
        children.push(h('span', { className: 'dem-meta dem-desc', key: 'desc' }, description))
      }
      return h(
        'div',
        { className: 'dem-row' },
        h('div', { className: 'dem-rowMain' }, children),
        h(
          'button',
          {
            type: 'button',
            role: 'switch',
            className: 'dem-switch',
            // Checked means visible: the switch mirrors what the entry does.
            'aria-checked': checked,
            'aria-label': title,
            onClick: onToggle,
          },
          h('span', { className: 'dem-knob' }),
        ),
      )
    }

    function rowMeta(t, row) {
      const parts = []
      if (row.registrant !== '') parts.push(t('registeredBy') + ': ' + row.registrant)
      if (row.label !== row.id) parts.push(row.id)
      return parts.join(' · ')
    }

    function shortForSlot(slot) {
      const match = COMPOSER_SLOTS.find((candidate) => candidate.slot === slot)
      return match === undefined ? slot : match.short
    }

    function describeStale(key, t) {
      if (key.startsWith(PREFIX.panel)) {
        const id = key.slice(PREFIX.panel.length)
        return {
          key,
          title: id === MORE_ID ? t('moreName') : id,
          meta: t('panelsTitle') + ' · ' + t('gone'),
        }
      }
      if (key.startsWith(PREFIX.footer)) {
        return {
          key,
          title: key.slice(PREFIX.footer.length),
          meta: t('footerTitle') + ' · ' + t('gone'),
        }
      }
      if (key.startsWith(PREFIX.guide)) {
        return {
          key,
          title: key.slice(PREFIX.guide.length),
          meta: t('guideTitle') + ' · ' + t('gone'),
        }
      }
      if (key.startsWith(PREFIX.composer)) {
        const rest = key.slice(PREFIX.composer.length)
        const separator = rest.indexOf('::')
        const slot = separator < 0 ? '' : rest.slice(0, separator)
        const id = separator < 0 ? rest : rest.slice(separator + 2)
        return {
          key,
          title: slot === '' ? id : slot + ' / ' + id,
          meta: t('composerTitle') + ' · ' + t(shortForSlot(slot)) + ' · ' + t('gone'),
        }
      }
      return { key, title: key, meta: t('gone') }
    }

    /**
     * The settings page: four groups of switches, plus any hidden record whose
     * entry is no longer registered. Standard slot props supply `usePanelInfo`,
     * so hiding the panel that is open right now can switch back to the
     * conversation instead of stranding the user on a hidden view.
     */
    function EntryManagerSection(props) {
      const {
        t,
        usePanelInfo,
        hiddenStore,
        panelStore,
        moreStore,
        footerStore,
        guideStore,
        composerStore,
        storageOkStore,
        toggle,
        forget,
        selectPanel,
      } = props

      const hidden = React.useSyncExternalStore(hiddenStore.subscribe, hiddenStore.getSnapshot)
      const panels = React.useSyncExternalStore(panelStore.subscribe, panelStore.getSnapshot)
      const moreAvailable = React.useSyncExternalStore(moreStore.subscribe, moreStore.getSnapshot)
      const footers = React.useSyncExternalStore(footerStore.subscribe, footerStore.getSnapshot)
      const guides = React.useSyncExternalStore(guideStore.subscribe, guideStore.getSnapshot)
      const composers = React.useSyncExternalStore(composerStore.subscribe, composerStore.getSnapshot)
      const storageOk = React.useSyncExternalStore(storageOkStore.subscribe, storageOkStore.getSnapshot)
      const activePanelId = usePanelInfo((info) => info.activePanelId)

      const hiddenSet = new Set(hidden)
      const [activeTab, setActiveTab] = React.useState(TAB_KEYS[0])

      const selectTab = (key, focus) => {
        setActiveTab(key)
        if (!focus) return
        safeCall(() => {
          const element = document.getElementById('dem-tab-' + key)
          if (element && typeof element.focus === 'function') element.focus()
        })
      }

      const onTabKeyDown = (event) => {
        const current = TAB_KEYS.indexOf(activeTab)
        let next
        if (event.key === 'ArrowRight') next = (current + 1) % TAB_KEYS.length
        else if (event.key === 'ArrowLeft') next = (current - 1 + TAB_KEYS.length) % TAB_KEYS.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = TAB_KEYS.length - 1
        else return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        selectTab(TAB_KEYS[next], true)
      }

      const tabs = [
        { key: 'panels', label: t('tabPanels'), count: panels.length + (moreAvailable ? 1 : 0) },
        { key: 'footers', label: t('tabFooters'), count: footers.length },
        { key: 'guides', label: t('tabGuides'), count: guides.length },
        { key: 'composers', label: t('tabComposers'), count: composers.length },
      ]

      const tabList = h(
        'div',
        { className: 'dem-tabs', role: 'tablist', 'aria-label': t('tabsLabel') },
        tabs.map((tab) =>
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              id: 'dem-tab-' + tab.key,
              className: 'dem-tab',
              key: tab.key,
              'aria-selected': activeTab === tab.key,
              'aria-controls': 'dem-tabpanel-' + tab.key,
              tabIndex: activeTab === tab.key ? 0 : -1,
              onClick: () => selectTab(tab.key, false),
              onKeyDown: onTabKeyDown,
            },
            tab.label,
            h('span', { className: 'dem-tabCount', 'aria-hidden': true }, tab.count),
          ),
        ),
      )

      const tabPanel = (key, children) =>
        h(
          'div',
          {
            className: 'dem-tabpanel',
            key,
            role: 'tabpanel',
            id: 'dem-tabpanel-' + key,
            'aria-labelledby': 'dem-tab-' + key,
            hidden: activeTab !== key,
          },
          children,
        )

      const liveKeys = new Set()
      for (const row of panels) liveKeys.add(row.key)
      if (moreAvailable) liveKeys.add(PREFIX.panel + MORE_ID)
      for (const row of footers) liveKeys.add(row.key)
      for (const row of guides) liveKeys.add(row.key)
      for (const row of composers) liveKeys.add(row.key)

      const total =
        panels.length +
        (moreAvailable ? 1 : 0) +
        footers.length +
        guides.length +
        composers.length
      const hiddenLive = hidden.filter((key) => liveKeys.has(key)).length
      const stale = hidden.filter((key) => !liveKeys.has(key)).map((key) => describeStale(key, t))

      const onPanelToggle = (id) => {
        const key = PREFIX.panel + id
        const hiding = !hiddenSet.has(key)
        toggle(key)
        if (hiding && id === activePanelId) selectPanel(null)
      }

      const renderGroup = (key, title, hint, children) =>
        h(
          'section',
          { className: 'dem-group', key },
          h('h3', { className: 'dem-groupTitle' }, title),
          h('p', { className: 'dem-groupHint' }, hint),
          h('div', { className: 'dem-card' }, children),
        )

      const panelRows = panels.map((row) =>
        h(SwitchRow, {
          key: row.key,
          title: row.label,
          meta: rowMeta(t, row),
          checked: !hiddenSet.has(row.key),
          onToggle: () => onPanelToggle(row.id),
        }),
      )
      if (moreAvailable) {
        const key = PREFIX.panel + MORE_ID
        panelRows.push(
          h(SwitchRow, {
            key,
            title: t('moreName'),
            meta: '',
            description: t('moreDesc'),
            checked: !hiddenSet.has(key),
            onToggle: () => onPanelToggle(MORE_ID),
          }),
        )
      }
      if (panelRows.length === 0) {
        panelRows.push(h('p', { className: 'dem-empty', key: 'empty' }, t('empty')))
      }

      const footerRows = footers.map((row) =>
        h(SwitchRow, {
          key: row.key,
          title: row.label,
          meta: rowMeta(t, row),
          checked: !hiddenSet.has(row.key),
          onToggle: () => toggle(row.key),
        }),
      )
      if (footerRows.length === 0) {
        footerRows.push(h('p', { className: 'dem-empty', key: 'empty' }, t('empty')))
      }

      const guideRows = guides.map((row) =>
        h(SwitchRow, {
          key: row.key,
          title: row.label,
          meta: rowMeta(t, row),
          checked: !hiddenSet.has(row.key),
          onToggle: () => toggle(row.key),
        }),
      )
      if (guideRows.length === 0) {
        guideRows.push(h('p', { className: 'dem-empty', key: 'empty' }, t('empty')))
      }

      const composerRows = []
      if (composers.length === 0) {
        composerRows.push(h('p', { className: 'dem-empty', key: 'empty' }, t('emptyComposer')))
      } else {
        for (const { slot, short } of COMPOSER_SLOTS) {
          const groupRows = composers.filter((row) => row.slot === slot)
          if (groupRows.length === 0) continue
          composerRows.push(
            h(
              'div',
              { className: 'dem-subgroup', key: slot },
              h('div', { className: 'dem-subTitle' }, t(short)),
              groupRows.map((row) =>
                h(SwitchRow, {
                  key: row.key,
                  title: row.label,
                  meta: rowMeta(t, row),
                  checked: !hiddenSet.has(row.key),
                  onToggle: () => toggle(row.key),
                }),
              ),
            ),
          )
        }
      }

      const staleRows = stale.map((item) =>
        h(
          'div',
          { className: 'dem-row', key: item.key },
          h(
            'div',
            { className: 'dem-rowMain' },
            h('span', { className: 'dem-label', title: item.title }, item.title),
            h('span', { className: 'dem-meta' }, item.meta),
          ),
          h(
            'button',
            { type: 'button', className: 'dem-remove', onClick: () => forget(item.key) },
            t('remove'),
          ),
        ),
      )

      return h(
        'div',
        { className: 'dem-root' },
        h(
          'div',
          { className: 'dem-head' },
          h('h2', { className: 'dem-title' }, t('title')),
          h('p', { className: 'dem-intro' }, t('intro')),
          h('p', { className: 'dem-stats' }, t('stats', { total, hidden: hiddenLive })),
        ),
        storageOk
          ? null
          : h('p', { className: 'dem-warning', role: 'status' }, t('saveFailed')),
        h(
          'div',
          { className: 'dem-tabbox' },
          tabList,
          tabPanel('panels', renderGroup('panels', t('panelsTitle'), t('panelsHint'), panelRows)),
          tabPanel('footers', renderGroup('footers', t('footerTitle'), t('footerHint'), footerRows)),
          tabPanel('guides', renderGroup('guides', t('guideTitle'), t('guideHint'), guideRows)),
          tabPanel('composers', renderGroup('composers', t('composerTitle'), t('composerHint'), composerRows)),
        ),
        stale.length > 0
          ? renderGroup('stale', t('staleTitle'), t('staleHint'), staleRows)
          : null,
      )
    }

    /** Main-area host for the same manager page, laid out for the centre column. */
    function EntryManagerPanel(props) {
      return h('div', { className: 'dem-panel' }, h(EntryManagerSection, props))
    }

    /** The settings navigation glyph, addressed by the matching section id. */
    function SettingsIcon(props) {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: props.size,
          height: props.size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('rect', { x: 3, y: 4, width: 6, height: 16, rx: 1.5 }),
        h('path', { d: 'M13 7h8M13 12h8M13 17h5' }),
      )
    }

    /**
     * Wire the plugin: migrate/load choices, keep the four ledgers fresh, keep
     * the panel/guide stylesheets and the footer/composer shadows in step, and
     * contribute the single settings page and its icon.
     * @param ctx - Client root context.
     */
    function apply(ctx) {
      // Other built-in languages fall back to English rather than raw keys.
      ctx.effect(
        () => ctx.locale.register(NS, { zh, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en }),
        'entry-manager: dictionaries',
      )
      const t = ctx.locale.bind(NS)

      ctx.effect(() => {
        const style = ensureStyle(PAGE_STYLE_ID, PAGE_CSS)
        return () => removeStyle(style)
      }, 'entry-manager: page stylesheet')

      const initial = loadHidden()
      const hiddenStore = createStore(initial.ids)
      const storageOkStore = createStore(initial.ok)
      const panelStore = createStore([])
      const moreStore = createStore(false)
      const footerStore = createStore([])
      const guideStore = createStore([])
      const composerStore = createStore([])

      const persist = (next) => {
        hiddenStore.set(next)
        storageOkStore.set(writeHidden(next))
      }
      const toggle = (key) => {
        const current = hiddenStore.getSnapshot()
        const next = current.includes(key)
          ? current.filter((value) => value !== key)
          : [...current, key]
        persist(next)
      }
      const forget = (key) => {
        const current = hiddenStore.getSnapshot()
        if (!current.includes(key)) return
        persist(current.filter((value) => value !== key))
      }

      // Panel rows: the live sidebar ledger plus whether its More button exists.
      const refreshPanels = () => {
        const next = readPanels(ctx)
        if (!sameRows(next, panelStore.getSnapshot())) panelStore.set(next)
        const moreAvailable = next.length > 0 && hasPanelActions(ctx)
        if (moreAvailable !== moreStore.getSnapshot()) moreStore.set(moreAvailable)
      }
      ctx.effect(() => {
        refreshPanels()
        const stops = [
          safeSubscribe(() => ctx.slots.subscribe(PANEL_SLOT, refreshPanels)),
          safeSubscribe(() => ctx.slots.subscribe(PANEL_ACTIONS_SLOT, refreshPanels)),
          safeSubscribe(() => ctx.locale.subscribe(refreshPanels)),
        ]
        return () => {
          for (const stop of stops) stop()
        }
      }, 'entry-manager: panel ledger')

      // Panel rows: a stylesheet, because the sidebar paints those buttons.
      ctx.effect(() => {
        const style = ensureStyle(PANEL_STYLE_ID, '')
        const paint = () => {
          const css = buildPanelCss(
            idsWithPrefix(hiddenStore.getSnapshot(), PREFIX.panel),
            panelStore.getSnapshot(),
          )
          if (style.textContent !== css) style.textContent = css
        }
        paint()
        const stops = [hiddenStore.subscribe(paint), panelStore.subscribe(paint)]
        return () => {
          for (const stop of stops) stop()
          removeStyle(style)
        }
      }, 'entry-manager: panel stylesheet')

      // Footer rows: read the raw ledger so shadows never hide the switch row.
      const refreshFooter = () => {
        const next = readSlotRows(ctx, FOOTER_SLOT, PREFIX.footer, false)
        if (!sameRows(next, footerStore.getSnapshot())) footerStore.set(next)
      }
      ctx.effect(() => {
        refreshFooter()
        const stops = [
          safeSubscribe(() => ctx.slots.subscribe(FOOTER_SLOT, refreshFooter)),
          safeSubscribe(() => ctx.locale.subscribe(refreshFooter)),
        ]
        return () => {
          for (const stop of stops) stop()
        }
      }, 'entry-manager: footer ledger')

      // Composer rows: read every managed list slot from the raw ledger.
      const refreshComposer = () => {
        const next = readComposer(ctx)
        if (!sameRows(next, composerStore.getSnapshot())) composerStore.set(next)
      }
      ctx.effect(() => {
        refreshComposer()
        const stops = [
          ...COMPOSER_SLOTS.map(({ slot }) =>
            safeSubscribe(() => ctx.slots.subscribe(slot, refreshComposer)),
          ),
          safeSubscribe(() => ctx.locale.subscribe(refreshComposer)),
        ]
        return () => {
          for (const stop of stops) stop()
        }
      }, 'entry-manager: composer ledger')

      // Footer rows: shadowed through the ledger, so a toggle is a registration.
      installShadowSlot(ctx, FOOTER_SLOT, PREFIX.footer, hiddenStore)

      // Composer rows: one shadow reconciler per managed slot. Official core
      // dock entries are never shadowed, even if an old key names them.
      for (const { slot } of COMPOSER_SLOTS) {
        installShadowSlot(
          ctx,
          slot,
          PREFIX.composer + slot + '::',
          hiddenStore,
          (id) => OFFICIAL_CORE_IDS.has(id),
        )
      }

      // Right start-page cards: a stylesheet driven by the sidebarRightTabs
      // service. Wait for the SERVICE, not the slot declaration: the host may
      // declare `sidebar.right.pane.tab` before it provides the service.
      ctx.effect(() => {
        if (typeof ctx.inject !== 'function') return
        let teardown = () => {}
        const fiber = ctx.inject([GUIDE_SERVICE], (injected) => {
          const registry = safeCall(() => injected.get(GUIDE_SERVICE))
          if (registry === undefined || registry === null) return
          // A re-provided service must not stack a second set of subscriptions.
          teardown()
          const style = ensureStyle(GUIDE_STYLE_ID, '')
          const refresh = () => {
            const next = readGuide(registry)
            if (!sameRows(next, guideStore.getSnapshot())) guideStore.set(next)
          }
          const paint = () => {
            const css = buildGuideCss(idsWithPrefix(hiddenStore.getSnapshot(), PREFIX.guide))
            if (style.textContent !== css) style.textContent = css
          }
          const sync = () => {
            refresh()
            paint()
          }
          sync()
          const stops = [
            hiddenStore.subscribe(paint),
            safeSubscribe(() => registry.subscribe(sync)),
            safeSubscribe(() => ctx.locale.subscribe(refresh)),
          ]
          teardown = () => {
            for (const stop of stops) stop()
            teardown = () => {}
            removeStyle(style)
          }
        })
        return () => {
          teardown()
          safeCall(() => fiber && typeof fiber.dispose === 'function' && fiber.dispose())
        }
      }, 'entry-manager: guide cards')

      const pageInject = () => ({
        hiddenStore,
        panelStore,
        moreStore,
        footerStore,
        guideStore,
        composerStore,
        storageOkStore,
        toggle,
        forget,
        selectPanel: (id) => safeCall(() => ctx.layout.selectPanel(id)),
      })

      ctx.effect(
        () =>
          ctx.slots.inject('settings.section.icon', () =>
            ctx.slots.register(
              {
                name: 'settings.section.icon',
                id: SELF,
                order: 30,
                locale: NS,
              },
              SettingsIcon,
            ),
          ),
        'entry-manager: settings icon',
      )

      ctx.effect(
        () =>
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              {
                name: 'settings.section',
                id: SELF,
                order: 30,
                label: () => t('navLabel'),
                locale: NS,
                inject: pageInject,
              },
              EntryManagerSection,
            ),
          ),
        'entry-manager: settings section',
      )

      // The left-sidebar "Entry manager" row. A `sidebar.panellist` id opens
      // the root-scoped `main` cell with the same key, so the click lands on
      // the manager page in the centre column instead of the settings dialog.
      // Both slots wait for their declarations: ui-layout and ui-sidebar may
      // activate after this bundle.
      ctx.effect(
        () =>
          ctx.slots.inject('main', () =>
            ctx.slots.register(
              {
                name: 'main',
                key: PANEL_ID,
                locale: NS,
                registrant: SELF,
                inject: pageInject,
              },
              EntryManagerPanel,
            ),
          ),
        'entry-manager: main panel',
      )

      ctx.effect(
        () =>
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 40,
                label: () => t('navLabel'),
                locale: NS,
                registrant: SELF,
              },
              SettingsIcon,
            ),
          ),
        'entry-manager: sidebar entry',
      )
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply,
    }
  },
})
