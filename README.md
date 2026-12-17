# dsh-entry-manager

> 开发说明：本插件由 DeepSeek v4.1 Flash 1214 独立完成，没有经过人类审查或手动修改。
>
> Development note: this plugin was developed independently by DeepSeek v4.1 Flash 1214, without human review or manual edits.

管理 DSH 里由插件注入的入口。设置页「入口管理」把四类入口分成四个标签页：顶部是标签栏（每个标签带该类入口的数量），下方只显示当前选中的那一类卡片，点击标签或按方向键、Home、End 切换。四类入口是：

- 左侧栏顶部的全局面板图标（「插件」「自动化任务」以及其它插件注册的入口），包含面板列表末尾的「更多」菜单。
- 左侧栏底部设置按钮旁边那排操作。
- 右侧栏打开时开始页的卡片网格。
- 输入栏工具行和模型菜单里的入口：`conversation.input.left`、`conversation.input.right`、`conversation.input.dock`、`conversation.input.model.options`。

每个入口显示名称、注册者和 id，一个开关控制显示或隐藏。开关打开表示显示，关掉立即隐藏。选择保存在本机浏览器的 localStorage，重启后继续生效。

标签页切换只影响当前看到哪一类，不会丢掉其它标签页里的选择；「已不存在的记录」始终显示在标签栏下方，与当前选中的标签无关。

## 安装

从 npm 安装：

```
dsh plugin --profile desktop add dsh-entry-manager
```

从本地目录安装（开发调试用）：

```
dsh plugin --profile desktop add D:\dsh-plugins\dsh-entry-manager
```

启用后设置里会多出「入口管理」一页。

## 管理范围

**左侧栏面板图标**：列表来自 `sidebar.panellist` 当前实际渲染的条目。「更多」菜单只有侧栏确实显示它时才出现在设置页。输入栏只管理上面四个插件可注册的列表槽位，官方核心条目 `todo`、`goal`、`queue` 会被排除，不会列出，也不会被遮蔽；权限修改、模型选择、计划模式等官方单控件不在范围内。

**右侧栏开始页卡片**：只隐藏卡片本身。已经打开的页签、右侧栏的收起和全屏按钮都不受影响。右侧开始页自己的「更多」卡片不在管理范围内。

**输入栏入口**：官方输入框读取的就是这四个列表槽位，隐藏后输入框里对应的入口随之消失。第三方输入框如果也读同一份槽位账本，会按同样规则得到遮蔽结果。

## 做法

- **左侧栏面板**：DSH 把每个入口画成带 `aria-label` 的按钮，按钮在 `panelEntry` 包装盒里。插件写一条样式表，按 `aria-label` 命中按钮，同时隐藏整个 `panelEntry` 包装盒，避免留下空位或悬停时冒出的取消固定按钮。「更多」按钮是面板列表里唯一带 `aria-haspopup="menu"` 的按钮，单独定位。切换语言后标签变化，样式表会跟着更新。
- **左侧栏底部操作和输入栏**：这些条目是列表槽位里的完整组件。隐藏时用相同 id、`priority: -1` 再注册一个渲染 `null` 的影子条目，渲染时只认优先级更低的影子，原条目不再出现。设置页读取原始账本并过滤掉插件自己的影子，所以隐藏后的条目仍在列表里，开关能翻回来。槽位声明晚于本插件启动时，注册会等 `ctx.slots.inject` 的回调，不会把插件拖成失败状态。
- **右侧开始页卡片**：`sidebarRightTabs` 是普通服务，登记每种标签类型，宿主据此画开始页卡片。每张卡片带 `data-sidebar-right-guide-entry=<kind>`，外层是 `entryCell` 包装盒。插件用 `ctx.inject(['sidebarRightTabs'], ...)` 等服务出现，再写样式表同时隐藏卡片和包装盒，避免留下空隙。
- **本地存储**：所有选择存在一个键 `dsh-entry-manager:hidden` 里，条目键形如 `panel::id`、`footer::id`、`guide::kind`、`composer::slot::id`。

## 从旧版配置迁移

如果你之前用过 `dsh-sidebar-manager` 或 `dsh-composer-manager`，第一次加载时如果 `dsh-entry-manager:hidden` 还不存在，会读取它们留下的四个 localStorage 键：

- `dsh-sidebar-manager:hidden`
- `dsh-sidebar-manager:footer-hidden`
- `dsh-sidebar-manager:guide-hidden`
- `dsh-composer-manager:hidden`

旧选择会合并去重后写入新键，旧键保持原样，不会被删除或改写。新键已经存在时不再读取旧键，所以清空所有选择后不会又被旧配置恢复。

如果某个旧条目现在没有插件注册了，它会留在设置页底部的「已不存在的记录」里，可以单独删除。

## 注意

- 这里只控制入口是否显示，不改变插件本身的功能状态。例如隐藏输入栏里的设计台按钮后，设计工具默认仍然可用；要按会话停用设计工具，请直接点输入框里原来的「设计台」开关。隐藏入口也不会停用插件的命令、侧栏面板等功能。
- 隐藏当前正在查看的左侧栏面板时，插件会切回对话，避免停在入口已经看不见的页面上。被隐藏的左侧栏面板仍然可以通过「更多」菜单、快捷键或程序化跳转打开，除非把「更多」菜单也关掉。
- 左侧栏面板按 `aria-label` 定位，如果两个面板显示完全相同的标签，它们会一起隐藏。宿主以后改动侧栏的类名或属性时，需要同步调整 `buildPanelCss` 和 `buildGuideCss` 里的选择器。

## 还原

开关打开即恢复。停用或卸载插件时，样式表会被移除，槽位遮蔽会随 effect 注销，设置页和图标一起消失，不需要刷新，也不会改动其它插件的文件或注册。

## 测试

`test/client.test.mjs` 在 Node 里模拟模块加载器、React、localStorage、样式表和 DSH 槽位账本，覆盖旧配置迁移、四类入口的显示与隐藏、标签页切换与键盘导航、官方核心条目保护、语言切换、迟到槽位、右侧服务晚到与重新提供、失效记录清理、存储失败提示和卸载清理。

```
node test/client.test.mjs
```

## 发布新版本

1. 修改 `package.json` 里的 `version`，比如从 `0.1.0` 改成 `0.1.1`。
2. 提交并推送：`git add . && git commit -m "v0.1.1" && git push`。
3. 推送版本标签：`git tag v0.1.1 && git push origin v0.1.1`。

推送 `v*` 标签后，GitHub Actions 会运行 `.github/workflows/publish.yml`：先执行测试，通过后发布到 npm 官方源。仓库的 Secrets 里需要配置一个名为 `NPM_TOKEN` 的 npm 访问令牌（Granular Access Token，勾选对 `dsh-entry-manager` 包的读写权限）。
