# 前端模块化计划

设计日期：2026-11-26。状态：第 1–7 步已实装。第 8 步已实装：`app.js` 已包进 IIFE，快速录入、词汇网络、来源补全与词源编辑、释义表单、词条详情与编辑已拆出，词条列表与筛选留在壳层。剩下的是把仍然有效的约定（目录分层、页面描述对象、浮层栈、文件形态检查）迁入 [App Shell Specification](APP_SHELL_SPEC.md) 和交接文档的仓库速览，删除本文。

本计划不换技术栈：保持原生 JS、无构建、无 npm 依赖，不改用 ES modules，不引入框架或自制的组件、响应式系统。目标是给现有代码定下分层、模块和接口，使一个页面的渲染、保存和离开行为只登记一次，跨层依赖在代码里显式可见。

## 1. 问题

### 1.1 现状

- `app.js` 约 8600 行，顶层声明约 548 个（函数约 437 个，`let` 约 42 个，`const` 约 69 个），整个文件包在一个 IIFE 里，这些名字不进入全局作用域。`elements` 集中存放 114 个 DOM 引用，覆盖所有页面。
- `app/` 下除 `core` 外有七个部件，`components/morphology-view.js`（`MorphologyView`，词条侧形态：只读表格、详情区段的 HTML、词条编辑器）、`components/report-view.js`（`ReportView`，分析页与质量检查共用的卡片、标签链接和动作登记）、`components/gloss-view.js`（`GlossView`，语料页与词条例句共用的 Gloss 渲染与输入）、`components/quick-entry.js`（`QuickEntry`，快速录入浮层）、`components/lexical-network.js`（`LexicalNetwork`，词汇网络浮层）、`components/source-editor.js`（`SourceEditor`，来源卡片与来源补全）和 `components/definition-form.js`（`DefinitionForm`，完整编辑与局部编辑共用的释义表单），后四个在第 8 步从 `app.js` 拆出，以及十一个页面：`pages/morphology-template-page.js`（“形态表格”页）与形态视图同是形态重做阶段 2 新写的文件，`pages/docs-page.js`（“语言文档”页）、`pages/morphology-functions-page.js`（“形态函数”页）、`pages/ipa-page.js`（“IPA”页）、`pages/settings-page.js`（“其他设置”页）、`pages/manager-page.js`（“词典管理”页）、`pages/tags-page.js`（“标签”页）、`pages/analysis-page.js`（“数据分析”页）、`pages/quality-page.js`（“质量检查”页）和 `pages/corpus-page.js`（“语料库”页）在第 7 步从 `app.js` 迁出，`pages/editor-page.js`（“词条编辑”页）在第 8 步迁出。它们都不引用 `app.js` 的名字，所需的壳层能力经 `init(shell)` 传入（3.1）。

### 1.2 耦合点

**壳层逐页分派。** 应用共有 11 个页面（`editor`、`manager`、`settings`、`docs`、`corpus`、`morphology-functions`、`morphology-tables`、`ipa`、`tags`、`analysis`、`quality`）。渲染、语言刷新、离开检查、保存快捷键和退出处理已经由页面注册表分派（3.2），壳层仍直接处理以下几处：

- 异步结果：`loadAnalysisQuery()` 返回后刷新形态模板页（经它的 `commands.renderDerived`）或分析页（经它的 `commands.queryLoaded`）。
- 跨页入口：分析页打开指定模板（经模板页的 `commands.openTable`）；词条详情、完整编辑和质量检查打开指定语料（经语料页的 `commands.openItem`）。
- 页面清单与 DOM 切换：`ensureValidAppState()` 的合法页面列表、`renderView()` 的面板切换、`renderAvailability()` 的无词典提示与面板显隐（含文档的保存按钮）、`restoreProcessScroll()` 的滚动恢复（文档的编辑框和预览经文档页的 `commands.restorePaneScroll`）、页面标题。这几处仍在壳层；`activateFilter()` 绕过 `showView()` 直接给 `state.activeView` 赋值，也保持原样。

**测试只能切片。** `scripts/check-editor-saves.js` 用 `app.slice(app.indexOf("function …"), …)` 按函数名切出退出与页面切换的代码，放进 VM 测试；函数换了位置或顺序，测试就要跟着改边界。文档页和语料页已改为加载页面文件、经描述对象驱动（3.4）。

## 2. 目标与不做的事

目标：

- 每个页面的渲染、语言刷新、离开检查、保存快捷键和退出处理只登记一次，壳层不再读页面的内部状态。新增页面仍要在页面清单、导航和 `index.html` 中登记。
- 打开的浮层组成一个栈，按键只由栈顶决定。
- 页面文件的私有函数不进入全局；页面需要的词条区与壳层能力由显式传入的接口提供。
- 逐步把基础设施和页面移出 `app.js`，每一步都能单独提交、单独验证。

不做：

- 不一次性重写 `app.js`；词条区在第 8 步按边界清楚的程度逐块拆出，词条列表与筛选是否拆出最后再定。
- 不改用 ES modules，不引入构建、TypeScript 工具链或 npm 依赖。
- 不建通用事件总线、响应式 store、虚拟 DOM、快捷键注册表或源码依赖扫描器（理由见第 4 节）。
- 不拆 `styles.css`。`scripts/check-style-contract.js` 直接读取它，样式分文件另做。
- 不统一各浮层关闭后的焦点去向，也不处理抽屉打开时限制背景焦点；这两项属于[触摸、焦点与无障碍计划](TOUCH_FOCUS_A11Y_PLAN.md)第 6 节。

## 3. 方案

### 3.1 分层与加载顺序

```
lib/              纯模型与自成一体的浏览器模块（不变）：不依赖 app，可在 Node 中测试
app/core/         基础设施：i18n、HTML 与 DOM 工具、API 客户端、对话框与 toast、
                  页面注册表、浮层栈
app/components/   多处共用的界面部件，例如形态视图（词条详情、编辑器和模板页试算都用）
app/pages/        每个页面一个文件，加载时向注册表登记
app.js            壳层：启动、导航、词典切换；词条列表、详情和编辑器
```

`index.html` 按 lib → `app/core` → `app/components` → `app/pages` → `app.js` 的顺序加载。依赖只能指向更早加载的层；页面和部件要用 `app.js` 的能力时，通过 `init(shell)` 传入的接口（3.5）。

文件形态：

- **core 文件**是普通脚本，顶层声明就是它提供的接口（与现在 `app.js` 的写法一致）。只供内部使用的辅助函数放进闭包，不留在顶层。core 不引用 `app.js`、部件或页面的标识符；core 依赖的状态（例如当前语言）随 core 一起移入。
- **部件文件**是一个 IIFE，顶层只声明一个名字，即它的命名空间对象，例如 `const MorphologyView = (() => { …; return { renderDisplay, createEditor, editorFor }; })();`。
- **页面文件**是一个不声明顶层名字的 IIFE，只通过 `appPages.register()` 交出页面描述对象（3.2）。
- 所有 `app/` 文件在加载时只做声明和登记，不访问 DOM、不调用 `app.js`。DOM 查询和事件绑定放在 `init(shell)` 里，由 `app.js` 启动时调用。`scripts/check-dictionary-data-model.js` 已在没有 DOM 的 VM 中按页面顺序加载 `app.js` 之前的全部脚本，这条约束因此会被现有检查覆盖。
- 每个新文件加入 `lib/static-server.js` 的公开静态文件清单。
- 迁出的页面在 `init()` 里从自己的根节点查询 DOM 并自己保存引用，对应的键从 `elements` 删除。

**现行设计（core）**：`app/core/` 按加载顺序是：

| 文件 | 接口 |
| --- | --- |
| `i18n.js` | `currentLanguage`、`t`、`formatText`、`aText`；文案表在闭包内。`currentLanguage` 由壳层在读入偏好和切换语言时赋值 |
| `dom.js` | `escapeHtml`、`isSaveShortcutEvent`、`submitFormFromSaveShortcut`（配置表单页的 `handleSaveShortcut` 共用）；重绘后按 `data-focus-key` 找回焦点的 `captureFocusKey`、`restoreFocusKey`（分析页与质量检查共用）；边缘渐隐 `scheduleEdgeFade`、`syncEdgeFades`、`updateEdgeFade`、`revealCheckedSegment`、`initEdgeFades`；文本框自动增高 `observeAutoHeightTextareas`、`initAutoHeightTextareas` |
| `page-registry.js` | `appPages`（3.2） |
| `overlays.js` | `appOverlays`（3.3） |
| `dialogs.js` | `appConfirm`、`appTextPrompt`、`appEditSwitchPrompt`、`appInfoDialog`、`showToast`、`showSideDrawer`、`hideSideDrawer`、`initDialogs` |
| `api.js` | `api`、`apiErrorToastMessage`、`showApiErrorToast`、`searchNormalizationValidationMessage` |
| `context-menu.js` | `showContextMenu`、`closeContextMenu` |

需要 DOM 的三项由 `app.js` 在组装完 `elements` 后立即初始化：`initDialogs({ tooltip, hideTooltip })` 查询对话框和 toast 的节点并绑定按钮，app tooltip 属于壳层（它的显示条件读导航状态），由参数传入，抽屉打开时与 toast 一起移入；`initEdgeFades()` 创建尺寸观察器，并在捕获阶段监听滚动；`initAutoHeightTextareas()` 创建带 `data-auto-height` 的文本框共用的尺寸观察器（只在宽度变化时重算高度），并在 `document` 上委托它们的输入。文本框渲染后由渲染方调用 `observeAutoHeightTextareas(root)`，当即算好高度并开始观察；重算时先把高度设为 `auto` 再量，祖先的滚动位置随后恢复。`showContextMenu()` 在页面滚动时关闭，另由调用方用 `scrollContainers` 给出菜单所在的列表：词条菜单传词条列表，语料菜单传语料列表。测量粘性高度的 `measureStickySidebarHeights()`、`measureStickyViewHeader()` 读工作区和移动端外壳，属于壳层布局，留在 `app.js`。

**现行设计（部件与页面）**：

- `app/components/morphology-view.js` 声明 `MorphologyView`，交出 `init`；给 `app.js` 的 `displayHtml(entry, morphology)`、`createEditor(host, entry, previewEntry)`、`editorFor(host)`；给模板页的 `readonlyTableHtml`、`contextLabeler`、`menuPosition`、`isMenuKey`、`tableChoices`、`tableTitleHtml`、`tableTitleText`。它只从壳层取 `activeDictionary`，由 `app.js` 在 `initEdgeFades()` 之后调用 `MorphologyView.init({ activeDictionary })` 传入。部件只生成详情区段的 HTML，写入 `displayMorphologySection` 的 `renderMorphologyDisplay()` 属于词条详情，留在 `app.js`。
- `app/components/report-view.js` 声明 `ReportView`，交出 `card(title, body, options)`（分析卡片；`destinationPage` 加“详情”按钮，`actions` 放进卡片标题行）、`tagManagerLink(tags, className)`（在标签页打开这些标签的图标按钮）、`entryAction(entryId)` 和 `createActionRegistry()`。登记表把控件要执行的动作写进 HTML：词条动作写成 `data-entry-id`，筛选动作留在登记表里、控件带 `data-active-filter-id`，点击时由页面用 `get(id)` 取回，每次重绘前 `clear()`。分析页与质量检查各有一份登记表，原先共用的一个 `Map` 和计数器删除。部件不需要壳层能力，没有 `init`。
- `app/components/gloss-view.js` 声明 `GlossView`，是语料页、词条详情与完整编辑的例句共用的 Gloss 渲染与输入：`exampleHtml(content, settings)`（例句；解析不完整时按原文显示并附第一条原因）、`bodyHtml(gloss, settings, { marked })`（序言、按项对齐的 `\gla`／`\glb`／`\glc` 和自由翻译；`marked` 给每一项和每个词标上来源位置，供语料预览的 `Ctrl`/`Cmd` + 点击定位）、`markedWordsHtml()`、`styleClassNames(key, settings)`、`inlineHtml()`、`sourceLines()`、`issueText(issue)`（质量检查的问题文案也用）、`parseHintHtml(issues)`、`formatToolsHtml()`（格式按钮）、`applyInlineMark(textarea, command)`，以及 `app.js` 挂在 `document` 的 `beforeinput` 上的 `handleBraceInput(event)`（成对花括号）和主键盘处理里的 `handleFormatShortcut(event)`（`Ctrl`/`Cmd` + `B`／`I`／`K`）；后两项只作用于带 `data-gloss-format` 的输入框。解析用 `window.ConlexiconGloss`。部件不需要壳层能力，没有 `init`；Gloss 样式由调用方传入，词条区渲染例句时传 `dictionarySettings()`。
- `app/components/quick-entry.js` 声明 `QuickEntry`，交出 `init(shell)`、`open()`（新建词条按钮和 `Ctrl`/`Cmd` + `Enter` 经 `startNewEntry()` 调用）和 `hasDraft()`（关闭浏览器时的提示）。部件负责浮层的字段、提示与建议（IPA、上次的标签）、释义标签行、按键、提交、转到完整编辑、关闭时的未提交检查，以及“最近创建”列表的分页加载；草稿、浮层栈的层和最近列表的状态是部件的私有变量。`init(shell)` 创建决定“最近创建”是否并排显示的媒体查询，查询浮层的 14 个节点并绑定事件；`app.js` 在页面的 `init` 之前调用它。`shell` 共 25 项：`activeDictionary`、`activeDictionaryId`、`activeView`、`backendAvailable`、`dictionarySettings`、`showView`、`closeMobileDrawers`、`confirmUnsavedChanges`、`ENTRY_QUERY_WINDOW_PAGE_SIZE`、`parseTagListText`、`serializeTagList`、`arrangedTags`、`generateIpaFromLemma`、`createEntryDraft`、`entrySaveRequirementMessage`、`entryApiPayload`、`applySavedEntryResponse`、`resetEntryReadStateAfterSave`、`renderAfterEntryCreated`（提交后重绘，完整编辑或局部编辑打开时保留编辑区）、`beginNewEntry`、`focusLemmaInput`、`switchToEntry`、`definitionSummaryItemHtml`、`entryDefinitionSummaryItems`、`entryOwnPartText`。浮层的 14 个键已从 `elements` 删除。
- `app/components/lexical-network.js` 声明 `LexicalNetwork`，交出 `init(shell)`；给 `app.js` 的 `render()`（编辑页的 `render` 与 `renderLocale`、切换词条时调用）、`scheduleLayout()`（窗口尺寸变化时调用，下一帧重排）和 `relationLoaded(entryId)`（词条关系加载完成时调用，网络正显示该词条就重绘）。部件负责打开与关闭、在相邻词条间移动、SVG 场景的构建与布局（宽度不足 720px 时纵向排列）、节点与连线的过渡动画和加载状态；当前词条、浮层栈的层和场景是部件的私有变量。词条关系的缓存与请求留在壳层，部件经 `shell.entryRelationStateForEntry()` 读取；词条悬停卡片 `entrySummaryTooltipHtml()` 还用于来源链接和衍生词卡片，也留在壳层传入。`init(shell)` 查询浮层的 13 个节点（含详情区的“词汇网络”按钮，它的显隐由编辑页的详情渲染决定，编辑页也查询这个节点）并绑定打开、关闭和点击背景关闭。`shell` 共 14 项：`activeDictionary`、`selectedEntry`、`closePendingEditsForPageSwitch`、`setDisplayMode`、`selectEntryForDisplay`（关闭时把详情留在网络最后显示的词条上）、`prepareRootModeEntryNavigation`、`ensureSelectedEntryDetailLoaded`、`renderEditorEntrySelection`、`scheduleEntryCardScroll`、`entryRelationStateForEntry`、`entryPartText`、`entrySummaryTooltipHtml`、`activeAppTooltipTarget`、`hideAppTooltip`。浮层的 12 个键已从 `elements` 删除。
- `app/components/source-editor.js` 声明 `SourceEditor`，是完整编辑、局部编辑词源和形态表格页试算选词共用的来源输入。交出 `init(shell)`；`bind(input, picker)` 给输入框接上补全（带 `picker`（`{ label, onPick(summary) }`）时改为选一个词条，形态表格页直接调用）；`setReferences(input, sources)`、`collectReferences(input)` 写入和读出来源；`resetCompletion(input)`、`stopCompletion(input)` 清空或停止补全；`relationLoaded(entryId)` 在词条关系加载完成后补上已保存来源的摘要；`homographDetail(summary, peers)` 给详情的来源链接区分同形词。部件负责来源卡片（删除、拖动和 `Alt` + 方向键排序、悬停卡片）、按光标所在片段查询候选、候选列表的键盘与指针操作和加载、失败、重试状态；每个输入框的来源、摘要和补全状态存在部件私有的 `WeakMap` 里。`init(shell)` 查询完整编辑的来源输入框和候选框，在 `MorphologyView.init` 之后、页面的 `init` 之前调用。`shell` 共 11 项：`activeDictionary`、`selectedEntry`、`fullEditEntryId`（完整编辑中词条的 ID，新建时为空）、`draftSourceSummaries`（新建衍生词时预先带上的来源摘要）、`entryRelationStateForEntry`、`applyEntrySummaryTooltip`、`lastPointerPosition`、`serializeTagList`、`arrangedTags`、`tagIdentityText`、`activeTagDisplayIdentity`。从详情的待建来源新建词条（`beginSourceEntry`）属于编辑流程，在编辑页。候选框的键已从 `elements` 删除；完整编辑的来源输入框由编辑页查询，填写和保存表单时用它，`fullEditEntryId`、`draftSourceSummaries` 由壳层转给编辑页的命令。
- `app/components/definition-form.js` 声明 `DefinitionForm`，是完整编辑和局部编辑释义共用的释义表单。交出 `init(shell)`；`render(list, definitions)` 把释义渲染进编辑器给出的列表（没有释义时留一张空卡片）；`states(list)` 读出表单状态，保留释义 ID、顺序和已展开的备注与例句，编辑器增删释义后用它重渲染；`definitions(list)` 读出要保存的释义，按 `definitionHasContent` 去掉空的；`showOptionalField(card, field)` 展开一张卡片的备注或例句并聚焦。局部编辑的列表标 `data-partial-definitions`，卡片的删除按钮因此带 `remove-partial-definition`，否则带 `remove-definition`；只剩一张卡片时隐藏删除按钮。增删释义的入口和整份表单的提交仍在编辑器。部件负责例句：写新例句、搜索语料并连接（已连接的结果不可再选）、解除连接、打开语料、拖动和 `Alt` + 方向键排序；例句变动在卡片上冒泡 `input`，编辑器据此判断改动。`init(shell)` 在 `document` 上委托例句的点击、搜索输入、空搜索框按 `Tab` 填入词形（表单没有词形字段时用当前词条的词形）和排序，在 `app.js` 原先绑定这些事件的位置调用。`shell` 共 12 项：`activeDictionary`、`dictionarySettings`、`selectedEntryLemma`、`arrangedTags`、`parseTagListText`、`serializeTagList`、`corpusApiPath`、`corpusItemLabel`、`corpusGroupLabel`、`openCorpusItem`（转给语料页的 `commands.openItem()`）、`setupListDragSort`、`UNLINK_ICON_HTML`。文本框自动增高直接调用 core 的 `observeAutoHeightTextareas`，`definitionHasContent`、`normalizeDefinition`、`uid` 直接用 `window.ConlexiconDictionaryData`。词条的语义快照也用 `definitionHasContent`，解除连接图标语料页也用，这两个名字留在 `app.js`。
- `app/pages/morphology-template-page.js` 登记 `morphology-tables`。`init(shell)` 查询本页的面板、页头和页头工具并绑定事件，在 `app.js` 原先绑定本页事件的位置调用。`shell` 有 23 项：`activeDictionary`、`activeView`、`showView`、`confirmLeaveUnsavedConfigView`、`confirmUnsavedChanges`、`activateFilter`、`activeFilterValueTitleDescriptor`、`featureResultActiveFilterAction`、`morphologyFeatureVariant`、`navigateToEntryFromReport`、`applyDictionaryModulePayload`、`resetEntryReadStateAfterSave`、`analysisQueryStateFor`、`loadAnalysisQuery`、`startTagUsageCheck`、`loadedTagUsageRows`（标签用量属于当前词典时返回各行，否则 `null`）、`measureStickySidebarHeights`、`measureStickyViewHeader`、`mobileShellMode`、`firstSlotPast`、`parseTagListText`、`serializeTagList`、`stableJson`。`commands` 有 `openTable(tableId)`（分析页）和 `renderDerived(dictionary)`（形态分析回包）。
- 面板和页头工具的显隐仍由壳层的 `renderAvailability()` 设置，所以 `morphologyTablesPanel`、`morphologyTablesHeaderTools` 留在 `elements`；只有本页用的 `morphologyTablesHeader` 已删除。“形态表格”说明按钮的绑定也留在 `app.js`。
- `app/pages/docs-page.js` 登记 `docs`。`init(shell)` 查询本页的面板、模式切换、编辑框、预览和保存按钮并绑定事件，无词典提示里的“打开词典管理”按钮也在这里绑定；在 `app.js` 原先绑定本页事件的位置、形态表格页的 `init` 之前调用。`shell` 有 5 项：`activeDictionary`、`dictionarySettings`、`applyDictionaryModulePayload`、`confirmUnsavedChanges`、`showView`。Markdown 渲染只有本页用，随页面移入。`commands` 有 `restorePaneScroll()`（壳层恢复页面滚动时，恢复编辑框和预览各自的滚动；页面滚动仍记在壳层）、`cancelScheduledSave()`（其他设置关闭文档自动保存时清除计时器）和 `forgetDraft(dictionaryId)`（删除词典、覆盖导入后丢弃该词典的草稿）。`renderAvailability()` 仍设置无词典提示、面板和保存按钮的显隐，`renderView()` 仍切换 `docsView`，这四个键留在 `elements`；只有本页用的 `docsModeControl`、`docsMarkdownInput`、`docsPreview`、`docsOpenDictionaryManagerButton` 已删除。
- `app/pages/morphology-functions-page.js` 登记 `morphology-functions`。`init(shell)` 查询本页的表单和两个输入框，绑定表单提交和无词典提示里的“打开词典管理”按钮；在文档页的 `init` 之后调用。`shell` 有 7 项：`activeDictionary`、`showView`、`confirmUnsavedChanges`、`normalizeMorphology`（保存时补齐实体 ID）、`applyDictionaryModulePayload`、`resetEntryReadStateAfterSave`、`render`。表单的改动判断直接比较两份规范化后的函数配置，不再经整份形态的规范化和 `stableJson()`。没有 `commands`。`renderAvailability()` 和 `renderView()` 仍用 `morphologyFunctionsView`、`morphologyFunctionsNoDictionaryNotice`、`morphologyFunctionsPanel`，留在 `elements`；`morphologyFunctionsForm`、`morphologyLeftVObjectsInput`、`morphologyRightVObjectsInput`、`morphologyFunctionsOpenDictionaryManagerButton` 已删除。
- `app/pages/ipa-page.js` 登记 `ipa`。`init(shell)` 按元素 ID 查询本页的节点，创建宽度媒体查询并放置沙盒（单栏时沙盒移入页头一行，页头随之吸顶），再绑定表单、规则卡片的增删与拖动排序、沙盒、说明按钮、批量生成和无词典提示里的“打开词典管理”按钮；在形态函数页的 `init` 之后调用。页面文件加载时不碰 DOM 和 `window` 的接口，这些都在 `init` 里做（3.6 的检查在没有 DOM 的 VM 中加载页面）。`shell` 有 11 项：`activeDictionary`、`dictionarySettings`、`showView`、`confirmUnsavedChanges`、`applyDictionaryModulePayload`、`applyEntryWriteToDictionary`、`resetEntryReadStateAfterSave`、`render`、`stableJson`、`setupListDragSort`、`stickyViewHeaderObserver`（单栏时观察页头高度）。IPA 规则、音节和键盘的规范化直接用 `window.ConlexiconIpa`，`app.js` 中只有本页用的 `splitSymbolList`、`normalizeClusterList`、`normalizeIpaRule`、`normalizeIpaKeyboard` 包装已删除。批量生成用的 `runEntryBatch()` 只有本页用，随页面移入。没有 `commands`。词条编辑器的 IPA 键盘和自动生成（`renderIpaKeyboard()`、`renderPartialIpaKeyboard()`、`applyAutoIpa()`、`generateIpaFromLemma()`）属于词条区，留在 `app.js`。`renderAvailability()` 仍用 `ipaNoDictionaryNotice`、`ipaPanel`、`ipaSandboxRow` 和两个批量生成按钮，`renderView()` 仍用 `ipaView`，这六个键留在 `elements`；其余 21 个只有本页用的键已删除。
- `app/pages/settings-page.js` 登记 `settings`。`init(shell)` 查询本页的表单、各项输入、搜索规范化规则列表和两个排序编辑器，绑定表单提交、搜索字段开关、规则的增删、排序卡片的拖动与恢复默认，以及无词典提示里的“打开词典管理”按钮；在 IPA 页的 `init` 之后调用。`shell` 有 14 项：`activeDictionary`、`dictionarySettings`、`showView`、`confirmUnsavedChanges`、`applyDictionaryModulePayload`、`resetEntryReadStateAfterSave`、`render`、`stableJson`、`setupListDragSort`、`setupMasonryLayout`、`toolNavLabel`、`entrySectionLabel`、`cancelScheduledDocsSave()`（关闭文档自动保存时取消已排定的保存，转给文档页的 `commands.cancelScheduledSave()`）、`cancelScheduledCorpusSave()`（关闭语料自动保存时取消已排定的保存，转给语料页的 `commands.cancelScheduledSave()`）。默认顺序、Gloss 样式和各项设置的规范化直接用 `window.ConlexiconDictionaryData`，搜索设置用 `window.ConlexiconEntrySearch` 和 `window.ConlexiconSearchNormalization`；`app.js` 顶部解构里只有本页用的 `DEFAULT_ENTRY_SECTION_ORDER`、`DEFAULT_TOOL_NAV_ORDER` 和七个规范化函数已删除。`applyLocale()` 原先给排序卡片换语言，现在由本页的 `renderLocale` 先换卡片标签、再重排 masonry；本页不显示时卡片不必换，打开时 `render` 会按当前语言重建。没有 `commands`。`renderAvailability()` 和 `renderView()` 仍用 `settingsView`、`settingsNoDictionaryNotice`、`settingsPanel`，留在 `elements`；其余 24 个只有本页用的键已删除。
- `app/pages/manager-page.js` 登记 `manager`。页面负责词典列表、资料表单与改动判断、新建、保存资料、删除前的确认、导出和导入（读文件、校验、无效 ID 与覆盖的确认、请求）；`init(shell)` 查询列表、表单和页头按钮，绑定新建、提交、删除和导入。切换当前词典（`activateDictionary()`）和新建、删除、导入之后对工作区的改动仍在壳层：`adoptCreatedDictionary(id)` 让新词典成为当前词典并清空词条选择，`forgetDeletedDictionary(id)` 丢弃各页为该词典保留的状态并清空选择，`resetAfterImport(id, overwrite)` 在覆盖时丢弃这些状态并清空词条选择；页面随后调用 `refreshState()`。删除和覆盖导入原先各写一遍的“丢弃各页状态”合并为壳层的 `forgetDictionaryViewStates(id)`。正在配置的词典仍是 `state.selectedDictionaryConfigId`，由壳层在载入和 `ensureValidAppState()` 时校正，页面经 `selectedDictionaryConfigId()` 读、经 `selectDictionaryConfig(id)` 写。`shell` 共 16 项：`dictionaries`、`activeDictionaryId`、`selectedDictionaryConfigId`、`selectDictionaryConfig`、`dictionaryStatsText`、`dictionaryEntryCount`、`emptyState`、`confirmUnsavedChanges`、`stableJson`、`render`、`refreshState`、`updateDictionaryMetadataInState`、`activateDictionary`、`adoptCreatedDictionary`、`forgetDeletedDictionary`、`resetAfterImport`。`applyLocale()` 原先给表单的“配置／新建”标签换语言，现在由本页的 `renderLocale` 先换、再重绘列表。没有 `commands`。`renderAvailability()` 仍设置 `managerBackendNotice`、`managerGrid` 的显隐和 `addDictionaryButton`、`importInput` 的禁用，`renderView()` 仍用 `dictionaryManagerView`，这些键留在 `elements`；列表、表单和删除按钮的 9 个键已删除。
- `app/pages/tags-page.js` 登记 `tags`。页面负责两个分区的行与压缩视图、搜索、添加、显示名、红色、移动（拖动、`Alt` + 方向键、行菜单）、删除、显示面板的偏好和窄屏的显示抽屉，以及这些操作的保存；页面状态（搜索词、视图、添加行、各分区的当前行、高亮、拖动）是页面的私有变量。`init(shell)` 查询本页的分区、摘要、搜索框、视图切换、添加按钮、显示面板与抽屉，绑定它们的事件，并在这里创建判断显示面板是否停靠的媒体查询。标签用量（`tagUsageState`）由词条筛选菜单、标签页和形态模板页共用，仍在壳层：页面经 `tagUsage()` 读，经 `startTagUsageCheck()`、`setTagUsageRows()`、`resetTagUsageState()` 请求和更新。点数量或行菜单的“查看词条”打开按该标签筛选的词条列表，这一步仍是壳层的 `openTagEntries(tag)`。`shell` 共 15 项：`activeDictionary`、`dictionarySettings`、`normalize`、`stableJson`、`tagUsage`、`startTagUsageCheck`、`setTagUsageRows`、`resetTagUsageState`、`updateLoadedDictionary`、`applyDictionaryModulePayload`、`resetEntryReadStateAfterSave`、`render`、`showView`、`openTagEntries`、`firstSlotPast`。`commands.open(tags)` 高亮这些标签、清空搜索、切到本页并滚到第一个；分析和质量检查里的标签链接调用它，链接的 HTML（`tagManagerLinkHtml()`）仍随分析留在 `app.js`。显示上限的范围读标签模型的 `MIN_`／`MAX_ENTRY_LIST_TAG_DISPLAY_LIMIT`，`app.js` 里重复定义的两个常量删除。`renderAvailability()` 仍设置 `tagsNoDictionaryNotice`、`tagsPanel` 的显隐和搜索框、视图切换、添加按钮、显示按钮的禁用，`renderView()` 仍用 `tagsView`，无词典提示里的“打开词典管理”按钮仍与其他页面的同类按钮一起在 `app.js` 绑定，这些键留在 `elements`；分区、摘要、显示面板、抽屉及其关闭按钮和上限提示的 6 个键已删除。
- `app/pages/analysis-page.js` 登记 `analysis`。页面负责五个分析页及其子页的渲染、页头切换和子页标签、按词典保存的视图状态（当前页、各页的子页、各路由的滚动位置）、标签组与词性组合的“显示更多”，以及点击（卡片的“详情”、筛选与词条动作、标签链接、模板链接、重试）。分析查询的定义、状态和加载（`ANALYSIS_QUERIES`、`analysisQueryStateFor()`、`loadAnalysisQuery()`）由形态模板页和分析页共用，留在壳层：页面经 `shell` 读取和请求，加载完成时壳层在本页显示、词典未变的情况下调用 `commands.queryLoaded(name)`，页面在当前视图用的正是这项查询时重绘。生成筛选动作的 `entryFilterAction()`、`featureResultActiveFilterAction()` 和 `morphologyFeatureVariant()` 也被词条区、质量检查或形态模板页使用，留在壳层。`init(shell)` 查询面板和页头工具、绑定点击，并在这里建立本页的动作登记表。`shell` 共 22 项：`activeDictionary`、`activeDictionaryId`、`NO_PART_FILTER_VALUE`、`analysisQueryStateFor`、`loadAnalysisQuery`、`activateFilter`、`entryFilterAction`、`featureResultActiveFilterAction`、`morphologyFeatureVariant`、`activeFilterTitleDescriptor`、`activeFilterTitleText`、`activeFilterValueTitleDescriptor`、`activeTagDisplayIdentity`、`tagIsPart`、`navigateToEntryFromReport`、`openTagManager`、`openTemplateTable`、`rememberProcessScroll`、`restoreProcessScroll`、`setupMasonryLayout`、`disconnectMasonryLayoutsWithin`、`syncOpticalSurfaces`；打开标签页和模板经 `openTagManager`、`openTemplateTable` 转给对应页面的 `commands`，页面不直接调用其他页面。`commands` 另有 `rememberScroll(top)`、`rememberedScroll()`（壳层的 `rememberProcessScroll()`／`restoreProcessScroll()` 经它们读写当前分析路由的滚动位置）和 `forgetViewState(dictionaryId)`（`forgetDictionaryViewStates()` 调用）。`renderAvailability()` 仍设置 `analysisNoDictionaryNotice`、`analysisPanel`、`analysisHeaderTools` 的显隐，`renderView()` 仍用 `analysisView`，这些键留在 `elements`，本页没有删除键。`viewScrollMemory` 里从未使用的 `analysisPage` 字段删除。
- `app/pages/quality-page.js` 登记 `quality`。页面负责词典检查（按优先级和按模块的分类）与语料检查的摘要和问题列表、分页加载（“加载更多”）、失败重试、来源切换与分类选择（窄屏为页头下拉框）、按词典保存的视图状态（当前分类、各来源上次的分类、各分类的滚动位置），以及点击（查看词条、筛选说明、词条与语料链接、标签链接）。摘要与问题窗口的请求状态是页面的私有变量。词典检查的来源 `QUALITY_SOURCE` 与优先级、模块两组分类名，以及问题文案 `qualityIssueText()` 和分类的词条数 `qualitySelectorEntryCount()`，也被词条卡片的质量标记和“按质量筛选”的词条列表使用，留在壳层。`init(shell)` 查询本页的视图、面板和页头工具，绑定点击与分类下拉框的 `change`，并建立本页的动作登记表。`shell` 共 21 项：`activeDictionary`、`activeDictionaryId`、`activeView`、`stableJson`、`QUALITY_SOURCE`、`QUALITY_SEVERITY_SUBPAGES`、`QUALITY_MODULE_SUBPAGES`、`qualityIssueText`、`qualitySelectorEntryCount`、`activateFilter`、`activeFilterTitleDescriptor`、`featureResultActiveFilterAction`、`navigateToEntryFromReport`、`corpusItemLabel`、`openCorpusItem`、`openTagManager`、`rememberProcessScroll`、`restoreProcessScroll`、`setupMasonryLayout`、`disconnectMasonryLayoutsWithin`、`syncOpticalSurfaces`；`openCorpusItem` 转给语料页的 `commands.openItem(id)`。`commands` 有 `rememberScroll(top)`、`rememberedScroll()` 和 `forgetViewState(dictionaryId)`，用法与分析页相同。`renderAvailability()` 仍设置 `qualityNoDictionaryNotice`、`qualityPanel`、`qualityHeaderTools` 的显隐，`renderView()` 仍用 `qualityView`，这些键留在 `elements`，本页没有删除键。
- `app/pages/corpus-page.js` 登记 `corpus`。页面负责语料列表（分组与折叠、搜索、分页加载、虚拟滚动、组内拖动与 `Alt` + 方向键排序、分组菜单的复制 ExPex 与重命名）、编辑器（表单、Gloss 预览与 `Ctrl`/`Cmd` + 点击定位、格式按钮、连接的释义与解除连接、复制 ExPex、删除）、保存（手动、自动、保存队列）、离开检查与退出补发、语法说明，以及单栏时列表的高度；草稿、列表、视图和拖动状态是页面的私有变量。语料条目的接口路径 `corpusApiPath()` 和标签 `corpusItemLabel()`、`corpusGroupLabel()` 也被词条编辑的例句搜索和质量检查使用，留在壳层。`init(shell)` 建立列表的虚拟滚动状态和单栏媒体查询，查询本页的面板、列表栏、新建按钮、搜索框、列表、编辑器和语法说明按钮，并绑定它们的事件。`shell` 共 22 项：`activeDictionary`、`activeDictionaryId`、`activeView`、`dictionarySettings`、`confirmUnsavedChanges`、`showView`、`updateLoadedDictionary`、`resetEntryReadStateAfterSave`、`createVirtualListState`、`renderVirtualList`、`renderVirtualListEmpty`、`scrollVirtualListItemIntoView`、`virtualListIndexAt`、`measureStickySidebarHeights`、`definitionOwnParts`、`definitionSummaryItemHtml`、`definitionSummaryPartsText`、`UNLINK_ICON_HTML`、`navigateToEntryFromReport`、`corpusApiPath`、`corpusItemLabel`、`corpusGroupLabel`。`commands` 有 `openItem(id)`（词条详情、完整编辑的例句和质量检查打开指定语料）、`refreshEditorLocale()`（编辑器在渲染之间保留表单，切换语言时壳层的 `refreshEditableSurfaceLocale()` 即使本页不显示也让它重建）、`cancelScheduledSave()` 和 `forgetViewState(dictionaryId)`。`renderAvailability()` 仍设置 `corpusNoDictionaryNotice`、`corpusPanel` 的显隐，`renderView()` 仍用 `corpusView`，无词典提示里的“打开词典管理”按钮仍在 `app.js` 绑定，这些键留在 `elements`；列表栏、新建按钮、搜索框、列表、编辑器和语法说明按钮的 6 个键已删除。
- `app/pages/editor-page.js` 登记 `editor`。页面负责词条详情（标签、释义、词源、衍生、形态和备注各区段，以及加载中和加载失败的状态）、局部编辑（各区段的表单、保存与取消）和完整编辑（填表、改动判断、IPA 键盘与自动 IPA、形态预览的刷新、保存、取消与删除），以及新建、新建衍生词和从详情的待建来源新建；编辑模式、草稿、预填来源的摘要、待建来源上下文、新建前显示的词条、局部编辑的区段与宿主是页面的私有变量。`init(shell)` 查询详情区和完整编辑表单的 37 个节点并绑定它们的事件，在 `app.js` 原先绑定这些事件的位置调用，早于首次加载数据。`render` 先经壳层渲染词性筛选和词条列表，带 `preserveEditorSurface` 时不重绘详情；`renderLocale` 重绘详情时保留已打开的表单。`handleSaveShortcut` 先提交打开的局部表单，其次是完整编辑。`commands` 有 `refreshDetail(options)`（选中项变化和详情请求结束后）、`relationLoaded(entry)`（当前词条的关系回包：完整编辑刷新衍生词，详情刷新来源和衍生区段）、`closePendingEdits()`（两种编辑按设置保存、放弃或询问，保存失败或取消返回 `false`）、`closeEditor()`（退回显示、清空草稿、释放局部表单，重绘和焦点由调用方安排）、`mode()`、`editorSurfaceIsOpen()`、`beginNewEntry(draft, options)`、`beginEditEntry()`、`beginDerivedEntry(entry)`、`deleteEntry(entry)`、`focusLemmaInput()`（快速录入转完整编辑后）、`fullEditEntryId()` 和 `draftSourceSummaries()`（转给 `SourceEditor`）、`editFormAt(target)`（`Ctrl`/`Cmd` + `Enter` 判断事件目标所在的已打开表单）、`handleEscape(event)`（局部表单和完整编辑的 `Esc`，完整编辑的焦点落在 `body` 时也算）和 `refreshFormLocale()`（切换语言时更新完整编辑的模式和标题）。壳层经 `editorCommands()` 取这些命令；`closePendingEditsForPageSwitch()` 和 `editorSurfaceIsOpen()` 保留原名，转给页面。`shell` 共 50 项：读写选择与详情状态的 `activeView`、`selectedEntryId`、`setSelectedEntryId`、`selectedEntryDetailState`、`setEntryDetailHasSettledContent`，`syncGlassSurfaces`（液态玻璃同步映射的表面）、`openCorpusItem`（转给语料页的 `commands.openItem()`）、`renderPartFilter`、`renderPartFilterLocale`、`renderEntries`，以及 `activeDictionary`、`activeTagDisplayIdentity`、`adjacentLoadedEntryId`、`applyEntrySummaryTooltip`、`applyEntryWriteToDictionary`、`applySavedEntryResponse`、`applyTagFilter`、`arrangedTags`、`cacheSavedEntryDetail`、`createEntryDraft`、`dictionarySettings`、`emptyState`、`ensureSelectedEntryDetailLoaded`、`entryApiPayload`、`entryBasicRequirementMessage`、`entryDefinitionsRequirementMessage`、`entryEffectiveTags`、`entryPartText`、`entryRelationStateForEntry`、`entrySaveRequirementMessage`、`entrySearchQueryOptions`、`finishStaleContentUpdate`、`generateIpaFromLemma`、`highlightSearchText`、`normalizeTagList`、`parseTagListText`、`prepareRootModeEntryNavigation`、`render`、`resetEntryReadStateAfterSave`、`scheduleEntryCardScroll`、`selectedEntry`、`serializeTagList`、`showView`、`stableJson`、`staleContentUpdateRetainsContent`、`switchToEntry`、`tagIdentityText`、`tagIsPart`、`tagIsRedHighlighted`、`tagRegistry`。壳层保留词条选择、列表与筛选、详情和关系缓存、旧内容占位（详情框的 `aria-busy` 和 `inert`）、悬停卡片、保存后的写回与失效、根模式跳转、删除后相邻词条的查询，以及快速录入共用的草稿构造、保存要求、请求体和 IPA 生成；`ipa-single-line` 文本框的换行处理也用于 IPA 页和快速录入，也留在壳层。只有页面用的 35 个键已从 `elements` 删除，`entryDisplay`（旧内容占位）和 `focusEntryListButton`（壳层绑定定位按钮）留在 `elements`。`scripts/check-editor-saves.js` 从页面文件切出离开检查、取消完整编辑和放弃编辑的函数，用桩代替它们调用的页面函数和壳层；退出测试加载整个页面文件。

### 3.2 页面注册表

**现行设计**：`app/core/page-registry.js` 提供 `appPages.register(page)`、`appPages.get(id)` 和 `appPages.all()`，重复登记抛出错误。形态表格页、文档页、形态函数页、IPA 页、其他设置页、词典管理页、标签页、分析页、质量检查页、语料库页和词条编辑页由自己的页面文件登记。渲染（`renderActiveView()`）、语言刷新（`renderLocaleActiveView()`）、标签用量（`renderAfterTagUsageLoad()`）和侧栏高度（`updateListSidebarHeight()`）已由 `render`、`renderLocale`、`onTagUsageLoaded` 和 `updateLayout` 分派；切换页面前的未保存检查、切页时清除标签高亮、重复打开当前页时的表单判断和 `Ctrl`/`Cmd` + `S` 由 `confirmLeave`、`onOtherPageShown`、`formIsDirty` 和 `handleSaveShortcut` 分派；关闭浏览器时的提示（`hasUnsavedChangesOnExit()`）和页面隐藏、卸载时的补发（`flushAutomaticModuleSaves()`）由 `hasUnsavedChangesOnExit` 和 `exitAutosave` 分派，登记的是 `docs`、`corpus` 两项都有，`morphology-tables` 只有前者。语言刷新逐页登记如下：

| 页面 | `renderLocale` |
| --- | --- |
| `editor` | `renderPartFilterLocale()`、`renderEntries({ allowQueryStart: false })`、`renderDetail({ preserveEditorForm: true })`、`renderLexicalNetwork()` |
| `manager` | 换表单的“配置／新建”标签、`renderDictionaryManager()`，不填表单 |
| `settings` | 换排序卡片的标签、重排 masonry，不填表单 |
| `docs` | `renderLanguageDocs(dictionary)` |
| `corpus` | `renderCorpusLocale(dictionary)` |
| `morphology-functions` | 不登记 |
| `morphology-tables` | `renderMorphologyTemplatePage(dictionary)` |
| `ipa` | `renderIpaSandbox()`，不填表单 |
| `tags` | `renderTagManagerZones()` |
| `analysis`、`quality` | `renderAnalysis(dictionary)`、`renderQuality(dictionary)` |

其余钩子按第 6 节的步骤加入。完整的页面描述对象：

```js
appPages.register({
  id: "morphology-tables",              // 与 state.activeView 的值相同
  init(shell),                          // 启动时调用一次：保存接口、查询 DOM、绑定事件
  render(dictionary, options),          // renderActiveView
  renderLocale(dictionary),             // 切换语言时本页专用的刷新；省略时没有这一项，外层流程照旧
  confirmLeave(),                       // 离开本页前的未保存检查，返回 Promise<boolean>
  handleSaveShortcut(event),            // Ctrl/Cmd+S；处理了返回 true
  formIsDirty(),                        // 配置表单有未保存的改动；showView() 重复打开本页时不重绘
  hasUnsavedChangesOnExit(dictionary),  // 关闭浏览器时是否提示
  exitAutosave(dictionary),             // 页面隐藏、卸载时要补发的内容
  onOtherPageShown(),                   // showView() 的目标是其他页面
  onTagUsageLoaded(),                   // 本页正在显示时，renderAfterTagUsageLoad() 的后半段
  updateLayout(),                       // 本页正在显示时，每次 updateListSidebarHeight() 的后半段
  commands: { openTable(tableId) {} },  // 供 app.js 调用的跨页入口
});
```

除 `id` 和 `render` 外都可以省略；钩子只在有页面用到时才加。

- **语言刷新**：`renderLocale` 不回退到 `render`。普通渲染会用已保存的值回填表单，形态函数页现在切换语言时只更新 `applyLocale()` 的公共文案，回退会静默覆盖未保存的输入。词典管理、设置和 IPA 页登记的也是现在各自的语言刷新，不是 `render`。`renderLocaleChange()` 的外层流程不动，其中 `refreshEditableSurfaceLocale()` 在语料页隐藏时也会刷新语料编辑框，语料页可见时 `renderCorpusLocale()` 会再刷新一次，两次都保留。
- **离开检查**：`showView()` 调用当前页面的 `confirmLeave`，通过后由壳层调用 `closePendingEditsForPageSwitch()`。后者按局部表单是否打开、完整编辑是否在词条页显示来检查词条编辑。词典管理的检查不看有没有当前词典；其余页面的 `confirmLeave` 和 `formIsDirty` 先判断，没有当前词典时放行、视为没有改动。页面钩子的结果原样返回，`undefined` 也一样，只有没登记钩子的页面直接放行。`confirmLeaveUnsavedConfigView()` 保留，内部改为调用注册表，形态模板页跳到词条列表时继续用它。
- **`onOtherPageShown`** 对目标以外的所有页面调用，条件与现在清空标签高亮的条件一致。只在旧页面上触发的 `onLeave` 不等价：标签页的 `commands.open()` 先设置高亮再切页，切页被取消后高亮仍在，要由下一次 `showView()` 清除，而那时旧页面不是标签页。
- **保存快捷键**：局部编辑和完整编辑的判断在前，之后交给当前页面。返回 `true` 表示已拦下浏览器默认行为，不等于发起了保存：形态模板页在按键重复或正在保存时只拦下。配置表单仍用 `requestSubmit()`，保留原生校验；文档手动保存先清自动保存计时器。
- **退出提示**：遍历所有页面，再加上快速录入的草稿（`QuickEntry.hasDraft()`）；现在的判断就不限当前页面。
- **退出补发**：遍历所有页面的 `exitAutosave(dictionary)`，钩子返回要并入 `/autosave` 的片段（`{ docs }`、`{ corpusItem }`）或 `null`，壳层合并后发一次。未首次保存的语料由钩子发起自己的 `POST` 并返回 `null`，所以同时有文档改动时仍是两个请求，与现在一致。全过程保持同步：`beforeunload` 先补发再判断是否提示，语料先把表单同步进草稿，并复用 `saveCorpus(false)` 的保存队列（重复的退出事件共用首次创建，请求体不超过 64 KiB 才用 `keepalive`）。只处理当前词典。

- **标签用量**：`startTagUsageCheck()` 不动，它的三条完成路径也不动：成功时校验请求号和当前词典的查询键，失败时只校验请求号，缓存命中不通知。`renderAfterTagUsageLoad()` 先照旧执行 `renderPartFilter()`，再调用当前页面的 `onTagUsageLoaded()`，不另加词典检查。登记的只有 `morphology-tables`（`renderMorphologyTemplateDerived()`）和 `tags`（`renderTagManagerZones()`）。
- **侧栏高度**：`updateListSidebarHeight()` 每次都先执行 `updateEntryBrowserHeight()`（离开词条页或窄屏时由它清理旧的高度变量），再调用当前页面的 `updateLayout()`。登记的只有 `corpus` 和 `morphology-tables`。调度时机不变。
- **分析回包不接管**：`loadAnalysisQuery()` 按请求时的词典 ID 判断归属，却用回包时的 `activeDictionary()` 渲染。它只服务形态模板页和分析页，判断原样保留：当前页面是形态模板页时经 `commands.renderDerived` 刷新；是分析页时经 `commands.queryLoaded(name)`，由分析页规整自己的视图状态，再判断当前视图是否用这项查询。

`render` 不能多调用，它会重填设置、IPA 等表单，文档页还可能安排自动保存。

### 3.3 浮层栈

**现行设计**：`app/core/overlays.js` 提供 `appOverlays`：

```js
const layer = appOverlays.open({
  element,
  trapFocus: true,
  shortcuts: { newEntry: "swallow", app: "pass", pageSave: "swallow" },
  onEscape() {},       // 关闭或取消本层
  onKeydown(event) {}, // 本层自己的按键，先于 Tab 和 Esc；处理了返回 true
});
layer.close();                              // 本层不在栈顶也能移除
appOverlays.top();
appOverlays.handleKeydown(event);           // 栈顶处理了返回 true
appOverlays.blocksShortcut(kind, event);    // 全局快捷键认出自己的按键后询问，true 表示不执行
```

`shortcuts` 的三个值：`run`，全局处理函数照常执行；`pass`，全局处理函数不执行，事件继续传播；`swallow`，不执行，并阻止默认行为和传播。省略的类别和没有浮层时等同 `run`。`Esc`：有 `onEscape` 时栈阻止默认行为、停止后续监听再调用它；没有时，模态层仍不让 `Esc` 落到下面的页面，但保留默认行为，原生 `<dialog>` 因此照常收到 `cancel`。只看栈顶：

| 栈顶 | `Tab` 循环 | `Esc` | `newEntry`：`Ctrl`/`Cmd` + `Enter`（含 `Shift`） | `app`：`Ctrl`/`Cmd` + `K`、`E`，`?` | `pageSave`：`Ctrl`/`Cmd` + `S` |
| --- | --- | --- | --- | --- | --- |
| 确认框 | 是 | 取消（忙碌时不响应） | swallow | pass | `onKeydown`：三选一时等同“保存”，其余只拦下 |
| 说明弹窗 | 是 | 关闭 | swallow | pass | swallow |
| 快速录入 | 是 | 面板自己处理；焦点在面板外时不响应 | pass，面板自己处理 | pass | 面板自己处理；焦点在面板外时 swallow |
| 词汇网络 | 是 | 关闭 | swallow | pass | pass |
| 形态删除确认 | 是 | 取消 | swallow | pass | swallow |
| 右侧抽屉（形态表格、标签显示） | 是 | 原生 `cancel` 事件 | swallow | pass | run：形态抽屉里编辑的就是本页草稿；标签页没有保存快捷键 |

移动端抽屉不进栈：它的开合由每次渲染时的 `syncMobileDrawerBodyState()` 推导，在那里进栈可能落到已打开的模态层之上。它不拦任何快捷键，`Esc` 由主键盘处理函数在栈没有处理时关闭它，效果与位于栈底相同。

按键的先后顺序：

1. `window` 捕获阶段的 `handleNewEntryShortcut()` 最先执行，`document` 冒泡阶段的路由拦不住它，所以由它自己先查栈顶的 `newEntry`。
2. 浮层内部元素的处理函数，例如快速录入面板自己的 keydown。它早于 `document`，文档级的栈管不到，所以开头先查自己是否在栈顶，不是就不处理。
3. `document` 主键盘处理函数：开头的 `defaultPrevented` 判断和 IPA 输入框的 `Enter` 之后调用 `appOverlays.handleKeydown(event)`，再处理移动端抽屉和词条编辑的 `Esc`。它与其他 `document` 监听器的先后不变。
4. 之后的 `handleAppShortcut()` 和保存快捷键分别查 `app` 和 `pageSave`。

焦点循环只由栈处理（`trapFocusWithin()` 在 `overlays.js` 内部），焦点在浮层容器本身时也算在外面。右侧抽屉是用 `showModal()` 打开的原生 `<dialog>`，位于浏览器顶层，进栈和出栈放在 `showSideDrawer()`／`hideSideDrawer()` 里，tooltip 和 toast 仍随之移入移出。形态模板页重绘时会先收起再打开抽屉，窗口变宽时抽屉自动收起，所以 `layer.close()` 能移除不在栈顶的层。抽屉外的确认框会被抽屉盖住，所以抽屉打开时要弹确认的流程先收起抽屉（[应用外壳规范](APP_SHELL_SPEC.md)“右侧抽屉”），确认框不会叠在抽屉上。词汇网络和快速录入的打开都要先等一次异步检查，两次快速触发都会走到打开这一步，所以只在还没有层时进栈。菜单、popover、来源补全和 tooltip 不进栈。各浮层关闭后的焦点去向保持原样。

### 3.4 逻辑放 lib，DOM 放页面

`lib/morphology-draft-model.js` 是现成的例子：草稿操作是纯函数，在 Node 中有独立检查，模板页只负责 DOM 和事件。迁出页面时，能写成纯函数的部分（草稿变换、校验、排序、撤销、请求体构造）移入 lib 并在 Node 中测试，页面文件只留 DOM、事件和请求。

页面迁出后，相关测试改为在 VM 中加载页面文件，用桩替代 core 接口，通过 `appPages.register` 的桩拿到描述对象，经钩子驱动；不再从 `app.js` 切片。语料的保存队列检查（新草稿的锚点与分组、失败重试、自动保存与退出补发的分工、重命名分组期间不发送）要直接调用页面内部的函数、读写草稿状态，经钩子和 DOM 表达不了：`scripts/check-editor-saves.js` 读入 `corpus-page.js` 后，在 `appPages.register({ id: "corpus"` 之前拼入一行 `exposeCorpusInternals({ … })`，把这些函数和草稿状态的读写交给测试；页面文件本身不为测试暴露接口，拼接点找不到时检查直接失败。

### 3.5 跨层接口

- `app.js` 启动时组装 `shell`，按页面分别传给 `init(shell)`，只含该页面用到的能力，例如形态模板页的 `activeDictionary`、`activeView`、`showView`、`activateFilter`、`navigateToEntryFromReport`、`resetEntryReadStateAfterSave`。页面代码写 `shell.showView(…)`，依赖在调用处和组装处都看得见。core 的名字直接使用。
- `app.js` 调用页面只经钩子和 `commands`。分析页打开模板时调用 `appPages.get("morphology-tables").commands.openTable(id)`；打开指定语料调用语料页的 `commands.openItem(id)`。跨页入口保留跳转后的目标页检查，因为切页可能被取消。`shell` 传的是实时读取的函数，不传词典对象或状态的快照。
- **壳层保留的 DOM 与共享状态**：迁出页面前先列出壳层直接访问的节点（面板显隐、文档的保存按钮、编辑框和预览的滚动恢复），改由页面的钩子处理或留在壳层；仍被壳层使用的键不从 `elements` 删除。分析查询的状态与加载函数由形态模板页和分析页共用，留在壳层，两页经 `shell` 读取和请求。页面之间不直接调用，需要时经 `shell`。
- 形态视图改为部件 `MorphologyView`，依赖同样由 `app.js` 传入。语料的 Gloss 渲染与输入（行内格式、成对花括号、`data-gloss-format` 输入框）由语料页、词条例句和新例句框共用，是部件 `GlossView`，不放进语料页面文件。

### 3.6 文件形态检查

**现行设计**：`scripts/check-app-modules.js`（登记在 `scripts/check-all.js`）只查能可靠判断的约定：

1. `index.html` 的脚本顺序符合 3.1 的分层，`app.js` 最后加载，`app/` 的文件直接放在所属层的目录里。`app.js` 的正文不缩进，所以 IIFE 必须在第一行代码打开、在最后一行 `})();` 关闭，中间没有别的 `})();` 行把它提前关掉。`app/` 下只有脚本，每个都由 `index.html` 加载，并在静态文件清单中。
2. 在没有 DOM 的 VM 中按页面顺序加载 `app.js` 之前的全部脚本：页面文件恰好登记一次，`id` 不重复、有 `render`；部件文件不登记，并声明了以文件名命名的命名空间（`morphology-view.js` → `MorphologyView`）；部件和页面加载后都没有新增全局属性。
3. VM 看不到顶层的 `let`／`const`／`class`：在同一个 VM 中把页面文件运行两次（`appPages` 用桩，两次登记不冲突），有这类声明时第二次会报重复声明。部件文件先确认恰好有一行 `const 命名空间 = (() => {`，去掉这一声明后再这样检查。

它不检查 core、部件和页面是否引用了 `app.js` 的名字：`app.js` 包进 IIFE 后，这样的引用在执行到时抛出 `ReferenceError`，由浏览器检查和日常使用发现。

`scripts/check-style-contract.js` 检查按钮的语义配色时扫描 `index.html`、`app.js` 和 `app/` 下的全部脚本，部件和页面自己生成的按钮也在检查之内；配色写在模板表达式里、无法从源码读出的控件跳过。

### 3.7 页面迁出顺序

文档 → 形态函数 → IPA → 其他设置 → 词典管理 → 标签 → 分析与质量 → 语料。先迁文档：规模小，又同时用到 `confirmLeave`、`handleSaveShortcut`、`hasUnsavedChangesOnExit` 和 `exitAutosave`，能先验证整套钩子。几个配置表单页结构相近，随后一起。标签、分析与质量和词条区的筛选、跳转有交叉；语料与词条区的交叉最多（例句连接与解除、例句搜索、从例句打开语料、共用的 Gloss 部件），放在最后。审计 A30 要改文档、词典管理和 IPA 的窄屏页头，与这些页面的迁出分开提交。形态模板页原本就是页面文件，其余页面已按这个顺序迁出。每迁一页：移动代码、改为 IIFE 登记、从 `elements` 删掉它的键、组装 `shell`、改写相关测试。

## 4. 设计取舍

- **不改用 ES modules**：`app.js` 有被重新赋值的全局量（如 `state = normalizedState`、`editorMode`、`corpusDraftState`），ESM 导入的是只读绑定，要先全部包成对象；现有测试在 `node:vm` 中按经典脚本加载代码，也要改写。IIFE 加显式传入的接口得到了 ESM 最主要的好处，即显式的依赖关系。以后若改 ESM，这种文件形态的改动是机械性的；改用 ESM 仍按交接文档的约束单独提交。
- **不建通用事件总线，也不预留失效钩子**：事件一旦承载业务流程，追踪比直接调用更难。保存后的失效仍由 `resetEntryReadStateAfterSave()` 明确列出；标签用量等状态由词条区、标签页和形态模板页共用，不归某个页面所有。
- **不做源码依赖扫描器**：文本扫描分不清全局 `state` 和同名局部变量，只能误报或漏报；按文件列允许名单也约束不了什么，同时加一处引用和一条名单就能通过。可靠的扫描需要语法分析器，与零依赖冲突。
- **不做快捷键注册表**：问题在于“浮层打开时谁该响应”，浮层栈的 `shortcuts` 规则已经解决；按页面的保存快捷键由 `handleSaveShortcut` 分派。把所有快捷键改成注册表的改动面大，现阶段没有对应收益。
- **core 用普通脚本，部件和页面用 IIFE**：core 是所有层都要用的接口，写成顶层声明与现有代码一致，迁移只需移动；部件和页面是私有实现最多、最需要隔离的部分。
- **浮层栈接在现有主键盘处理函数里**：放在捕获阶段会先于浮层自己的按键处理执行；另加 `document` 监听器则要重新安排与菜单等监听器的先后。
- **新建快捷键自己查栈**：改成冒泡阶段会改变它与编辑表单、快速录入的先后，涉及面更大。
- **退出补发由壳层合并**：保持 `/autosave` 一次写入文档和已保存语料的行为。
- **先提取释义表单，再迁出编辑页**。完整编辑和局部编辑共用释义 DOM 与读写规则，可以独立验证。详情和两种编辑共用同一个切换、保存和取消流程，放在同一页才能让编辑状态和表单节点由单一模块管理。词条选择、列表查询和详情缓存仍由分析跳转、词汇网络和保存写回共用，留在壳层。接口宽度来自这些现有依赖，按实际调用组装 `shell` 和 `commands`，把回包刷新限于对应的详情区域。
- **菜单和 popover 不进栈**：它们的关闭规则（点击外部、再次点击、`Esc`）各不相同，也不拦全局快捷键；进栈会扩大第 4 步的改动面，收益要等触摸与焦点计划统一 popover 行为时才有。

## 5. 待定事项

- 词条列表与筛选是否拆出，前四块拆完后再定。
- 测试需要页面内部的函数时，现在由测试拼接页面源码取出（语料页，见 3.4），页面不暴露测试接口；是否改为页面正式暴露测试接口，待开发者确认。

## 6. 实施步骤与验收

静态文件清单在服务启动时读入，`index.html` 则实时读取：新增文件的步骤换上新代码后要重启服务，否则新文件返回 404，应用打不开。

每一步单独提交。每一步都运行 `node --check`（改动的每个文件）、`node scripts/check-all.js` 和 `git diff --check`，并在临时数据目录的测试实例中做浏览器检查。

1. **渲染与语言刷新**：已实装，见第 3.2 节“现行设计”。
2. **离开检查与保存快捷键**：已实装，见第 3.2 节“现行设计”。
3. **退出处理**：已实装，见第 3.2 节“现行设计”。配置表单或词条编辑有改动时，关闭浏览器不提示，与接管前一致。
4. **浮层栈**：已实装，见第 3.3 节“现行设计”。
5. **基础设施移入 core**：已实装，见第 3.1 节“现行设计（core）”。
6. **形态文件与文件形态检查**：已实装，见第 3.1 节“现行设计（部件与页面）”和第 3.6 节。
7. **逐页迁出**（3.7 的顺序，每页一次提交；由 Claude 实装，2026-12-08）：已实装，见第 3.1 节“现行设计（部件与页面）”。
8. **收口**：`app.js` 整体包进 IIFE 已实装（2026-12-10 开发者决定），正文不缩进，3.6 检查它的首尾；core、部件和页面误引用它的名字会在执行到时抛出 `ReferenceError`。词条区按以下顺序逐块提交（2026-12-10 开发者决定）。第 4 块之前先单独提交修复，4a 与 4b 是不改行为的迁移，分别提交、分别验收（2026-12-10 开发者决定）。
   1. 快速录入 → 部件 `QuickEntry`：已实装，见第 3.1 节。
   2. 词汇网络 → 部件 `LexicalNetwork`：已实装，见第 3.1 节。
   3. 来源补全与词源编辑 → 部件 `SourceEditor`：已实装，见第 3.1 节。
   4. 词条详情、局部编辑和完整编辑：已实装，分三次提交：先修复筛选回包、筛选刷新、详情请求失败和右键编辑取消的问题，再提取部件 `DefinitionForm`（4a），最后迁出页面 `editor`（4b），见第 3.1 节。
   5. 词条列表与筛选：先不拆，留在壳层（2026-12-10 开发者决定）。它被分析、质量检查和标签页从外面驱动（按筛选打开词条列表），放在壳层最自然。
