# 前端模块化计划

设计日期：2026-11-26。状态：设计草案，未实施；已有两轮只读复评，意见已并入正文。全部完成后，把仍然有效的约定（目录分层、页面描述对象、浮层栈、文件形态检查）迁入 [App Shell Specification](APP_SHELL_SPEC.md) 和交接文档的仓库速览，删除本文。

本计划不换技术栈：保持原生 JS、无构建、无 npm 依赖，不改用 ES modules，不引入框架或自制的组件、响应式系统。目标是给现有代码定下分层、模块和接口，使一个页面的渲染、保存和离开行为只登记一次，跨层依赖在代码里显式可见。

## 1. 问题

### 1.1 现状

- `app.js` 约 2.02 万行，顶层声明 1,164 个（函数 942 个，`let` 89 个，`const` 133 个），全部处在同一个全局作用域。i18n 表（`const i18n`）约 1,340 行，`elements` 集中存放 263 个 DOM 引用，覆盖所有页面。
- `app/` 下有两个普通脚本：`morphology-view.js`（词条侧形态：只读表格、详情区段、词条编辑器）和 `morphology-template-page.js`（“形态表格”页）。它们是形态重做阶段 2 新写的文件，不是从 `app.js` 拆出的；与 `app.js` 共用全局作用域，在它之前加载，等它加载完才运行。
- 按语法树和作用域统计：`app.js` 用到模板页的 9 个函数、形态视图的 3 个；模板页用到 `app.js` 的 40 个名字、形态视图的 7 个；形态视图用到 `app.js` 的 7 个。两个文件都不给 `app.js` 的变量重新赋值。模板页的 40 个里约一半是基础设施（`t`、`aText`、`escapeHtml`、`api`、`showToast`、`appConfirm`、`showContextMenu`、`showSideDrawer`、`trapFocusWithin`、边缘渐隐与粘性高度等），另有 `state`、`elements`、`activeDictionary`，其余是跨功能调用（标签用量、分析查询与活动筛选、来源自动补全、词典数据更新、页面跳转）。这些依赖没有任何地方声明，私有函数同样进入全局，命名空间只靠 `morphology*` 前缀区分。

### 1.2 耦合点

**壳层逐页分派。** 应用共有 11 个页面（`editor`、`manager`、`settings`、`docs`、`corpus`、`morphology-functions`、`morphology-tables`、`ipa`、`tags`、`analysis`、`quality`）。以下函数各有一串按 `state.activeView` 或按页面的判断，壳层也因此要读各页面的内部状态：

| 函数 | 作用 | 读到的页面内部状态（举例） |
| --- | --- | --- |
| `renderActiveView()` | 渲染当前页面 | 各页面的 render / fill 函数 |
| `renderLocaleActiveView()` | 切换语言后重绘当前页面 | `renderCorpusLocale`、`renderTagManagerZones`、设置页的 masonry 布局 |
| `confirmLeaveUnsavedConfigView()` | 切换页面前的未保存检查 | 各表单的 dirty 判断与保存函数；文档的自动保存分支 |
| 保存快捷键（`document` 的 keydown 处理） | `Ctrl`/`Cmd` + `S` 按页面保存 | 各页面的表单或保存函数；`docsSaveTimer` |
| `hasUnsavedChangesOnExit()` | 关闭浏览器时是否提示 | `docsDraftState`、`corpusDraftState`（不限当前页面），以及快速录入和形态模板 |
| `flushAutomaticModuleSaves()` | 页面隐藏、卸载时补发自动保存 | 文档和语料的草稿；`corpusGroupRenameInFlight`；文档与已保存的语料合并成一次 `/autosave` 请求，未首次保存的语料走自己的 `POST` |

此外还有：

- `showView()` 的页面特例：目标不是标签页时清空 `tagManagerState.highlighted`；目标就是当前页且表单有改动时不重绘（`activeConfigFormIsDirty()` 列举四个配置页）。
- 异步结果与布局回调：`renderAfterTagUsageLoad()` 刷新标签页或形态模板页，`loadAnalysisQuery()` 返回后刷新形态模板页或分析页，`updateListSidebarHeight()` 调用语料和形态模板页的高度函数。
- 跨页入口：分析页打开指定模板（`openMorphologyTemplateTable()`）；词条详情、完整编辑和质量检查打开指定语料（`openCorpusItem()`）。
- 页面清单与 DOM 切换：`ensureValidAppState()` 的合法页面列表、`renderView()` 的面板切换、`renderAvailability()` 的无词典提示与面板显隐（含文档的保存按钮）、`restoreProcessScroll()` 的滚动恢复（含文档的编辑框和预览）、页面标题。前 6 步不动这些；`activateFilter()` 绕过 `showView()` 直接给 `state.activeView` 赋值，也保持原样。

**浮层判断靠列举。** 全局快捷键自己列出哪些浮层打开时不响应：`handleAppShortcut()` 判断 `confirmDialogResolver || infoDialog || quickEntryIsOpen() || networkOpen || morphologyModalIsOpen() || elements.tagDisplayDrawer.open`，`handleNewEntryShortcut()` 判断确认框、说明弹窗、形态弹窗与抽屉和标签显示抽屉，漏了词汇网络，这就是审计 A27。每加一种浮层，两处都要补一项。`Esc` 由 `document` 级主键盘处理函数按固定顺序判断各浮层。焦点循环由各浮层自己调用 `trapFocusWithin()`：快速录入、确认框、形态弹窗、形态抽屉和标签显示抽屉各接一次，说明弹窗和词汇网络没有。两个右侧抽屉共用 `showSideDrawer()`／`hideSideDrawer()`。保存快捷键只排除确认框，说明弹窗打开时 `Ctrl`/`Cmd` + `S` 仍会保存下层页面。

**测试只能切片。** `scripts/check-editor-saves.js` 用 `app.slice(app.indexOf("function …"), …)` 按函数名切出文档、语料、退出与页面切换的代码，放进 VM 测试；函数换了位置或顺序，测试就要跟着改边界。

## 2. 目标与不做的事

目标：

- 每个页面的渲染、语言刷新、离开检查、保存快捷键和退出处理只登记一次，壳层不再读页面的内部状态。新增页面仍要在页面清单、导航和 `index.html` 中登记。
- 打开的浮层组成一个栈，按键只由栈顶决定。
- 页面文件的私有函数不进入全局；页面需要的词条区与壳层能力由显式传入的接口提供。
- 逐步把基础设施和页面移出 `app.js`，每一步都能单独提交、单独验证。

不做：

- 不一次性重写 `app.js`，词条列表、详情和编辑器暂不拆（第 8 步再决定）。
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
app.js            壳层：启动、导航、词典切换；词条列表、详情、编辑器和快速录入
```

`index.html` 按 lib → `app/core` → `app/components` → `app/pages` → `app.js` 的顺序加载。依赖只能指向更早加载的层；页面和部件要用 `app.js` 的能力时，通过 `init(shell)` 传入的接口（3.5）。

文件形态：

- **core 文件**是普通脚本，顶层声明就是它提供的接口（与现在 `app.js` 的写法一致）。只供内部使用的辅助函数放进闭包，不留在顶层。core 不引用 `app.js`、部件或页面的标识符；core 依赖的状态（例如当前语言）随 core 一起移入。
- **部件文件**是一个 IIFE，顶层只声明一个名字，即它的命名空间对象，例如 `const MorphologyView = (() => { …; return { renderDisplay, createEditor, editorFor }; })();`。
- **页面文件**是一个不声明顶层名字的 IIFE，只通过 `appPages.register()` 交出页面描述对象（3.2）。
- 所有 `app/` 文件在加载时只做声明和登记，不访问 DOM、不调用 `app.js`。DOM 查询和事件绑定放在 `init(shell)` 里，由 `app.js` 启动时调用。`scripts/check-dictionary-data-model.js` 已在没有 DOM 的 VM 中按页面顺序加载 `app.js` 之前的全部脚本，这条约束因此会被现有检查覆盖。
- 每个新文件加入 `lib/static-server.js` 的公开静态文件清单。
- 迁出的页面在 `init()` 里从自己的根节点查询 DOM 并自己保存引用，对应的键从 `elements` 删除。

### 3.2 页面注册表

`app/core/page-registry.js` 提供 `appPages`：

```js
appPages.register({
  id: "morphology-tables",              // 与 state.activeView 的值相同
  init(shell),                          // 启动时调用一次：保存接口、查询 DOM、绑定事件
  render(dictionary, options),          // renderActiveView
  renderLocale(dictionary),             // 切换语言时本页专用的刷新；省略时没有这一项，外层流程照旧
  confirmLeave(),                       // 离开本页前的未保存检查，返回 Promise<boolean>
  handleSaveShortcut(event),            // Ctrl/Cmd+S；处理了返回 true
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
- **离开检查**：`showView()` 调用当前页面的 `confirmLeave`，通过后照旧调用 `closePendingEditsForPageSwitch()`。后者处理词条的局部编辑和完整编辑，不限当前页面，保留为壳层步骤。词典管理的检查先于“没有当前词典就放行”的判断，这一顺序保持不变。`confirmLeaveUnsavedConfigView()` 保留，内部改为调用注册表，形态模板页跳到词条列表时继续用它。
- **`onOtherPageShown`** 对目标以外的所有页面调用，条件与现在清空标签高亮的条件一致。只在旧页面上触发的 `onLeave` 不等价：`openTagManager()` 先设置高亮再切页，切页被取消后高亮仍在，要由下一次 `showView()` 清除，而那时旧页面不是标签页。
- **保存快捷键**：局部编辑和完整编辑的判断在前，之后交给当前页面。返回 `true` 表示已拦下浏览器默认行为，不等于发起了保存：形态模板页在按键重复或正在保存时只拦下。配置表单仍用 `requestSubmit()`，保留原生校验；文档手动保存先清自动保存计时器。
- **退出提示**：遍历所有页面，再加上 `app.js` 自己的快速录入草稿；现在的判断就不限当前页面。
- **退出补发**：遍历所有页面的 `exitAutosave(dictionary)`，钩子返回要并入 `/autosave` 的片段（`{ docs }`、`{ corpusItem }`）或 `null`，壳层合并后发一次。未首次保存的语料由钩子发起自己的 `POST` 并返回 `null`，所以同时有文档改动时仍是两个请求，与现在一致。全过程保持同步：`beforeunload` 先补发再判断是否提示，语料先把表单同步进草稿，并复用 `saveCorpus(false)` 的保存队列（重复的退出事件共用首次创建，请求体不超过 64 KiB 才用 `keepalive`）。只处理当前词典。

- **标签用量**：`startTagUsageCheck()` 不动，它的三条完成路径也不动：成功时校验请求号和当前词典的查询键，失败时只校验请求号，缓存命中不通知。`renderAfterTagUsageLoad()` 先照旧执行 `renderPartFilter()`，再调用当前页面的 `onTagUsageLoaded()`，不另加词典检查。登记的只有 `morphology-tables`（`renderMorphologyTemplateDerived()`）和 `tags`（`renderTagManagerZones()`）。
- **侧栏高度**：`updateListSidebarHeight()` 每次都先执行 `updateEntryBrowserHeight()`（离开词条页或窄屏时由它清理旧的高度变量），再调用当前页面的 `updateLayout()`。登记的只有 `corpus` 和 `morphology-tables`。调度时机不变。
- **分析回包不接管**：`loadAnalysisQuery()` 按请求时的词典 ID 判断归属，却用回包时的 `activeDictionary()` 渲染，中间还会规整分析页的视图状态。它只服务形态模板页和分析页，前 5 步原样保留；第 6 步把其中对形态模板页的调用改为 `commands`，条件和参数不变。

还在 `app.js` 里的页面直接用现有函数原地登记，先替换分派，再迁文件。登记放在 `app.js` 开头、`state` 声明之后：函数声明会提升，描述对象只引用函数或用箭头函数包一层，不在登记时读 `elements` 等后面才初始化的常量。这样任何同步调用都晚于登记。

### 3.3 浮层栈

`app/core/overlays.js` 提供 `appOverlays`：

```js
const layer = appOverlays.open({
  element,
  trapFocus: true,
  shortcuts: { newEntry: "swallow", app: "pass", pageSave: "swallow" },
  onEscape() {},       // 省略时栈不处理 Esc
  onKeydown(event) {}, // 浮层自己的按键
});
layer.close();
appOverlays.top();
appOverlays.handleKeydown(event);   // 处理了返回 true
```

`shortcuts` 的三个值：`run`，全局处理函数照常执行；`pass`，全局处理函数不执行，事件继续传播；`swallow`，不执行，并阻止默认行为和传播。没有浮层时等同 `run`。只看栈顶：

| 栈顶 | `Tab` 循环 | `Esc` | `newEntry`：`Ctrl`/`Cmd` + `Enter` | `app`：`Ctrl`/`Cmd` + `K`、`E`，`?` | `pageSave`：`Ctrl`/`Cmd` + `S` |
| --- | --- | --- | --- | --- | --- |
| 确认框 | 是 | 取消（忙碌时不响应） | swallow | pass | 自己处理：三选一时等同“保存”，其余不做 |
| 说明弹窗 | 是（变化） | 关闭 | swallow | pass | swallow（变化） |
| 快速录入 | 是 | 自己处理 | pass，自己处理 | pass | 自己处理；焦点不在面板内时 swallow（变化） |
| 词汇网络 | 是（变化） | 关闭 | swallow（变化，修 A27） | pass | pass（变化，见下） |
| 形态删除确认 | 是 | 取消 | swallow | pass | swallow |
| 右侧抽屉（形态表格、标签显示） | 是 | 原生 `cancel` 事件 | swallow | pass | run：形态抽屉里编辑的就是本页草稿；标签页没有保存快捷键 |
| 移动端抽屉 | 否 | 关闭 | run | run | run |

标“变化”的是本步预期的行为变化；另外，模态浮层打开时，焦点落到页面主体上的 `Esc` 不再取消下层的完整编辑，确认框叠在快速录入上时 `Ctrl`/`Cmd` + `Enter` 由放行改为拦下。词汇网络现在会把 `Ctrl`/`Cmd` + `S` 交给下层的完整编辑，但完整编辑只能经 A27 的漏洞在网络打开时出现。`Ctrl`/`Cmd` + `Enter` 的规则包括带 `Shift` 的写法。实装时都写入 CHANGELOG；对照中发现表外的差别，先改方案再实装。

按键的先后顺序：

1. `window` 捕获阶段的 `handleNewEntryShortcut()` 最先执行，`document` 冒泡阶段的路由拦不住它，所以由它自己先查栈顶的 `newEntry`。
2. 浮层内部元素的处理函数，例如快速录入面板自己的 keydown。它早于 `document`，文档级的栈管不到，所以开头先查自己是否在栈顶，不是就不处理。
3. `document` 主键盘处理函数：保留开头的 `defaultPrevented` 判断和 IPA 输入框的 `Enter`，然后调用 `appOverlays.handleKeydown(event)`，取代现在确认框、说明弹窗、词汇网络和移动抽屉的分支。不新增监听器，它与其他 `document` 监听器的先后不变。
4. 之后的 `handleAppShortcut()` 和保存快捷键分别查 `app` 和 `pageSave`。

栈处理 `Esc` 时阻止默认行为并停止后续监听，与形态删除确认现在的做法一致；普通确认框现在只返回、不阻止默认行为，这是另一处变化。

下层浮层不再自己调用 `trapFocusWithin()`；形态删除确认现在挂在 `window` 捕获阶段的处理函数改为浮层的 `onEscape`。右侧抽屉是用 `showModal()` 打开的原生 `<dialog>`，位于浏览器顶层，进栈和出栈放在 `showSideDrawer()`／`hideSideDrawer()` 里，tooltip 和 toast 仍随之移入移出。形态模板页重绘时会先收起再打开抽屉，窗口变宽时抽屉自动收起，所以 `layer.close()` 要能移除不在栈顶的层。抽屉打开时，抽屉外的确认框按钮点不到也无法聚焦（审计 A32），登记为栈顶解决不了；先按 A32 定下处理方式，再做本步。菜单、popover、来源补全和 tooltip 不进栈。各浮层关闭后的焦点去向保持现状。

A26 记录于 2026-11-10；2026-11-22 的 `7fe2de4` 给确认框加了焦点循环，2026-11-30 用真实按键复测，`Tab` 已不会离开确认框。

### 3.4 逻辑放 lib，DOM 放页面

`lib/morphology-draft-model.js` 是现成的例子：草稿操作是纯函数，在 Node 中有独立检查，模板页只负责 DOM 和事件。迁出页面时，能写成纯函数的部分（草稿变换、校验、排序、撤销、请求体构造）移入 lib 并在 Node 中测试，页面文件只留 DOM、事件和请求。

页面迁出后，相关测试改为在 VM 中加载页面文件，用桩替代 core 接口，通过 `appPages.register` 的桩拿到描述对象，经钩子驱动；不再从 `app.js` 切片。

### 3.5 跨层接口

- `app.js` 启动时组装 `shell`，按页面分别传给 `init(shell)`，只含该页面用到的能力，例如形态模板页的 `activeDictionary`、`activeView`、`showView`、`activateFilter`、`navigateToEntryFromReport`、`resetEntryReadStateAfterSave`。页面代码写 `shell.showView(…)`，依赖在调用处和组装处都看得见。core 的名字直接使用。
- `app.js` 调用页面只经钩子和 `commands`。分析页打开模板时调用 `appPages.get("morphology-tables").commands.openTable(id)`；语料页迁出后，打开指定语料改为它的 `commands.openItem(id)`。跨页入口保留跳转后的目标页检查，因为切页可能被取消。`shell` 传的是实时读取的函数，不传词典对象或状态的快照。
- **壳层保留的 DOM 与共享状态**：迁出页面前先列出壳层直接访问的节点（面板显隐、文档的保存按钮、编辑框和预览的滚动恢复），改由页面的钩子处理或留在壳层；仍被壳层使用的键不从 `elements` 删除。分析查询的状态与加载函数由形态模板页和分析页共用，迁分析页前先移到两者之外。页面之间不直接调用，需要时经 `shell`。
- 形态视图改为部件 `MorphologyView`，依赖同样由 `app.js` 传入。语料的 Gloss 渲染与输入（行内格式、成对花括号、`data-gloss-format` 输入框）由语料页、词条例句和新例句框共用，迁语料时先移成部件，不放进语料页面文件。

### 3.6 文件形态检查

新增 `scripts/check-app-modules.js`，登记到 `scripts/check-all.js`，只查能可靠判断的约定：

1. `index.html` 的脚本顺序符合 3.1 的分层，`app/` 下的文件都在静态文件清单中。
2. 在没有 DOM 的 VM 中依次加载：页面文件恰好登记一次，`id` 不重复、有 `render`；加载后没有新增全局属性。
3. VM 看不到顶层的 `let`／`const`／`class`：在同一个 VM 中把页面文件运行两次，有这类声明时第二次会报重复声明。部件文件先去掉命名空间常量的声明再这样检查，并确认只声明了那一个名字。

它不检查页面是否引用了 `app.js` 的名字，这由审查负责，直到第 8 步用语言本身的作用域保证。

### 3.7 页面迁出顺序

文档 → 形态函数 → IPA → 其他设置 → 词典管理 → 标签 → 分析与质量 → 语料。先迁文档：规模小，又同时用到 `confirmLeave`、`handleSaveShortcut`、`hasUnsavedChangesOnExit` 和 `exitAutosave`，能先验证整套钩子。几个配置表单页结构相近，随后一起。标签、分析与质量和词条区的筛选、跳转有交叉；语料与词条区的交叉最多（例句连接与解除、例句搜索、从例句打开语料、共用的 Gloss 部件），放在最后。IPA 的 `placeIpaSandbox()` 现在在 `app.js` 加载时移动 DOM 并监听宽度，迁出时改到 `init()`；标签页的显示抽屉同样在 `init()` 中绑定。审计 A30 要改文档、词典管理和 IPA 的窄屏页头，与这些页面的迁出分开提交。形态模板页已在 `app/` 中，第 6 步改成页面文件。每迁一页：移动代码、改为 IIFE 登记、从 `elements` 删掉它的键、组装 `shell`、改写相关测试。

## 4. 设计取舍

- **不改用 ES modules**：`app.js` 有被重新赋值的全局量（如 `state = normalizedState`、`editorMode`、`corpusDraftState`），ESM 导入的是只读绑定，要先全部包成对象；现有测试在 `node:vm` 中按经典脚本加载代码，也要改写。IIFE 加显式传入的接口得到了 ESM 最主要的好处，即显式的依赖关系。以后若改 ESM，这种文件形态的改动是机械性的；改用 ESM 仍按交接文档的约束单独提交。
- **不建通用事件总线，也不预留失效钩子**：事件一旦承载业务流程，追踪比直接调用更难。保存后的失效仍由 `resetEntryReadStateAfterSave()` 明确列出；标签用量等状态由词条区、标签页和形态模板页共用，不归某个页面所有。
- **不做源码依赖扫描器**：文本扫描分不清全局 `state` 和同名局部变量，只能误报或漏报；按文件列允许名单也约束不了什么，同时加一处引用和一条名单就能通过。可靠的扫描需要语法分析器，与零依赖冲突。
- **不做快捷键注册表**：问题在于“浮层打开时谁该响应”，浮层栈的 `shortcuts` 规则已经解决；按页面的保存快捷键由 `handleSaveShortcut` 分派。把所有快捷键改成注册表的改动面大，现阶段没有对应收益。
- **core 用普通脚本，部件和页面用 IIFE**：core 是所有层都要用的接口，写成顶层声明与现有代码一致，迁移只需移动；部件和页面是私有实现最多、最需要隔离的部分。
- **浮层栈接在现有主键盘处理函数里**：放在捕获阶段会先于浮层自己的按键处理执行；另加 `document` 监听器则要重新安排与菜单等监听器的先后。
- **新建快捷键自己查栈**：改成冒泡阶段会改变它与编辑表单、快速录入的先后，涉及面更大。
- **退出补发由壳层合并**：保持 `/autosave` 一次写入文档和已保存语料的行为。
- **菜单和 popover 不进栈**：它们的关闭规则（点击外部、再次点击、`Esc`）各不相同，也不拦全局快捷键；进栈会扩大第 4 步的改动面，收益要等触摸与焦点计划统一 popover 行为时才有。

## 5. 待定事项

- 排期：本计划是架构清理。路线图要求每批不把架构清理、视觉调整和新功能混在一起，同时最多推进功能线和界面线各一条；本计划占哪个位置、何时开始，待开发者决定。
- 第 4 步的范围：A27 可以先单独修（`handleNewEntryShortcut()` 补上 `networkOpen`）；是否还要完整的浮层栈，到那时再定。
- 第 8 步（词条区是否拆分、`app.js` 是否整体包进 IIFE）在前 7 步完成后再决定。
- 页面迁出后，个别测试如果无法只通过描述对象的钩子和 DOM 表达，是否允许页面额外暴露测试接口，到对应页面时再定。

## 6. 实施步骤与验收

每一步单独提交。每一步都运行 `node --check`（改动的每个文件）、`node scripts/check-all.js` 和 `git diff --check`，并在临时数据目录的测试实例中做浏览器检查。

1. **渲染与语言刷新**：新增 `app/core/page-registry.js` 并加入 `index.html` 和静态文件清单；11 个页面原地登记；只接管 `renderActiveView()`、`renderLocaleActiveView()`、`renderAfterTagUsageLoad()` 和 `updateListSidebarHeight()` 中按页面的部分。其他入口都不动：`renderView()`、`renderAvailability()`、`loadAnalysisQuery()`、质量检查的回包、形态模板页自己的回包与布局观察器、`placeIpaSandbox()`、`activateFilter()` 以及页面内部的刷新。行为不变：调用哪些函数、参数、顺序和次数都与现在一致。`render` 不能多调用，它会重填设置、IPA 等表单，文档页还可能安排自动保存。语言刷新逐页登记如下：

   | 页面 | `renderLocale` |
   | --- | --- |
   | `editor` | `renderPartFilterLocale()`、`renderEntries({ allowQueryStart: false })`、`renderDetail({ preserveEditorForm: true })`、`renderLexicalNetwork()` |
   | `manager` | `renderDictionaryManager()`，不填表单 |
   | `settings` | 只重排 masonry，不填表单 |
   | `docs` | `renderLanguageDocs(dictionary)` |
   | `corpus` | `renderCorpusLocale(dictionary)` |
   | `morphology-functions` | 不登记 |
   | `morphology-tables` | `renderMorphologyTemplatePage(dictionary)` |
   | `ipa` | `renderIpaSandbox()`，不填表单 |
   | `tags` | `renderTagManagerZones()` |
   | `analysis`、`quality` | `renderAnalysis(dictionary)`、`renderQuality(dictionary)` |

   验收，三项都要通过：
   - **新旧分派对比**：旧的一边取自上一提交；新的一边加载真实的 `page-registry.js`、`app.js` 中的真实登记和改后的四个分派函数，只替换末端的渲染函数与 I/O，不另写模拟登记。覆盖 11 个页面、有无词典；词典管理页上当前词典与正在配置的词典不同；`preserveEditorSurface` 省略、`false`、`true`；标签用量的成功、失败、缓存命中、被新请求淘汰和中途切换词典；侧栏先清理后测量。两边的调用、参数、顺序和次数必须完全相同；再确认 11 个页面都已登记、没有重复，并走一次实际启动。现有检查不覆盖这些分派。
   - **完整检查**：`node scripts/check-all.js`，其中包含加载顺序和静态文件清单。
   - **浏览器对照**：在临时数据目录中逐页打开；在词典管理、设置、IPA、形态函数、文档、语料和形态表格中改动但不保存，切换语言，输入、焦点和滚动与改动前的版本一致（以旧版实测为准，例如语料页切换语言时会重建编辑框）；标签用量和分析查询返回后照常更新；词条完整与局部编辑、词根列表、窄屏形态抽屉，以及语言偏好保存失败后的第二次语言刷新也与旧版一致；请求次数相同；控制台无错误。

   静态文件清单在服务启动时读入，`index.html` 则实时读取。换上新代码后要重启服务，否则新文件返回 404，应用打不开；回退这一提交后刷新页面即可（旧页面若仍请求已删除的文件，尚未重启的新进程返回 500）。不涉及数据迁移。
2. **离开检查与保存快捷键**：接管 `confirmLeave`、`onOtherPageShown`、`handleSaveShortcut`，四个配置页的表单改动判断也改由页面登记（`formIsDirty()`），供 `showView()` 的同页判断使用。行为不变。
   验收：各页面“保存 / 放弃更改 / 取消”三条路径；没有词典时的词典管理页；各页面的 `Ctrl`/`Cmd` + `S`，包括按住、保存途中和原生校验不通过；保存失败或取消后草稿保留；形态模板页在途保存时离开；标签高亮的清除时机，包括切到标签页被取消之后。
3. **退出处理**：接管 `hasUnsavedChangesOnExit` 和 `exitAutosave`。行为不变。
   验收：沿用 `scripts/check-editor-saves.js` 的现有断言，不放宽：重复的退出事件共用首次创建请求，创建期间继续输入后提示未保存并在取得 ID 后补存，分组改名期间不补发；另测文档与已保存语料同时有改动时只发一次 `/autosave`，文档与未首次保存的语料同时有改动时各发一次；`sendBeacon` 失败时的回退、64 KiB 的 `keepalive` 界限、补发先于提示判断。配置表单或词条编辑有改动时，现在关闭浏览器不提示，本步不改变。
4. **浮层栈**（是否做完整的栈见第 5 节）：先定 A32 的处理方式，再按 3.3 实施。
   验收：3.3 的表逐格对照，与现状的差别只有 3.3 列出的变化；快速录入上叠确认框等两层组合，包括焦点被放回下层时下层不处理按键；抽屉打开时的 `cancel`、确认框忙碌、下层局部编辑、请求期间改变宽度；`Esc` 每次只关最上层；抽屉随重绘和窗口变宽收起后栈里不留残项；各浮层关闭后的焦点去向不变。
5. **基础设施移入 core**：i18n（含 `t` 和 `aText`）、HTML 与 DOM 工具、API 客户端、对话框与 toast、右侧抽屉、右键菜单；需要 DOM 的在 `init()` 中查询。`showContextMenu()` 现在直接监听词条列表和语料列表的滚动，改为由调用方传入滚动容器。
   验收：中英文切换、各类确认与说明弹窗、toast（含抽屉打开时）、API 错误提示、右键菜单（含两个列表滚动时关闭）；无 DOM 的 VM 能加载全部 core 文件。
6. **形态文件与文件形态检查**：`morphology-template-page.js` 移到 `app/pages/`，`morphology-view.js` 移到 `app/components/`，改用 `shell` 和 `commands`，同时删除 `app.js` 中的原地登记；新增 `scripts/check-app-modules.js`。行为不变。
   验收：形态表格页的两个视图、试算、保存与离开检查；从分析页打开指定模板；词条详情和两种编辑器里的形态部分；用语法树核对两个文件没有对 `app.js` 名字的自由引用。
7. **逐页迁出**（3.7 的顺序，每页一次提交）。
   验收：该页面的全部功能和未保存检查；相关测试改为加载页面文件；`elements` 中该页面的键已删除。
8. **收口**：决定词条区是否继续拆分；页面和部件都不再引用 `app.js` 的名字后，可以把 `app.js` 整体包进 IIFE，此后误引用会在执行到时抛出 `ReferenceError`。
