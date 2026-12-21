# 应用外壳规范

状态：现行规范。完整触摸替代、焦点陷阱与无障碍专项见 [触摸、焦点与无障碍计划](TOUCH_FOCUS_A11Y_PLAN.md)（阶段 A+）；矮窗口的紧凑密度见 [笔记本紧凑密度设计草案](LAPTOP_DENSITY_PLAN.md)。前端代码的分层、页面注册表和浮层栈见第 5 节。

## 1. 目标布局

桌面宽屏：

```text
[全局工具导航] [词条列表] [主编辑/查看区]
```

桌面中等宽度：

```text
[强制收起的图标导航栏] [词条列表] [主编辑/查看区]
```

竖屏移动端：

```text
[紧凑应用栏：菜单 | 当前模块 | 列表 | 主操作]
[主编辑/查看区]
```

- 全局工具导航在移动端成为左侧覆盖抽屉。
- 词条列表成为单独的列表/搜索抽屉。
- 选择词条后关闭列表抽屉并立即显示详情，不再要求滚动到列表底部。
- 抽屉内容独立滚动，页面主体保持自己的滚动位置。

## 2. 状态模型

应用外壳使用独立的进程 UI 状态，核心字段如下：

```js
const shellState = {
  navCollapsed: false,
  wideNavCollapsed: false,
  navDrawerOpen: false,
  browserDrawerOpen: false,
};
```

- 这些状态不写入词典数据。
- 响应式自动折叠和宽屏用户手动折叠已经分开：中等宽度强制使用 rail，宽屏只读写 `wideNavCollapsed`，不会互相覆盖。
- 切换词典时可以保留全局导航状态，但词条列表抽屉应关闭。
- 打开/关闭抽屉不是数据页面切换，不应触发保存弹窗。
- 在抽屉中选择新词条或新模块时，仍必须经过现有未保存处理流程。

## 3. DOM 和 CSS 边界

- 应用外壳使用稳定区域：`app-nav`、`view-browser`、`view-content`、`mobile-app-bar`。
- 用 CSS class 和 `data-*` 表达状态，例如：

```text
data-nav-state="expanded|rail|drawer"
data-browser-state="expanded|drawer"
```

- 桌面收起导航后只显示图标，并使用应用内 tooltip 和可访问名称。
- 导航使用现有内联图标体系，不另用文字圆角块代替常见图标。
- 词条详情没有复制到移动端专用 DOM；同一内容区通过布局状态响应。
- 避免只依赖 viewport 宽度；主工作区可考虑 container query，使 Electron 窗口和网页嵌入都能正确响应。

当前主断点如下；后续仍应以内容是否可用为准：

- 宽屏：约 `>= 1280px`。
- 中等宽度：约 `800-1279px`。
- 抽屉模式：约 `< 800px`。

### 工具页页头

- 每个工具页的页头是视图里的 `.top-bar`：左边是词典名和页面标题，右边是 `.top-actions`。页面级切换用 `.segmented-control`（单选组，方向键直接切换），保存或新建用主按钮，其余用次要按钮，不另造控件样式。页头只放针对整页的操作，只针对一项内容的操作放在那一项的卡片里（如语料的保存、复制和删除）。
- 内容随状态变化的页头控件由页面渲染进 `.view-header-tools`（`display: contents`，作为页头的直接排布项）：`.top-actions` 放在标题右侧，只在部分状态出现的内容各占一行 `.view-header-row`（空行不显示）。页面级切换另加 `.view-header-switch`，液态玻璃把它和语言文档、标签页的分段控件一样注册为紧凑控件表面。控件组间距 `8px`。`< 800px` 时普通 `.top-actions` 隐藏，`.view-header-tools` 里的保留；只在页头提供的操作因此在窄屏没有入口，见审计 A30。
- 需要随时够得到的页面级控件，页头标 `data-sticky-header` 吸顶，现为标签、质量检查、形态表格和窄屏的 IPA。页头底色是 `--ui-page-background`（经典和层叠玻璃等于画布色，液态玻璃为固定的页面渐变），不画分隔线；从下方经过的内容在 `12px` 内淡出，页头与内容的间距不小于这段渐隐。页头把工作区的上边距收进自身，静止时位置不变，吸住后上方仍留出边距；移动端接在应用顶栏下方。控件换行到标题下方时，`measureStickyViewHeader()` 给页头负偏移，标题滚走、只留控件（页头里有 `data-sticky-keep` 的行时只留那一行），并在视图上写出吸住后的可见高度 `--sticky-header-height`，页内吸顶的侧栏贴在它下方 `12px`。
- 页内的选择列表用 `.page-side-list`（可分组，选中项为强调色浅底加左侧强调线，可显示数量），现为形态表格的表格列表和质量检查的分类列表。工作区宽度达到 `760px` 时作为左侧吸顶栏，更窄时改为页头里的下拉框。
- 页内单独滚动的列表标 `data-edge-fade`，上下边缘按能否继续滚动淡出 `12px`（`--edge-fade-size`），现为词条列表、语料列表、形态表格的表格列表和质量检查的分类栏。遮罩只带透明度，各皮肤共用；`app.js` 写 `data-fade-top`／`data-fade-bottom`，渲染出新滚动区后调用 `syncEdgeFades()`，内容高度变化而滚动区尺寸不变时由渲染方调用 `scheduleEdgeFade()`。同样的 `scroll-padding` 让焦点滚入的项避开渐隐区，虚拟列表的定位也留出这段距离。菜单、浮层、弹窗内容、表格的横向滚动和画布不加：它们边缘那一项往往正要读或点，或者边缘并不代表内容到头。
- 内容会在一屏内外切换的视图标 `data-steady-scrollbar`（词条、语料库、标签、质量检查、数据分析、形态表格），在 `>= 800px` 时保持版面宽度不随页面滚动条变化：没有滚动条时 `body` 右侧补上滚动条宽度（`--scrollbar-width`，`measureScrollbarWidth()` 量出）的内边距，有滚动条时补 0，切换词条、语料或页内视图时控件不移动。不用 `scrollbar-gutter`：没有滚动条时预留区只能平涂一种颜色，会截断液态玻璃的渐变。
- 质量检查：页头只有“词典 / 语料库”切换。切换和分类列表上的数量是受影响的词条数或语料条数（不是问题数），与“在词条列表查看”得到的条数一致；数字旁不写单位，单位只在读屏文本里。词典部分的“在词条列表查看”和说明按钮在问题卡片标题行右侧，因此切换时页头不变。左侧分类列表按当前部分分组（词典为“按优先度”“按检查模块”，语料库不分组），数量为 0 的分类禁用。两个部分各自记住上次的分类。
- 数据分析：页头切换五个顶层页（总览、词汇、IPA、形态学、编辑进度），任何宽度都是分段控件；子页签留在页内。页头不吸顶。
- 页头的分段控件可能放不下时，外面包一层 `.view-header-scroll`（`data-edge-fade="inline"`）：控件保持完整宽度，在这一层里横向滚动，两端按能否继续滚动淡出 `20px`，渲染和尺寸变化后用 `revealCheckedSegment()` 只滚动这一层、把当前段露出来。同一层级的页面切换在各页都用分段控件，不按宽度换成下拉框。
- IPA：`> 980px` 时沙盒是吸顶的右栏。更窄时 `placeIpaSandbox()` 把沙盒移进页头的 `.view-header-row`，并给页头加 `data-sticky-header`：一行“输入 → 最终输出”，箭头按钮展开映射和音节划分，展开状态是进程 UI 状态。
- 右侧抽屉：宽屏停靠、窄屏收起的面板打开时移进 `.side-drawer`（原生 `<dialog>`，`showSideDrawer()`／`hideSideDrawer()`），现为形态表格的试算与属性、标签页的显示选项。宽 `min(400px, 100%)`，`Esc`、点外部和“关闭”都能关，焦点在抽屉内循环，关闭后回到打开它的按钮；打开期间全局快捷键不响应。对话框在浏览器顶层，tooltip 和 toast 因此随之移进去；抽屉外的应用内确认框会被它盖住，所以抽屉打开时要弹确认的流程先收起抽屉，确认结束后由页面决定是否重新打开（现为形态表格保存时的删除确认）。窗口变宽到面板停靠时自动收起。

### 语言文档页

- **布局**：视图占满工作区在视口内的高度（桌面是窗口，窄屏是应用顶栏下的工作区），页头按内容排布，面板占据余下高度。页面本身不滚动，可见的编辑区和预览各自滚动；面板最矮 `9rem`，窗口更矮时才出现页面滚动。编辑区不能拖动改高度。
- **页头**：模式切换和“保存文档”放在 `.view-header-tools`，窄屏照常可用，放不下时换到标题下方；没有词典时与面板一起隐藏。关闭文档自动保存时显示“保存文档”。开启后，保存失败或结果未确认时也显示这个按钮，供手动重试。
- **模式**：分栏、编辑、查看，进程内记住用户的选择。`<= 980px` 时没有分栏：分栏按钮隐藏、禁用并移出 Tab 顺序，选了分栏的改为显示并选中“编辑”，变宽后恢复分栏；窄屏主动选的模式（包括点一下已选中的“编辑”）变宽后保留。跨断点使选中项变化时，原在模式组内的焦点跟随选中项。编辑模式下预览不渲染，再次显示时补上。
- **预览渲染**：markdown-it 解析后按顶层块分别渲染，输入时只替换 HTML 有变化的顶层块。段落、标题、列表项、引用、表格行、代码块和分隔线带 `data-line-offset`，即起始源码行相对所在顶层块首行的偏移，插入或删除行不改动其他块的 HTML。紧凑列表省略的段落由列表项承载，同一行上嵌套的多层块只有最外层带锚点。
- **坐标表**：每栏一张“源码行 → 内容 y”的表，文字、栏宽或预览图片变化后重新测量，测量合并到下一帧，只测可见的栏。预览取锚点块上缘在滚动内容中的位置；第一个锚点之前从顶端算起，源码末尾对应内容末尾。编辑区用不可见的镜像 `#docsEditorMirror`：复制 textarea 的字体、行高、内边距、制表符宽度和换行规则，宽度取扣除滚动条的 `clientWidth`，每个源码行一个子元素（空行和末尾换行后的空行也算），软换行计入所在源码行；文字变化时只改写首尾未变部分之间的行。锚点之间按源码行线性插值。
- **分栏同步**：用户滚动一栏时，查出它顶端的源码行，把另一栏滚到这一行能到达的位置；一栏到顶或到底时，另一栏到同一端；另一栏内容整栏可见或预览没有锚点时不动。程序写入 `scrollTop` 后立即读回，位置有变化就记下，该栏下一次滚动事件的值与之相符时不当作用户滚动。
- **输入跟随**：分栏输入时，预览在可滚动范围内保持原位置；光标所在源码行对应的块已完整可见（比视口高的块只要有部分可见）就不动，否则滚到刚好露出它。输入后两帧内编辑区的滚动视为浏览器在显示光标，同样只按这条规则移动预览。
- **位置保持**：页面记着领先一栏顶端的源码行：分栏时是用户最近滚动或输入的一栏，刚进入分栏时是编辑区；单栏时是可见的一栏。切换模式、跨断点和栏宽变化（`ResizeObserver`，以及栏宽与坐标表不符时到来的滚动事件）之后，按新布局重测可见栏，把它们放到这一行。离开再返回时，同一词典且栏宽不变就恢复原像素位置，否则按源码行定位；换了词典则回到顶部。壳层不记录这一页的整页滚动，返回时只调用 `restorePaneScroll()`。
- **保存**只在打开草稿时填入 Markdown。预览和保存都从文本框取值，自动保存回执只更新保存基准，保留模式、草稿、选区、焦点、撤销历史和两栏滚动位置。
- **放弃更改**只丢掉尚未发送的修改。手动保存仍在进行时允许放弃并切页，按词典实例保留该请求。返回时先显示已提交的快照，再次保存仍等它完成。关闭自动保存时，重新打开后的输入需另行保存。若上一笔结果未确认，放弃前先重读词典中的文档。读取失败或期间又有编辑时留在本页并保留草稿。

### 词条列表与工具栏（三套皮肤共用）

- 桌面宽度下词条列表列为 `minmax(240px, 340px)`，详情占剩余空间；`< 800px` 时列表在抽屉里。词条卡片最小高度 `104px`、内边距 `12px`，释义最多两行；紧凑卡片和只有正文的卡片不设最小高度。
- 工具栏是 `index.html` 中的静态结构，没有按皮肤切换的布局。第一行是撑满列表宽度的搜索框：放大镜、输入、清空（有搜索词时）、搜索设置。第二行是平的列表表头：左边为排序文字触发器（显示当前排序的短说法，英文为“Edited · Newest”这类，中文与完整说法相同；完整说法在 tooltip、读屏标签和菜单中；表头宽度不超过 `300px`，即 360px 及以下视口的抽屉里，去掉排序图标并把左右内边距缩到 `6px`；仍放不下时截断），右边依次为筛选、词根模式、细分隔线和新建，均为 `40px` 图标按钮。DOM 与键盘顺序与视觉顺序一致。
- 搜索框内的按钮和表头按钮在三套皮肤里都是平面按钮：静止时没有底、边框和凸起阴影，悬浮和按下显示中性浅底，弹层打开时保留打开态底色；筛选生效时筛选按钮保留强调色边（`--control-context-border`）。新建保留强调色描边配方（快捷键与 tooltip 不变），在表头中改为强调色浅底、无边框无阴影，是表头里唯一默认带底的按钮。
- 圆角由 `--entry-toolbar-radius` 决定：默认 `--radius-control`，液态玻璃覆盖为 `--radius-pill`。玻璃表面、tint 等材质留在皮肤文件。
- 词根模式按钮常驻原位：有筛选时以 `aria-disabled` 禁用，tooltip 说明“清除筛选后可用”，不隐藏。词根模式与筛选互斥。
- 表头下方是状态行（`.entry-list-status`），在有搜索、筛选或处于词根模式时显示，都不在时不显示。带按钮时高 `34px`；只有数量时（单独搜索）是一行文字高，并以 `-4px` 上边距靠向表头。它分三段：说明（筛选图标与筛选名称，放不下时截断，完整名称在 tooltip 中）、数量（不截断）、操作（筛选的重试、切换变体、清除；词根模式的“全部展开／全部收起”）。数量是当前查询的结果总数：搜索为“N 条结果”，筛选为“N 条”（与搜索同时存在时是相交后的数量），词根模式为词根组数。它是独立元素，不拼进筛选名称。查询更新期间保留上一次的数量并变淡。“全部展开／全部收起”是两个位置固定的图标按钮，当前不起作用的那个不显示（`visibility: hidden`，另一个不移位）；搜索会自动展开命中的组，这时两个都不显示。
- 词根模式的列表：词根用普通词条卡片；有衍生词的词根卡右下角叠放展开控件，显示衍生词数量，卡片最后一行为它留出右侧空位。展开后，衍生词是词根卡下方一个面板里的紧凑行（`.derived-entry-row`，每行 `44px`）：词形、词条自身的词性、与词条卡片相同的释义摘要（全部释义连成一行），单行截断，不显示读音和标签；搜索时额外显示读音和命中片段。列表里只分词根和衍生词两级，不区分子辈与孙辈。选中的衍生词以强调色浅底标示。行高与 `app.js` 中的估算常量（`ROOT_DERIVED_ROW_HEIGHT` 等）一一对应，改样式时须同步修改。
- 搜索设置、筛选和排序三个弹层是 `body` 的直接子节点（`.entry-workspace-menu`，fixed 定位，`--layer-floating-menu`），不在 sticky 列表或工具栏的层叠上下文里，也不增加覆盖视口的宿主容器。`lib/entry-toolbar-menus.js` 按触发器位置放置弹层，必要时避让视口边界；搜索设置／筛选面板宽 `340px`、排序菜单宽 `240px`，最大宽度为视口减 `24px`。外部点击同时检查触发器和弹层；Escape 关闭并返回触发器；滚动和 resize 只重新定位，Tab／失焦不关闭；所属工具栏隐藏（抽屉关闭）或离开词条页时关闭。

## 4. 交互与可访问性

- `Escape` 先关闭最上层抽屉或弹窗。
- 抽屉打开后锁定背景交互；完整焦点陷阱、触摸替代交互和无障碍专项见阶段 A+。
- 所有收起按钮提供 `aria-expanded`、`aria-controls` 和中英文 tooltip。
- 抽屉打开时不能破坏虚拟列表测量；容器从隐藏变为可见后要重新测量可见高度。
- 选择虚拟列表条目后，详情定位、词根模式多来源实例和高级筛选返回方式必须保持正确。
- 同一目标的在途详情读取只处理一次。选词与编辑共用处理后的结果，绘制只读取当前状态。目标仍为当前选择时，读取失败显示“无法加载词条详情”并记录一次错误。重新选择可重试。已换词时忽略旧错误，调用方不收到未处理的拒绝。
- 新建词条期间，旧请求可以填充详情缓存，不能覆盖草稿。取消新建返回先前选择时，优先使用缓存，仍在读取则等同一请求，已失败则重新读取。
- 关闭词汇网络后显示最后选中的词条。详情可用时焦点回到“词汇网络”按钮。若详情还没加载完，先把焦点放在详情面板（`tabindex="-1"`），不滚动页面。目标仍是本次读取的词条、面板仍有焦点且没有新的浮层时，读取成功才将焦点转给按钮。读取失败时保留面板焦点。
- 快速录入保存时保留底下正在编辑的局部表单。如果退出局部编辑时详情已经失效，编辑页按当前选择重新读取。若已有有效详情，直接恢复原栏目焦点。等待时沿用详情面板的焦点规则。成功后仅在词条页仍然可见、没有新的编辑或浮层且焦点仍在面板时，返回可见的原栏目。直接从局部编辑打开词汇网络，也要通过未保存检查并等待有效详情。
- 虚拟列表窗口重渲染（滚动、补窗、刷新）复用内容未变的卡片节点（词条列表两种模式与语料列表），内容签名不含选中状态，选中状态就地同步；复用的词条卡片监听器读取当前数据。卡片内容变化而被替换、或保留的行被移动导致焦点丢失时，焦点恢复到同一行同一位置的可聚焦元素，否则 Tab 会回到列表开头形成循环。

- 触发标签、词性和高级筛选等词条结果入口时，移动端打开词条列表抽屉。
- 词条列表抽屉关闭时触发跳转或保存，会记录待聚焦词条，列表重新显示后滚动到当前词条。
- 移动端抽屉打开时，通用确认弹窗的层级高于抽屉。

### 未保存检查

- 词条完整编辑和局部编辑分别使用当前词典的离开设置。尚未提交的改动可直接保存、直接放弃，或弹出“保存 / 放弃更改 / 取消”。选“取消”中断离开。再次打开当前词条页时保留有改动、正在保存或结果未确认的表单。
- **编辑基准**在打开词条时确定。每次打开都建立独立会话，保留当时的词典实例、词条详情和 `updatedAt`。详情缓存刷新不改变基准。新词条只持有本地草稿，预填的内容算改动。完整编辑只在打开时填入控件，局部编辑仅采集本区字段，提交时与打开时的详情合并。
- **手动保存**由本次会话负责。完整编辑校验所有必填字段，局部编辑只校验本区。校验未通过时定位第一个缺失字段，无改动时直接结束编辑。校验通过且需要写入时，按钮、快捷键、确认框和离开检查共用同一份请求和结果。只锁定提交的表单，禁止修改、重排和取消。词条菜单临时禁用删除。慢请求在表单外显示“正在保存词条”，列表、搜索和导航仍可用。
- **保存期间离开**只接受第一个离开目标。即使离开设置为“放弃”，也要等已发出的写入完成。成功时更新词典摘要、标签、详情及相关缓存，创建来源还要更新原词条。只有本次编辑仍有效时才能关闭表单和定位。已有离开目标时优先跳转，跳过默认选词和滚动。重开同一词条或覆盖导入同 ID 词典都会结束旧编辑。
- **保存失败**中断离开，解除锁定，保留草稿和撤销记录。窄屏先收起抽屉，恢复页面滚动位置。没有限制焦点范围的浮层时，恢复原控件的焦点和选区。快速录入、确认框等模态浮层打开时，焦点留在顶层浮层。明确拒绝后可以修正重试。
- **结果未确认**包括发送后失联、等待超过 30 秒或未收到有效的词条回执。按保存失败保留现场，刷新列表供核对，不根据同名词条判断写入结果。以后再离开时必须询问，直接重试创建也要确认重复新建的风险。放弃本地草稿后使相关缓存失效，按需重读。
- **配置表单**涵盖其他设置、自动 IPA、形态函数及词典资料（含新建）。有改动时离开要询问保存、放弃或取消。在词典管理页改选词典、新建、启用另一词典或导入时也要检查。重新打开本页或再点当前词典的“配置”时，有修改、正在保存或结果未确认的表单保持原样。
  - 校验通过后，按钮、保存快捷键和离开检查只提交一次。暂时锁定本表单，等待超过 200 毫秒在表单外显示进度。单独保存成功仍留在本页。已有跳转时仅第一个目标等待结果，失败中断跳转，保留原控件、输入和撤销记录，恢复滚动位置、焦点和选区。模态浮层或 IPA 沙盒正在接收输入时保留其焦点。
  - 其他设置只回填本表单、更新导航。关闭自动保存时，等写入确认后再取消文档或语料的定时任务。形态函数校验引用后写回整个形态模块。自动 IPA 只修改规则和键盘。批量生成前若有修改，先询问是否保存。试算期间离开或修改了配置就丢弃试算。实际重写单独确认，执行期间锁定 IPA 表单并让跳转等待结果。
  - 保存和必要的列表刷新共用 30 秒时限。4xx 可修正重试。超时、失联、5xx 或回执缺少对应模块、ID 不符时保留未确认状态。即使改回原值也需处理。放弃前重读已保存的模块或词典列表，读取失败时保留草稿。新建结果未确认时，只刷新列表供核对，保留草稿和当前工作区。列表未能读回时提示无法核对。再次创建须确认重复风险。已收到新词典 ID 后即按该 ID 编辑，刷新失败不会重复新建。
  - 切换、删除或导入期间，词典管理和模块配置暂不可写。切换时列表与工作区一起就绪后才替换当前词典，读取失败时表单仍对应原词典。导入或删除成功后若读取失败，旧配置继续锁定，点击导航重试读取。
- 形态表格的结构视图和表格视图共用一份草稿，两者之间切换不检查；离开页面、点词条数跳到词条列表、点删除确认里的示例词条时检查整份草稿，有未保存的草稿时关闭浏览器也会提示。
- 标签页离开前提交正在编辑的字段，等保存队列清空后再切换。等待期间新增的写入也要完成。见[标签管理规范](TAG_MANAGER_SPEC.md)第 1 节。
- **快速录入**只能在当前词典的工作区加载完毕后打开。词典管理的切换、新建、配置保存、删除和导入操作从开始到刷新完成，暂不接受快速录入按钮和快捷键。取消或写入失败后解除。删除或导入已成功但工作区尚未读回时继续等待。上一条词条的标签建议只在原词典实例内可用，覆盖导入同 ID 词典会使旧建议失效。
  - 每次提交只创建一条。等待期间可以输入，重复按键、再次提交、关闭、转入完整编辑和跳转到最近创建的词条都不另起操作。成功时按词条 ID 记入本次创建，先前已在较早列表中读到的同一条只移动一次，保留同形词。
  - 用控件标识和提交时的值判断哪些字段可以清空。提交后输入过的字段即使改回原文也保留，开始组字或用 `Tab` 填入建议也算编辑。增删释义和重排行号时复用保留的控件，保持焦点、选区和撤销记录。没有后续输入时换成空草稿并聚焦词形。下一条由用户另行提交。
  - 保存失败保留当前输入。收到 4xx 后可修正重试。失联、超时、5xx 或缺少新词条 ID 时，刷新列表供核对，保留未确认状态。再次创建或转入完整编辑前提示重复风险。重试被拒不能排除之前已经写入。
  - 有草稿或结果未确认时，关闭和打开最近词条先询问保存、放弃或取消。选择保存后又有输入或保存失败，中断原操作。转入完整编辑先等原编辑器通过离开检查，再读取快速录入的最新值。等待时允许输入，其他操作等交接结束。
- 语言文档和语料库受各自的自动保存开关控制。开启后，离开前保存并等到最新输入得到确认。关闭时有修改就询问如何处理。语料已有写入时先等待结果。保存失败中断本次离开。失败未解决时再离开，提供“保存 / 放弃更改 / 取消”，未确认的首次创建还须提示重复创建风险。放弃操作也可返回 `false` 中断离开。自动保存不得退出编辑状态、清空草稿、重置选择、改变滚动位置或破坏撤销历史。见[文档和语料的退出保护](#文档和语料的退出保护)。
- 接入同一检查的入口包括：模块切换、词条切换、抽屉内操作、词汇网络跳转、高级筛选跳转、右键菜单操作和快捷键触发的新建词条。新增入口一律接入。打开或关闭抽屉本身不是页面切换，不触发检查。
- 删除、批量重写、标签自动排序等风险操作使用独立的确认弹窗，不归入“保存 / 放弃更改 / 取消”流程。所有确认都用应用内弹窗，不用浏览器原生 `confirm` / `alert`。确认弹窗是模态的：打开时焦点落在确认按钮，`Tab` 只在弹窗内循环，`Esc` 和点击遮罩等同取消。带输入框的确认弹窗（`appTextPrompt()`，如分组重命名）焦点落在输入框并全选，确认后的处理期间不响应 `Esc`、取消和点击遮罩。
- 删除词条后，仍在原编辑上下文时才关闭对应的编辑器、切到相邻词条并定位。已改选或开始另一份编辑时保留新选择和表单。切到其他页面后仍按原实例更新数据，清除已删除的选择或返回目标。同一实例下的当前页面按需刷新受影响的内容，保留正在编辑的表单。

## 5. 前端代码结构

前端使用原生 DOM，无构建运行，不依赖 npm 包或自制的响应式系统。`app/` 和 `app.js` 是浏览器原生加载的 ES modules，依赖写在每个文件开头的 `import` 里。`lib/` 的共享模型和浏览器专用模块使用 `.mts`，经典脚本只有首次绘制前运行的 `lib/layered-acrylic.ts`、`boot.ts` 和第三方库。一个页面的渲染、保存和离开行为只登记一次，跨层依赖在调用处可见。本节描述当前实现，目标职责与实施顺序见[前端重构计划](FRONTEND_REFACTOR_PLAN.md)。

### 5.1 分层与文件形态

```
lib/              纯模型与自成一体的浏览器模块：不依赖 app，可在 Node 中测试
app/core/         基础设施：i18n、HTML 与 DOM 工具、页面注册表、浮层栈、对话框与 toast、
                  API 客户端、右键菜单
app/workspace/    词典快照、写回与缓存失效，词条详情与关系，编辑会话和各模块的读写操作
app/components/   多处共用的界面部件
app/pages/        每个页面一个文件，默认导出页面描述对象
app.js            壳层的启动与接线、导航、词典切换、词条选择、列表与筛选
```

`index.html` 在应用外壳的标记之前用经典脚本依次运行 `lib/layered-acrylic.ts` 和 `boot.ts`：前者把层叠玻璃的 WinUI 亚克力滤镜工厂放在 `window.ConlexiconAcrylic` 上，后者按上次的偏好设好主题和皮肤并建好亚克力滤镜，所以首次绘制就是对的。模块脚本延后执行，做不到这一点；这两个文件因此不导入也不导出，`ConlexiconAcrylic` 是唯一的 `window.Conlexicon*`。之后是 `lib/vendor/` 的第三方库，最后用 `<script type="module" src="app.js">` 加载壳层；`app.js` 导入 core、工作区、部件、页面和 `lib/` 的浏览器专用模块（列表导航条、词根组布局、词条工具栏菜单、排序控件、液态玻璃引擎），它们再导入自己用到的模块。导入的方向：core 只导入 core，部件和页面导入 core 和部件，没有文件导入 `app.js`；壳层、core、部件和页面都可以导入共享模型、浏览器专用模块和液态玻璃几何模块；共享模型只导入共享模型，浏览器专用模块导入共享模型、浏览器专用模块和几何模块，几何模块只导入几何模块，贴图 Worker 只导入几何模块；依赖图里没有环（`npm run check:types` 检查，5.7）。两个 Lab 和控件对照页各自用与页面同名的 `.ts` 模块（`liquid-glass-lab.ts` 等），可以导入共享模型、浏览器专用模块和几何模块，不导入 `app/`；它们只经本地服务打开。部件和页面要用 `app.js` 的能力时，经 `init(shell)` 传入的接口（5.6）。

- **`app.js`** 是 `index.html` 加载的唯一模块，它的名字只在本文件内可见。页面描述对象按顺序列在开头的 `PAGES` 数组里，由它逐个 `appPages.register()`；页面集合和登记顺序只看这一处，页面循环（退出提示、退出补发等）按这个顺序访问。
- **core 文件**导出的顶层声明就是它提供的接口；只供内部用的辅助函数放进闭包。core 不导入 `app.js`、部件或页面，它依赖的状态（如当前语言）也放在 core 里。
- **工作区**只依赖本目录、core 和共享模型。页面和部件可以引用工作区类型，调用的操作经 `init(shell)` 传入。`app/workspace/dictionary-api.ts` 读取轻量索引和词典工作区。`app/workspace/entry-api.ts` 负责词条详情、关系、创建、更新、删除及创建并绑定来源。详情缓存与形态试算共用读取函数，词条编辑和快速录入共用创建请求的构造。`app/workspace/config-api.ts` 分别准备配置表单和批量生成发音的请求。`app/workspace/autosave-api.ts` 准备文档、语料和合并补发的请求。`app/workspace/corpus-api.ts` 负责移动、分组改名、解除连接和删除。`app/workspace/draft-saves.ts` 管理两页的保存队列和退出判断，`lib/exit-autosave.mts` 合并片段、统计在途字节并选择发送方式。工作区不访问 DOM。
- **完整和局部词条编辑**由 `app/workspace/entry-edit.ts` 管理。控件保管实时输入。提交前先序列化，登记共用的保存结果，再锁定表单。只有仍属本次编辑的结果才能触发页面操作。
- **配置保存**由 `app/workspace/config-save.ts` 协调提交、离开、重试和放弃。`bindConfigForm()` 连接页面校验、请求、提示与控件。`bindModuleForm()` 按加载实例应用模块回执。词典资料按本次打开的表单识别，后台文档回执替换词典快照时仍能保存当前资料。
- **快速录入**每次打开由 `app/workspace/quick-entry.ts` 建立会话，绑定词典实例并管理创建请求和未确认状态。会话同步决定是否启动，只有启动请求的操作能拿到结果。部件据此记录控件和提交时的文本。创建和转入完整编辑使用同一个取值函数。两种编辑流程共用 `lib/entry-edit-model.mts` 的草稿构造和必填规则。
- **词典快照**由 `app/workspace/dictionaries.ts` 按索引顺序管理。索引行只有资料和计数，加载后才有设置、标签、文档和形态。刷新先读齐当前词典，再一起换入索引和工作区。读取失败保留原状态。已有实例与索引的版本相同时复用实例，新建词典按空词典接管。删除或覆盖导入立即停用原实例，即使新词典 ID 与时间戳相同，也不能接收旧回执。
- **词典写回**只替换这次操作返回的字段和时间戳。修改资料时保留模块和计数，文档、设置和形态各自写回一个模块。语料正文由语料页管理，词典快照只取版本。标签登记表不含使用数，使用数单独保存在当前词典的标签查询里。普通写入替换快照，沿用实例。写回不选词、不关表单、不定位。
- **词条写回**由 `app/workspace/entry-writes.ts` 处理手动保存、快速录入、删除和实际写入的 IPA 批次。试运行和零目标不改动词典。按发起时的实例归并，离开编辑器后仍能更新原词典。没有交错写入时按回执更新计数、标签和可用的详情。期间快照被替换则先使相关读取失效，再重读摘要和标签，详情按需重读。同一快照上有多次回读时只接纳最后发起的一次，期间词典实例或快照再次变更则放弃该结果。手动提交、快速录入各自与相应的回读共用 30 秒时限。回读失败不重发已确认的写入。
- **词条读取**由 `app/workspace/entry-reads.ts` 管理。选词、进入编辑、切回词条页和写回后恢复显示时按需读取详情。详情就绪或词汇网络打开、换词时按需读取关系。词汇网络可以浏览与当前详情不同的词条。编辑页和词汇网络只重绘仍匹配的目标。语言切换和布局重绘只读取状态。
- **部件文件**只导出一个与文件名对应的命名空间对象（`morphology-view.js` → `export const MorphologyView = (() => { …; return { … }; })();`）。
- **页面文件**只有默认导出：`export default (() => { …; return { id, render, … }; })();`，即页面描述对象（5.4）。页面不自己登记，导入它没有副作用。
- 模块总是严格模式，给未声明的名字赋值会抛错；任何一个模块加载失败，整个应用都不启动。
- `app/` 的文件加载时只做声明，不访问 DOM、不调用 `app.js`，`window` 上的库只取对象引用、不解构（检查在没有 DOM 的 Node 中导入它们）。DOM 查询和事件绑定放在 `init(shell)` 里，由 `app.js` 启动时调用；页面和部件从自己的节点查询 DOM、自己保存引用，`elements` 只放壳层用的节点。
- 新文件加入 `lib/static-server.js` 的公开静态文件清单；`app/` 和 `lib/` 的新模块由导入它的模块加载。只有必须在首次绘制前运行的代码才写成新的经典脚本，它要加入 `index.html` 和 `scripts/check-app-modules.js` 的页面脚本清单。清单在服务启动时读入，所以加了新文件的代码要重启服务，否则新文件返回 404，应用打不开。
- `app/package.json` 只写 `"type": "module"`，让 Node 把 `app/` 下的文件当作模块（检查用 `require()` 和 `import()` 加载它们，没有它 Node 会打印 `MODULE_TYPELESS_PACKAGE_JSON` 警告并重新解析）；浏览器按 `<script type="module">` 和 `import` 判断，不读它。它不在公开静态文件清单里。
- 能写成纯函数的部分（草稿变换、校验、排序、撤销、请求体构造）放进 `lib/` 并在 Node 中测试，页面和部件只留 DOM、事件和请求；`lib/morphology-draft-model.mts` 是这样的例子。
- **第三方库**放在 `lib/vendor/`，用上游发布的浏览器单文件（UMD），只删掉末尾的 source map 注释，旁边附上游许可证；运行时仍然不需要 `npm install`。现有的是语言文档预览用的 markdown-it（`markdown-it.min.js`，15.0.3，全局名 `markdownit`），页面在第一次渲染时才创建渲染器，加载时不调用它。

### 5.2 core

按加载顺序：

| 文件 | 接口 |
| --- | --- |
| `i18n.js` | `currentLanguage`、`setCurrentLanguage`、`t`、`formatText`、`aText`；文案表在闭包内。导入的绑定是只读的，壳层在读入偏好和切换语言时调用 `setCurrentLanguage()`，各处导入的 `currentLanguage` 随之更新 |
| `dom.js` | `escapeHtml`、`isSaveShortcutEvent`、`submitFormFromSaveShortcut`（配置表单页的 `handleSaveShortcut` 共用）；重绘后按 `data-focus-key` 找回焦点的 `captureFocusKey`、`restoreFocusKey`；边缘渐隐 `scheduleEdgeFade`、`syncEdgeFades`、`updateEdgeFade`、`revealCheckedSegment`、`initEdgeFades`；文本框自动增高 `observeAutoHeightTextareas`、`initAutoHeightTextareas` |
| `config-form.ts` | `configFormControls()` 管理配置表单的 `inert`、`aria-busy`、进度提示以及焦点、选区和滚动恢复 |
| `page-registry.ts` | `appPages`（5.4），以及页面描述对象的类型 `PageDescriptor`、`Dictionary`、`RenderOptions` |
| `overlays.ts` | `appOverlays`（5.5），以及 `LayerOptions`、`Layer`、`ShortcutKind`、`ShortcutRule` |
| `dialogs.js` | `appConfirm`、`appTextPrompt`、`appEditSwitchPrompt`、`appInfoDialog`、`showToast`、`showSideDrawer`、`hideSideDrawer`、`initDialogs` |
| `api.ts` | `request`、`prepareRequest`、`api`、`apiErrorToastMessage`、`showApiErrorToast`、`searchNormalizationValidationMessage` |
| `context-menu.js` | `showContextMenu`、`closeContextMenu` |

需要 DOM 的三项由 `app.js` 在组装完 `elements` 后立即初始化：`initDialogs({ tooltip, hideTooltip })` 查询对话框和 toast 的节点（app tooltip 的显示条件读导航状态，属于壳层，由参数传入，抽屉打开时与 toast 一起移入）；`initEdgeFades()` 创建尺寸观察器并在捕获阶段监听滚动；`initAutoHeightTextareas()` 给带 `data-auto-height` 的文本框建共用的尺寸观察器（只在宽度变化时重算高度），并在 `document` 上委托它们的输入。文本框渲染后由渲染方调用 `observeAutoHeightTextareas(root)`。`showContextMenu()` 在页面滚动时关闭，菜单所在的列表由调用方用 `scrollContainers` 给出。测量粘性高度的 `measureStickySidebarHeights()`、`measureStickyViewHeader()` 读工作区和移动端外壳，属于壳层布局，留在 `app.js`。

### 5.3 部件与页面

部件：

| 部件 | 职责 | 留在别处的 |
| --- | --- | --- |
| `MorphologyView` | 词条侧形态：只读表格、详情区段的 HTML、词条编辑器，以及模板页用的表格标题、菜单定位和表格选项 | 写入详情区段在编辑页 |
| `ReportView` | 分析页与质量检查共用的卡片、在标签页打开标签的链接、动作登记表（词条动作写成 `data-entry-id`，筛选动作留在登记表里、控件带 `data-active-filter-id`，每次重绘前 `clear()`；两页各有一份） | — |
| `GlossView` | 语料页与词条例句共用的 Gloss 渲染与输入：例句、按项对齐的正文、格式按钮与行内标记、成对花括号（`handleBraceInput`）和 `Ctrl`/`Cmd` + `B`／`I`／`K`（`handleFormatShortcut`），只作用于带 `data-gloss-format` 的输入框；Gloss 样式由调用方传入 | — |
| `QuickEntry` | 管理快速录入的控件、提示与建议、释义标签行、提交期间的输入、交接和关闭检查、“最近创建”列表。提供 `open()` 和 `hasDraft()` | 经壳层复用词条草稿、必填规则、创建和写回操作、IPA 生成 |
| `LexicalNetwork` | 词汇网络浮层：打开与关闭、在相邻词条间移动、SVG 场景的构建、布局与过渡；`render()`、`scheduleLayout()`、`relationLoaded(entryId)` | 工作区管理关系请求与缓存，悬停卡片由壳层提供 |
| `SourceEditor` | 完整编辑、局部编辑词源和形态表格页试算选词共用的来源输入：来源卡片（删除、拖动与 `Alt` + 方向键排序、悬停卡片）、按光标所在片段补全。每个输入框的状态保存在部件私有的 `WeakMap` 中。编辑页传入词条 ID、来源和已有摘要。关系稍后到达时，只给当前打开的表单补充缺失的摘要，保留输入、顺序及已选候选项 | 从待建来源新建词条在编辑页 |
| `DefinitionForm` | 完整编辑和局部编辑共用的释义表单：`render`、`states`、`definitions`、`showOptionalField`；例句的写入、语料搜索与连接、解除连接、打开语料和排序，事件在 `document` 上委托 | 增删释义的入口和整份表单的提交在编辑页 |

页面（`id` 与 `state.activeView` 的值相同）：

| 文件 | `id` | 职责 | `commands` | 留在壳层的 |
| --- | --- | --- | --- | --- |
| `editor-page.js` | `editor` | 词条详情、局部和完整编辑（含 IPA 键盘与自动 IPA、形态预览）、新建、新建衍生词和从待建来源新建。页面采集输入，控制表单锁定、提示、焦点、选区和滚动 | `refreshDetail`、`waitForDetailFocus`、`relationLoaded`、`closePendingEdits`、`closeEditor`、`mode`、`isSaving`、`editorSurfaceIsOpen`、`beginNewEntry`、`beginEditEntry`、`beginDerivedEntry`、`deleteEntry`、`focusLemmaInput`、`editFormAt`、`handleEscape`、`refreshFormLocale` | 词条选择、列表与筛选、详情与关系缓存、旧内容占位、悬停卡片、词典实例与缓存失效、根模式跳转、`ipa-single-line` 文本框的换行处理（IPA 页和快速录入也用） |
| `manager-page.js` | `manager` | 词典列表、资料表单、新建、删除、导出和导入 | `isChangingDictionary()`、`changingWorkspace()`、`ensureWorkspace()` | 切换当前词典和新建、删除、导入之后对工作区的改动（`adoptCreatedDictionary`、`forgetDeletedDictionary`、`resetAfterImport`、`forgetDictionaryViewStates`）；正在配置的词典 `state.selectedDictionaryConfigId` |
| `settings-page.js` | `settings` | 显示、搜索、编辑和导航设置 | — | — |
| `docs-page.js` | `docs` | Markdown 编辑与预览、视口内布局与两栏同步滚动（见[语言文档页](#语言文档页)）、手动和自动保存 | `restorePaneScroll`、`cancelScheduledSave`、`forgetDraft` | — |
| `corpus-page.js` | `corpus` | 语料列表（分组、搜索、虚拟滚动、排序）、编辑器、保存队列与自动保存 | `openItem`、`refreshEditorLocale`、`cancelScheduledSave`、`forgetViewState` | 语料的接口路径和标签（例句搜索和质量检查也用） |
| `morphology-functions-page.js` | `morphology-functions` | `leftV`／`rightV` 的识别对象 | — | — |
| `morphology-template-page.js` | `morphology-tables` | 形态表格的结构视图、表格视图、试算和保存 | `openTable`、`renderDerived`、`forgetViewState` | 分析查询（分析页也用）、标签用量 |
| `ipa-page.js` | `ipa` | IPA 规则、沙盒和批量生成 | — | 词条编辑器的 IPA 键盘和自动生成在编辑页 |
| `tags-page.ts` | `tags` | 两个分区的行与压缩视图、搜索、添加、移动、删除、显示偏好 | `open(tags)` | 标签用量（筛选菜单和形态表格页也用）、按标签打开词条列表 |
| `analysis-page.js` | `analysis` | 五个分析页及子页、按词典保存的视图状态 | `queryLoaded`、`rememberScroll`、`rememberedScroll`、`forgetViewState` | 分析查询的定义、状态和加载；生成筛选动作的函数（词条区、质量检查和形态表格页也用） |
| `quality-page.js` | `quality` | 词典检查与语料检查的摘要、问题列表和分页、分类选择与视图状态 | `rememberScroll`、`rememberedScroll`、`forgetViewState` | 检查来源与分类名、问题文案和分类的词条数（词条卡片的质量标记和按质量筛选也用） |

壳层仍直接负责面板显隐和无词典提示（`renderAvailability()`）、面板切换（`renderView()`）、合法页面列表（`ensureValidAppState()`）、页面标题，以及无词典提示里“打开词典管理”按钮的绑定，这些节点留在 `elements`。新增页面要在页面清单、导航和 `app.js` 的 `PAGES` 数组中登记。

### 5.4 页面注册表

`app/core/page-registry.ts` 提供 `appPages.register(page)`、`appPages.get(id)` 和 `appPages.all()`，重复登记抛出错误；`app.js` 启动时登记 `PAGES` 中的每个页面。页面文件默认导出的描述对象，其类型是 `PageDescriptor`（TypeScript 写的页面用 `return { … } satisfies PageDescriptor;` 对照它检查）：

```js
export default (() => {
  // …
  return {
    id: "morphology-tables",              // 与 state.activeView 的值相同
    init(shell),                          // 启动时调用一次：保存接口、查询 DOM、绑定事件
    render(dictionary, options),          // renderActiveView()
    renderLocale(dictionary),             // 切换语言时本页专用的刷新
    confirmLeave(),                       // 离开本页前的未保存检查，返回 boolean 或 Promise<boolean>
    handleSaveShortcut(event),            // Ctrl/Cmd+S；处理了返回 true
    formIsDirty(),                        // 词条或配置表单需要保留时，showView() 重复打开本页不重绘
    hasUnsavedChangesOnExit(dictionary),  // 关闭浏览器时是否提示
    exitAutosave(dictionary),             // 收集待提交片段，登记发出的请求
    resumeAutosave(dictionary),           // 页面恢复后处理最新输入
    onOtherPageShown(),                   // 切换的目标是其他页面
    onEntryDeleted(dictionary, entryId),  // 词条删除完成时，本页正在显示同一词典
    onTagUsageLoaded(),                   // 本页正在显示时，renderAfterTagUsageLoad() 的后半段
    updateLayout(),                       // 本页正在显示时，每次 updateListSidebarHeight() 的后半段
    commands: { openTable(tableId) {} },  // 供 app.js 调用的跨页入口
  };
})();
```

除 `id` 和 `render` 外都可以省略，钩子只在有页面用到时才加。`render` 会用已保存的值重填设置、IPA 等表单，只在需要时调用。

- **语言刷新**：`renderLocale` 不回退到 `render`，回退会静默覆盖未保存的输入；没登记的页面只更新 `applyLocale()` 的公共文案。`refreshEditableSurfaceLocale()` 在页面隐藏时也刷新词条编辑的模式与标题和语料编辑框，语料页可见时它的 `renderLocale` 会再刷新一次，两次都保留。
- **离开检查**由 `leaveActiveView()` 统一执行。`showView()` 和从分析页、质量检查页、形态表格页打开词条筛选的 `activateFilter()` 都调用它。先记住滚动位置，再调用当前页面的 `confirmLeave`。通过后由 `closePendingEditsForPageSwitch()` 转给编辑页的 `commands.closePendingEdits()`，按[未保存检查](#未保存检查)处理本次编辑。词典管理的检查不看有没有当前词典。`showView()` 在离开检查后用 `ensureWorkspace()` 重试导入或删除后失败的读取。其余页面的 `confirmLeave` 和 `formIsDirty` 在没有当前词典时放行、视为没有改动。钩子的结果原样返回，只有没登记钩子的页面直接放行。
- **`onOtherPageShown`** 由 `announcePageShown()` 对目标以外的所有页面调用，`showView()` 和 `activateFilter()` 都会调用。不用只在旧页面上触发的 `onLeave`：标签页的 `commands.open()` 先设置高亮再切页，切页被取消后高亮仍在，要由下一次 `showView()` 清除，而那时旧页面不是标签页。
- **保存快捷键**由当前页面的 `handleSaveShortcut` 处理 `Ctrl`/`Cmd` + `S`。返回 `true` 表示已拦下浏览器默认行为。词条编辑、配置表单和形态表格在按键重复或保存期间只拦截。词条表单锁定后焦点可能回到页面，此时 `Ctrl`/`Cmd` + `Enter` 不打开快速录入，`Esc` 不取消编辑。配置表单可编辑时用 `requestSubmit()` 保留原生校验。
- **退出提示**遍历所有页面的 `hasUnsavedChangesOnExit`，不限当前页面。快速录入有内容、正在提交或结果未确认时也要提示，即使提交后已把全部字段清空。配置表单和词条编辑有改动时不提示。
- **页面隐藏与恢复**由壳层调用当前词典各页的 `exitAutosave` 和 `resumeAutosave`，详见[文档和语料的退出保护](#文档和语料的退出保护)。
- **删除回执**到达时若已离开词条页且原实例仍为当前词典，调用当前页的 `onEntryDeleted()`。管理页只改卡片计数，另行核对新建结果的列表保留原快照。标签页重读用量，语料页刷新连接和列表，形态表格页更新统计与试算结果。分析和质量检查页按新版本加载当前报告。其他页面保留原状。
- **标签用量**：`renderAfterTagUsageLoad()` 先执行 `renderPartFilter()`，再调用当前页面的 `onTagUsageLoaded()`。
- **侧栏高度**：`updateListSidebarHeight()` 每次先执行 `updateEntryBrowserHeight()`（离开词条页或窄屏时由它清理旧的高度变量），再调用当前页面的 `updateLayout()`。
- **分析回包**：`loadAnalysisQuery()` 按请求时的词典 ID 判断归属，当前页面是形态表格页时经 `commands.renderDerived` 刷新，是分析页时经 `commands.queryLoaded(name)`，由分析页判断当前视图是否用这项查询。

#### 文档和语料的退出保护

文档和每个语料草稿各有一条保存队列。自动保存开启时，输入停顿 700 毫秒后提交。手动保存、切页、隐藏和退出复用在途请求。同一对象只允许一笔未完成的写入。确认时核对词典实例、对象、草稿和提交内容，更新保存基准后再读取控件。若确认的是 B，期间已改回 A，接着写入 A。中间多次修改只取最新值。

1. 页面进入隐藏状态、触发 `pagehide` 或 `beforeunload` 时，**同步读取最新输入**，包括尚未触发输入事件的文字。只补发开启自动保存的草稿。文档和已有语料各自提供片段和接收结果的函数，由壳层交给工作区合成一笔 [`POST /autosave`](API_CONTRACT.md#词典元数据与模块级保存)。[首次创建语料](CORPUS_SPEC.md#51-保存)单独提交。已有在途写入或尚未处理的失败时，退出事件不再发请求。
2. **优先用带 `keepalive` 的 `fetch`**。以最终 JSON 的 UTF-8 字节数计，页面内这类请求的在途总量上限为 64 KiB，含首次创建语料。超限时走各自的普通保存。只有浏览器不支持 `keepalive` 时，才对限额内的合并请求尝试一次 `sendBeacon`。发出后不再换通道重发。
3. **`beforeunload` 先登记请求，再同步检查是否要提示**。最新内容没有可延续的请求覆盖、正在普通保存或分组改名、发送失败后仍有修改、上次写入结果不明时，请求浏览器提示。`sendBeacon` 接受请求也无法确认写入。浏览器可以不显示提示，已关闭的页面无法处理随后到达的失败。
4. **页面重新可见或从前进后退缓存恢复时**，复用同一请求的结果。后台收到的失败提示留到页面可见时再显示，只提示仍属于当前草稿且尚未处理的最后一项。

浏览器同步拒收或单个片段收到 4xx 时，可以手动重试，继续输入也会恢复定时保存。失联、5xx、缺少匹配的回执或多个片段的合并请求报错时，写入结果未确认。保留草稿和退出保护，等待用户核对、重试或放弃。后续重试被拒不能排除先前的写入。合并响应按片段分别确认，不能从一个片段推断另一个的结果。

### 5.5 浮层栈

`app/core/overlays.ts` 提供 `appOverlays`：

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

`shortcuts` 的三个值：`run`，全局处理函数照常执行；`pass`，不执行，事件继续传播；`swallow`，不执行，并阻止默认行为和传播。省略的类别和没有浮层时等同 `run`。`Esc`：有 `onEscape` 时栈阻止默认行为、停止后续监听再调用它；没有时，模态层仍不让 `Esc` 落到下面的页面，但保留默认行为，原生 `<dialog>` 因此照常收到 `cancel`。只看栈顶：

| 栈顶 | `Tab` 循环 | `Esc` | `newEntry`：`Ctrl`/`Cmd` + `Enter`（含 `Shift`） | `app`：`Ctrl`/`Cmd` + `K`、`E`，`?` | `pageSave`：`Ctrl`/`Cmd` + `S` |
| --- | --- | --- | --- | --- | --- |
| 确认框 | 是 | 取消（忙碌时不响应） | swallow | pass | `onKeydown`：三选一时等同“保存”，其余只拦下 |
| 说明弹窗 | 是 | 关闭 | swallow | pass | swallow |
| 快速录入 | 是 | 面板自己处理；焦点在面板外时不响应 | pass，面板自己处理 | pass | 面板自己处理；焦点在面板外时 swallow |
| 词汇网络 | 是 | 关闭 | swallow | pass | pass |
| 形态删除确认 | 是 | 取消 | swallow | pass | swallow |
| 右侧抽屉（形态表格、标签显示） | 是 | 原生 `cancel` 事件 | swallow | pass | run：形态抽屉里编辑的就是本页草稿；标签页没有保存快捷键 |

移动端抽屉不进栈：它的开合由每次渲染时的 `syncMobileDrawerBodyState()` 推导，在那里进栈可能落到已打开的模态层之上。它不拦快捷键，`Esc` 由主键盘处理函数在栈没有处理时关闭它，效果与位于栈底相同。菜单、popover、来源补全和 tooltip 也不进栈。

按键的先后：

1. `window` 捕获阶段的 `handleNewEntryShortcut()` 最先执行，自己先查栈顶的 `newEntry`。
2. 浮层内部元素的处理函数（如快速录入面板的 keydown）早于 `document`，开头先查自己是否在栈顶。
3. `document` 主键盘处理函数：`defaultPrevented` 判断和 IPA 输入框的 `Enter` 之后调用 `appOverlays.handleKeydown(event)`，再处理移动端抽屉和词条编辑的 `Esc`（编辑页的 `commands.handleEscape()`）。
4. 之后的 `handleAppShortcut()` 和保存快捷键分别查 `app` 和 `pageSave`。

焦点循环只由栈处理，焦点在浮层容器本身时也算在外面。右侧抽屉的进栈和出栈放在 `showSideDrawer()`／`hideSideDrawer()` 里；形态表格页重绘时会先收起再打开抽屉，窗口变宽时抽屉自动收起，所以 `layer.close()` 能移除不在栈顶的层。词汇网络和快速录入打开前都要等一次异步检查，所以只在还没有层时进栈。各浮层关闭后的焦点去向由各自决定，统一的焦点规则属于[触摸、焦点与无障碍计划](TOUCH_FOCUS_A11Y_PLAN.md)第 6 节。

### 5.6 跨层接口

- `app.js` 启动时按页面和部件分别组装 `shell` 传给 `init(shell)`，只含它用到的能力。代码写 `shell.showView(…)`，依赖在调用处和组装处都看得见；core 的名字直接使用。`shell` 传实时读取的函数，不传词典对象或状态的快照。
- `app.js` 调用页面只经钩子和 `commands`（`appPages.get(id).commands`；编辑页经 `editorCommands()`）。页面之间不直接调用，需要时经 `shell` 转给对方的 `commands`，例如分析页的 `openTemplateTable`、多处的 `openCorpusItem`。跨页入口保留跳转后的目标页检查，因为切页可能被取消。
- 多页共用的状态和查询留在壳层，各页经 `shell` 发起业务操作。写回模块决定失效范围，通过读取模块提供的操作重置详情、回填已保存词条并清理关系。列表和筛选的缓存及刷新操作由入口提供。页面不自行清空这些缓存。
- 每次写回按词典清掉分页缓存、详情缓存、筛选可用性结果和在途筛选请求的记录，重置属于该词典的选中详情。未确认的词条保存可保留上次成功取得的选中详情，供当前编辑恢复。仍在读取的旧详情随写回失效。旧请求不能用迟到的结果填回已失效的缓存。
- 词条、设置、形态、标签写入还会清理该词典的关系缓存。修改有连接的语料、删除时解除连接及单独解除连接也按此处理。只有写入当前词典时才重置普通列表、标签用量和词根窗口，并按需要刷新当前筛选可用性。标签操作可直接回填用量。词典资料、文档、无连接的语料、移动和分组改名不触发这组额外重置。
- 详情按词典和词条 ID 缓存成功的结果，最多 12 条，估算总量上限为 12 MiB。切换选择后，旧请求可以填充缓存，但不能刷新当前详情。再次选回同一词条可以复用在途请求或已缓存的成功结果。写回使此前的读取失效。导航只在当前目标返回 `entry_not_found` 时恢复原选择和词根上下文。
- 关系按词典 ID、词典 `updatedAt` 和词条 ID 区分，最多保留最近请求的 24 项，包含读取中、成功和失败的记录。同一记录的失败不自动重试。更新版本后按新版本读取。淘汰、替换词典实例或清理关系后，旧请求即使标识和时间戳相同，也不能更新新记录或触发重绘。

### 5.7 测试与文件形态检查

- `scripts/check-entry-edit.js` 直接驱动手动编辑、快速录入和词典写回，检查重开、替换、交错回执和未确认状态。浏览器中检查词条保存和离开见 `e2e/editor.spec.js`、`e2e/unsaved-changes.spec.js`，覆盖导入和交错写入见 `e2e/manager.spec.js`、`e2e/quick-entry.spec.js`。`e2e/support/app.js` 的 `holdRequests()` 可在写入前暂停，也可通过 `route.fetch()` 完成写入后暂缓或丢弃回执。检查请求次数、落库内容、跳转目标和失败后的草稿。
- `scripts/check-dictionaries.js` 检查索引切换、加载失败、同 ID 替换、各类写入的失效范围和交错写入后回读的字段。
- `scripts/check-entry-reads.js` 联合检查词典写回、选中详情与关系缓存，覆盖请求复用、失败、淘汰、版本变化和同 ID 重导。`e2e/entry-reads.spec.js` 控制响应顺序，核对旧内容过渡、取消新建、目标不存在、写回、来源补全和词汇网络焦点。
- `e2e/writebacks.spec.js` 分别延迟写入和回执，覆盖删除后切页、切换词典、交错写入、标签页等待期间追加保存，以及同 ID 覆盖导入后词条、语料和形态表格的草稿保护。删除后切页还检查用量失败与重试、显示名失焦保存、词典卡片、语料连接、试算和报告。
- `scripts/check-config-save.js` 检查锁定引发的同步失焦、重复提交、表单替换和未确认状态。`e2e/config-saves.spec.js` 对四个配置表单分别挂起写入和回执，检查焦点、撤销、重试与跳转。词典切换、创建、导入、删除和 IPA 批量操作另核对刷新顺序和实际写入次数。

- 页面行为由浏览器检查覆盖，不在 VM 中拼接页面源码或从 `app.js` 切函数运行。`e2e/saves.spec.js` 在实际写入前后挂起请求，检查恢复、撤销、丢失回执和重开草稿。通过不同顺序派发隐藏、退出及恢复事件，记录真实请求和可取消的 `beforeunload` 结果，并从测试词典读回最终内容。正常切页先保存，难以同时留下两个待存片段。`scripts/check-exit-autosave.js` 在 Node 中调用实际队列，检查片段合并、共享字节上限、拒收和部分确认。
- 文件形态和加载由 `scripts/check-app-modules.js`（登记在 `scripts/check-all.js`，不需要 `npm install`）检查：
  1. 四个页面的脚本按顺序和格式与清单一致：`index.html` 依次是经典脚本 `lib/layered-acrylic.ts`、`boot.ts`、`lib/vendor/markdown-it.min.js`，最后是模块 `app.js`，`boot.ts` 在应用外壳的标记之前；三个辅助页各加载与页面同名的模块，亚克力 Lab 在它之前加载 `lib/layered-acrylic.ts`。页面没有内联脚本，脚本都在静态文件清单中。`app/` 下除 `app/package.json` 外只有直接放在所属层目录里的 `.js` 和 `.ts` 文件，都在静态文件清单中。
  2. 在 Node 中用 `import()` 加载 `app.js` 以外的全部 `app/` 模块。之前按 `index.html` 的顺序运行 `lib/` 的经典脚本（`.ts` 先剥离类型），`globalThis` 上只有 `window` 自身和这些脚本留下的名字，没有 `document`，所以加载时访问 DOM 会失败；加载不新增全局属性；每个部件只导出以文件名命名的命名空间对象，每个页面只有默认导出，是带 `id` 和 `render` 的描述对象，`id` 不重复。
  3. `app.js` 的 `PAGES` 数组里每个名字都是从 `app/pages/` 默认导入的，合起来正好是该目录下的全部文件。
- 类型、名字和导入由 `npm run check:types`（`scripts/check-types.mjs`）检查，`npm run check:e2e` 先运行它。它用开发依赖 TypeScript 的编译器 API（固定在仍提供 JavaScript 编译器 API 的 6.0.3）建三个程序，各读一份配置的选项和文件：浏览器读 `tsconfig.browser.json`（`app.js`、`app/`、`boot.ts`、三个辅助页的模块、`lib/layered-acrylic.ts`、共享模块、浏览器专用模块、几何模块和 `scripts/browser-globals.d.ts`），Worker 读 `tsconfig.worker.json`（贴图 Worker 和几何模块，只有 WebWorker 的类型，没有 DOM），服务端读 `tsconfig.server.json`（`server.js`、页面不加载的 `lib/*.js` 和除浏览器专用、几何、Worker 以外的全部 `lib/*.mts`，共享模块因此在浏览器和服务端各检查一次，几何模块在浏览器和 Worker 各检查一次）。三个程序都另外打开 `checkJs`：关闭时编译器对 JavaScript 文件一条语义诊断都不产生。以下情况失败：
  - TypeScript 文件（`.ts`、`.mts`、`.d.ts`）的任何诊断，都按严格模式；
  - JavaScript 文件里找不到名字（含拼写建议和对象属性简写里的名字）、导入的模块或名字不存在、导入的名字未使用（部分或整条），其余类型错误不报；
  - 语法错误、编译选项错误、文件读不进来；
  - 导入或重新导出未使用相对路径字面量，或路径与磁盘文件名不一致（含扩展名和大小写）。浏览器按字面请求，而 TypeScript 会把 `./a.js` 和 `./a` 解析到 `a.ts`；
  - 违反 5.1 的方向；前端或共享模块导入服务端模块（`server.js`、`lib/*.js` 和浏览器、Worker 配置都没有列出的 `lib/*.mts`）；服务端以外的模块导入 `node:` 内置模块。服务端模块可以导入服务端模块和共享模块；
  - 独立扫描根目录和 `app/`、`lib/`、`scripts/`、`e2e/` 子目录时，自有 TS 源码或声明文件没有任何配置直接收录。每个项目通过相对路径导入的文件也要在该项目的 `files` 或 `include` 中。页面入口必须列入浏览器项目，应用和辅助页的 `workerUrl` 指向 Worker 项目中的入口；
  - 经典脚本（页面不带 `type="module"` 加载的自有脚本）含导入或导出，或剥离类型后无法按经典脚本解析，如顶层 `await` 和 `import.meta`；
  - `app/workspace/` 导入本层、core 和共享模块以外的文件，core 依赖工作区，页面或部件在运行时导入工作区，或在运行时导入只含类型的 `lib/api-contract.mts`；
  - 服务端配置列出了几何模块或贴图 Worker。路径和分层规则同样适用于动态 `import()`、`import type` 和类型表达式中的 `import()`；CommonJS 的 `require()` 按 Node 的规则解析，不在检查之内。

  初始化环只检查剥离后仍存在的静态导入和重新导出。纯类型引用会被擦除，动态导入在调用时才加载。`lib/` 模块的归属由配置推出，避免误导入把服务端文件划进别的范围：浏览器和服务端都列出的是共享模型，浏览器和 Worker 都列出的是几何模块，只有浏览器列出的是浏览器专用模块，只有 Worker 列出的是贴图 Worker。经典脚本和辅助页的模块从四个页面的 `<script>` 标签读出。`scripts/browser-globals.d.ts` 声明第三方库留下的全局函数 `markdownit` 和 `window.ConlexiconAcrylic`。

  脚本自带应当失败和应当通过的用例，覆盖路径、分层、初始化环、诊断筛选和缓存的类型约束。服务端的用例覆盖使用 `document`、导入 `app/` 和浏览器专用模块，以及可以导入 `node:`、CommonJS 和共享模块。Worker 的用例覆盖 Worker 和几何模块使用 `document`、Worker 导入浏览器专用模块和 `app/`，以及 Worker 可以导入几何模块、按 Worker 的签名带转移列表调用 `self.postMessage()`。浏览器的用例另覆盖共享模型或几何模块导入浏览器专用模块、`app/` 导入 Worker、辅助页导入 `app/` 或服务端模块、经典脚本含导入或导出。各用例共用编译器自带声明文件和 Node 声明文件的语法树，浏览器和服务端项目分别收录 `scripts/type-tests/browser/` 和 `scripts/type-tests/server/` 下的编译用例，直接检查调用、解析与响应构造。生产模块不能导入这些用例。预期出错的调用一旦变为合法，`@ts-expect-error` 失效并使检查失败。脚本用 `.mjs` 扩展名，避免被只收 `check-*.js`、无需安装 npm 依赖的 `check-all.js` 执行。
- 需要 core 模块的 Node 检查直接 `require()` 真实模块（TypeScript 文件写出扩展名，如 `require("../app/core/overlays.ts")`，Node 自己剥离类型），core 之间的依赖也用真实实现，只在调用前把浏览器环境（`document`）的桩放到 `globalThis` 上：导入的绑定不能从外部替换。`check-overlay-stack.js` 和 `check-style-contract.js` 的对话框部分这样做；`check-all.js` 让每个检查脚本各在一个进程里运行，模块实例互不影响。`check-dictionary-data-model.js` 另起一个子进程，先把 `globalThis.crypto` 换成只有 `getRandomValues()` 的对象再加载真实的共享模型，确认词典和形态草稿生成 ID 不调用局域网 HTTP 页面里没有的 `crypto.randomUUID()`，加载时就读取 `crypto` 的模块也在覆盖之内。
- `scripts/check-style-contract.js` 检查按钮的语义配色时扫描 `index.html`、`app.js` 和 `app/` 下的全部脚本。
- 浏览器检查在 `e2e/`，用 Playwright 驱动本机的 Microsoft Edge，由 `npm run check:e2e` 运行，不在 `check-all.js` 里；Playwright 是开发依赖，运行应用不需要它。每个测试启动自己的服务（系统分配端口、临时数据目录里的生成词典），页面出现未捕获错误、`console.error` 或 4xx/5xx 请求即失败，所以每条流程也检查了它执行到的代码有没有引用不存在的名字。测试按可访问名称、`id` 和 `data-*` 定位，只断言用户看得见的行为，不依赖文件形态或函数位置，迁移实现时同一组测试前后都要通过。覆盖：各皮肤下打开全部页面、未保存检查（局部编辑、完整编辑、配置表单、放弃新建）、文档和语料的自动保存、编辑期间到达的筛选结果、浮层按键、词条和语料列表的虚拟滚动、标签页（`e2e/tags.spec.js`）、词条详情与编辑（`e2e/editor.spec.js`）、语料库（`e2e/corpus.spec.js`）、配置表单（`e2e/forms.spec.js`）、词典管理（`e2e/manager.spec.js`）、分析页和质量检查页的跳转（`e2e/reports.spec.js`）、快速录入和词汇网络（`e2e/quick-entry.spec.js`）、搜索、筛选、排序和词根模式（`e2e/search.spec.js`）、形态表格（`e2e/morphology.spec.js`，含从其他页面打开筛选时的离开检查）。词条编辑检查取消确认和保存失败后的焦点恢复。其余确认框的焦点规则见[触摸、焦点与无障碍计划](TOUCH_FOCUS_A11Y_PLAN.md)第 6 节。

### 5.8 TypeScript

前端、共享模型和服务端处于[全仓严格 TypeScript 迁移](TYPESCRIPT_PLAN.md)的过渡期。JavaScript 和 TypeScript 文件可以互相导入，导入 JavaScript 时从代码推断类型。各环境收录的文件以项目配置为准。

- **运行**：不构建。浏览器请求 `.ts`／`.mts` 时，静态服务用 Node 自带的 `module.stripTypeScriptTypes(source, { mode: "strip" })` 去掉类型，以 `text/javascript` 返回（`lib/static-server.js`）。`strip` 模式把类型换成等长的空白，行号和列号与源文件相同，不需要 source map。结果按文件缓存到修改时间或大小改变；剥离失败时返回 500，不缓存，改好文件后下一次请求即恢复。Node 直接 `require()` 或 `import` 这些文件。每个服务进程第一次剥离时，控制台打印一行 `ExperimentalWarning`，保留（2026-12-12 开发者决定）。
- **语法**：只用剥离后即为合法 JavaScript 的写法（`erasableSyntaxOnly`）：不用 `enum`、`namespace`、构造函数参数属性，枚举写成字面量联合类型或 `as const` 对象。只导入类型时写 `import type`（`verbatimModuleSyntax`）。导入路径写真实的文件名和扩展名。`.ts`／`.mts` 一律严格模式。
- **扩展名**：`app/` 用 `.ts`（`app/package.json` 把它们标为模块）；经典脚本和辅助页的模块也用 `.ts`，浏览器按 `<script>` 标签决定格式，Node 不加载它们（检查除外）；`lib/` 的模块用 `.mts`：根目录的 `package.json` 没有 `"type"`，`.ts` 会像 `.js` 一样按语法猜测模块类型，导入另一个这样的文件时 Node 打印 `MODULE_TYPELESS_PACKAGE_JSON` 警告。还是 CommonJS 的服务端文件写出扩展名来 `require()` 它们，如 `require("./source-reference-model.mts")`；Node 不会为省略扩展名的路径去找 `.mts`。
- **配置**：`tsconfig.base.json` 放共同的选项（含关闭的 `checkJs`，编辑器因此不为现有 JavaScript 显示类型错误），`tsconfig.browser.json` 加浏览器的模块解析和 DOM 类型并列出文件，`tsconfig.worker.json` 加 WebWorker 的类型并列出 Worker 和几何模块，`tsconfig.server.json` 加 Node 的模块解析（`nodenext`）和 Node 的类型、不含 DOM，根目录的 `tsconfig.json` 只引用这三份，供编辑器发现。Node 的类型是开发依赖 `@types/node`，固定在 README 要求的最低 Node 主版本（22），服务端代码因此不会误用更新版本才有的接口。`tsconfig.server.json` 用 `exclude` 列出 `lib/` 里只在浏览器或 Worker 运行的模块：按服务端检查会因 DOM 名字失败；新加的服务端文件不用登记。

写法：

- **DOM 引用**：页面的 `queryDom()` 返回引用对象，类型取 `ReturnType<typeof queryDom>`，`init()` 里赋值。每个节点经 `requiredElement(selector, HTMLInputElement)` 这样的调用取得：用 `instanceof` 收窄，找不到或类型不对时抛错，页面在启动时就失败，不等到第一次使用。
- **事件目标和标记保证的节点**：委托在页面自己元素上的监听器，事件目标经一个 `event.target as HTMLElement` 的辅助函数取得；标记保证一定存在的祖先和 `data-*` 值用 `closest<HTMLElement>(…)!`、`dataset.tag!` 或封装它们的辅助函数；标记保证是输入框的目标写 `as HTMLInputElement`。这些断言都依赖页面自己的标记，不用于服务端数据。
- **`init(shell)`**：每个页面在自己的文件里声明它需要的 `shell` 形状（如标签页的 `TagsShell`）。`PageDescriptor` 的 `init` 是 `(shell: never) => void`，任何页面自己的形状都能通过；`app.js` 还是 JavaScript，传入的对象是否满足形状不受检查。
- **钩子的类型**：`PageDescriptor` 的钩子写成函数类型的属性，不写成方法：方法的参数按双向检查，一个参数比壳层传入的更窄的钩子也能通过。
- **API 请求和响应**由 `lib/api-contract.mts` 的 `ApiEndpoints` 按方法和路径声明。词典索引和工作区读取、词条读写与关系查询、标签修改和显示偏好、文档与语料写入、配置表单及批量生成发音通过 `app/core/api.ts` 的 `request` 或 `prepareRequest` 推导路径参数、请求体和成功结果。路径参数逐段编码，JSON 在准备时序列化，`payload` 提供与 `send()` 发送内容一致的正文。手动保存先准备请求，登记进行中的保存并锁定表单后才发送。尚未迁移的调用方保留 `api(path, options)`，结果为 `unknown`。两种调用共用发送、错误详情、提示和 204 空响应处理。服务端用实际仓储返回类型组装回执，见[后端接口类型](SQLITE_BACKEND_SPEC.md#模块格式与接口类型)。
- **保存的数据和外部输入**：共享模型中读取保存的数据、请求体和旧数据的规范化函数（设置、文档、语料、释义、IPA 设置、搜索与查询参数等）参数是 `unknown`，用 `lib/plain-record.mts` 的 `isPlainRecord()` 或针对字面量联合的类型守卫收窄后再读字段，不用 `as` 把它们直接当作领域类型。`Array.isArray()` 会把 `unknown` 收窄成 `any[]`，所以数组先赋给 `readonly unknown[]` 的变量，元素再逐个收窄；不是对象的元素丢弃。词条整形 `normalizeEntryFields()` 例外：服务端先校验来源和形态表，它的参数是对应的输入类型，释义仍按 `unknown` 读取。固定键集合的结果写成以字面量联合为键的 `Record`（如 `Record<GlossStyleKey, GlossStyle>`），`Object.fromEntries()` 的结果在注释说明后断言为该类型。
- **`any`、`as` 和 `!`**：不写 `any`；`as` 和 `!` 只用于上面这些标记保证的情况、JavaScript 模块推断出的错误类型（写明原因），以及代码能说明的不变量（写注释）。

## 6. 设计取舍

- 桌面词条列表不提供收起：它不记忆状态，搜索或筛选出结果时又会自动展开，实际很少能保持收起；词典名旁的“⌄”开关还容易被误认成切换词典的下拉菜单。2026-11-09 删除。
- **不迁移到前端框架**（2026-12-11 开发者决定）。保留原生 DOM 外壳。React 19 标签页试点中，焦点、状态同步、拖动和接入代码合计 262 行，原版 271 行。声明式模板简化了动态行和事件绑定，仍需协调已保存值、待保存值与草稿。试点还出现过切换词典后沿用旧显示选项的问题。取舍依据见提交 `4e68110`。现有页面不为统一技术栈重写。新复杂编辑器的局部模板试点见[前端重构计划](FRONTEND_REFACTOR_PLAN.md#26-后续规则编辑器)。
- **使用原生 ES modules**（2026-12-12 开发者决定先迁移 ES modules，再迁移 TypeScript，见提交 `da4c5be`）。依赖由 `import` 声明，浏览器和 Node 在加载时校验导出名。源码使用可擦除的 TypeScript 语法，静态服务按请求剥离类型，启动不需要构建或打包。
- **`lib/` 模块原地使用 `.mts`**。明确模块格式，避免改变根目录的包类型而影响现有 CommonJS 文件。液态玻璃引擎和模块 Worker 都直接导入几何模块。首次绘制的两个脚本必须在解析应用外壳前运行，保留经典脚本格式。
- **部件和页面保留 IIFE 和缩进**：去掉 IIFE 要整份文件改缩进，diff 和 blame 都失去可读性，收益只是少一层包裹。以后改写某个文件时再顺手去掉。
- **页面由 `app.js` 的数组登记，不在导入时登记**：导入时登记要靠副作用导入，加载顺序又成了隐含约定。重复登记由 `appPages.register()` 自己报错，漏登记由 `check-app-modules.js` 对照目录发现。
- **不建通用事件总线**：事件一旦承载业务流程，追踪比直接调用更难。保存后的失效由壳层明确列出，共用的状态不归某个页面所有。
- **类型、名字和依赖检查用 TypeScript 编译器，一个脚本，不另跑 `tsc`**：文本扫描分不清全局名字和同名局部变量，按行匹配导入也处理不了多行导入和注释；编译器有真正的语法树和作用域分析。JavaScript 只查名字和导入、TypeScript 查全部，规则按文件类型分，`tsc` 命令行做不到；依赖方向、环和导入路径的字面检查也要用语法树。它是开发依赖，而 `node scripts/check-all.js` 不需要 `npm install`，所以它只在 `check:types` 和 `check:e2e` 里。
- **不做快捷键注册表**：要解决的是“浮层打开时谁该响应”，浮层栈的 `shortcuts` 规则已经解决；按页面的保存快捷键由 `handleSaveShortcut` 分派。
- **浮层栈接在现有主键盘处理函数里**：放在捕获阶段会先于浮层自己的按键处理执行；另加 `document` 监听器则要重新安排与菜单等监听器的先后。新建快捷键自己查栈，因为改到冒泡阶段会改变它与编辑表单、快速录入的先后。
- **菜单和 popover 不进栈**：它们的关闭规则（点击外部、再次点击、`Esc`）各不相同，也不拦全局快捷键。
- **壳层合并退出补发请求**，让文档和已有语料共用一笔 HTTP 请求，各自确认写入。首次创建语料需要取得新 ID，单独发出。
- **词条列表与筛选留在壳层**（2026-12-10 开发者决定，见提交 `25605de`）。分析、质量检查和标签页可以按筛选打开词条列表。词条选择和详情缓存还服务于分析跳转、词汇网络和保存写回。这些状态由应用外壳统一协调，`app.js` 负责选择、列表和筛选，`app/workspace/` 管理详情和关系缓存、编辑会话与词典快照，并决定写回后的失效范围。详情与两种编辑共用一个页面。
- **语言文档不按滚动比例同步**：按两栏的滚动百分比对齐最简单，但表格、代码块在两边的高度比例差别很大，越往后偏得越远。
- **语言文档不改用代码编辑器组件（如 CodeMirror）**：它能直接给出行位置，还有语法高亮，但输入法、撤销、选区和自动保存草稿的接入都要重做，只为行位置不值得，镜像元素足够。需要编辑器级功能时再单独评估。
- **语言文档的同步不设开关**：默认开启，日常使用中觉得干扰再加设置。
- **窄屏不保留上下叠放的分栏**（2026-12-11 开发者决定）：两个半屏窗口在手机上都太小，编辑和查看两种模式已经够用。
- **不拆 `styles.css`**：`scripts/check-style-contract.js` 直接读取它，样式分文件另做。
