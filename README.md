# Conlexicon / 构典

[Run locally / 本地运行](#run-locally--本地运行) · [Offline package / 离线目录](docs/VUE3_OFFLINE.md)

Conlexicon is a local-first web dictionary and editor for constructed languages. It manages multiple dictionaries, supports rich lexical entries, and stores each dictionary in its own SQLite file.

Conlexicon 是一个面向人造语言的本地优先网页词典与编辑器。它支持多词典管理和复杂词条编辑，并将每个词典分别保存为独立的 SQLite 文件。

See [docs/README.md](docs/README.md) for architecture, API, migration, and feature-design documentation, and [CHANGELOG.md](CHANGELOG.md) for detailed changes.

架构、API、迁移和专题设计文档见 [docs/README.md](docs/README.md)；详细变更见 [CHANGELOG.md](CHANGELOG.md)。

## Features / 功能

- **Dictionaries**: create, switch, import, export, configure, and delete dictionaries. Conlexicon asks before overwriting a matching ID. The ID in the existing database must match exactly, including case. If the ID is invalid, you can import the file as a new dictionary. The current window pauses editing until the import finishes. A failed validation leaves the original dictionary intact. Creating, switching or replacing a dictionary clears the previous search and filters.
- **Storage**: each dictionary's entries, morphology templates, corpus, documentation, IPA rules, and settings live in its own SQLite file. Legacy JSON is only an explicit import, export, and migration format.
- **Entries** have a lemma, pronunciation, tags, definitions, examples, notes, etymology, sources, and derived-entry backlinks. Each definition can carry its own tags. Filters and counts use both levels together. Open a saved entry to read it, edit the whole entry or edit one section in place. Use New Entry for a blank draft. Cancelling it returns you to the previously selected entry, even if it was still loading.
- **Saving an entry** temporarily locks the form. Repeated saves share one request. Editing an existing entry preserves its creation date. The first page or entry switch waits for success. If the save fails, you can continue editing. If the result is uncertain, check the dictionary before retrying to avoid creating a duplicate. Closing or reloading the page prompts you about unsaved entry or configuration changes, including text still being composed in quick entry, dictionary details or IPA settings. If you choose Save while switching pages and a field needs correction, the navigation drawer closes and focus moves to that field.
- **Deleting an entry** selects a neighbor if you stay on the deleted entry. If you have already moved on, the new selection and any edits on the next page are preserved. Counts, reports and example links on the page you opened update when the deletion finishes.
- **Parts of speech**: only tags listed in the dictionary settings count as parts of speech, so an entry can have several; an empty list means the dictionary does not use them. A word with several parts of speech can put each on its definitions; the entry header marks parts that come from definitions. In the entry list and hover cards, the subtitle shows only the entry's own parts of speech, every meaning is listed (numbered when there are several) and leads with its definition's parts, and the tag row sums up the tags of both layers.
- **Sources**: a source is either a reference to an entry or plain text. References appear as removable cards that can be reordered by dragging or with Alt+arrow keys, while plain text stays editable in the input. Editing another field preserves imported sources that contain commas. Renaming a target keeps the link; deleting it keeps the text without relinking to a namesake. An entry cannot cite itself or the same target twice. Unbound text can be turned into a new entry and linked in one step, and a new derived entry starts with its source already linked.
- **Source suggestions**: suggestions come from the server's lemma search with the same matching rules as the entry list, one line each with part of speech and a short meaning, up to 50 at a time. Homographs are told apart by part of speech and meaning, never by ID. Source links, source cards, derived-entry cards, and lexical-network nodes share one entry hover card.
- **Browsing and filtering**: large lists and root mode load in windows behind one continuous scrollbar. The entry list uses its own navigator in place of the native scrollbar: it positions by entry rather than by pixel, so the thumb follows the pointer while windows load. Hovering it shows where a click would land and floats an index of the current sort (initial letters, or months and years); clicking an index mark jumps to the first entry of that section. Root mode indexes by root and counts positions in groups. On Windows browsers with native middle-click autoscroll, hold the middle mouse button over the entry list and move the pointer up or down to scroll. Search supports per-field strict or fuzzy matching, optional NFC and case folding, and custom equivalence rules. Part-of-speech, analysis, and quality-check filters share one filter bar and keep the current search, sort, and position.
- **Root mode**: derived entries are grouped under their roots, with per-group and global expand/collapse and quick derived-entry creation.
- **Lexical network**: a layered SVG view of sources and derived entries, with animated refocusing, hover details, keyboard support, and a vertical layout on narrow screens. Closing the network shows its last entry and returns focus to the network button once the details load, unless you have already moved focus.
- **Auto IPA**: mapping, syllabification, onset/coda clusters, multi-character phonemes, stress settings, the IPA keyboard, a sandbox, and batch generation. Filling missing pronunciations includes whitespace-only values and skips entries with a blank headword.
- **Morphology** matches each definition's tags in ordered slots and supports table inheritance, cell references and per-entry overrides. Drag table cards across rows to reorder them within a slot, or drop them into another slot to append them. The template editor keeps view switching, save and undo visible while scrolling. Assignment trial and table properties sit in a sticky sidebar on wide workspaces and open in a drawer on narrow ones. Form search, function settings and table-usage analysis are available.
- **Language documentation**: Markdown (CommonMark with tables and strikethrough, rendered by the bundled markdown-it) with split, edit-only, and preview-only modes. Raw HTML shows as text; links open http and https addresses in a new window.
- When **auto-save for docs or corpus items** is on, you can keep typing while your changes are saved. When using an input method, only committed text is saved. If a save fails, the save button appears so you can retry. If the result is unconfirmed, check the saved content first. Retrying a new corpus item could create a duplicate. If your browser asks whether to leave, stay on the page until the latest text is saved.
- **Corpus**: one sentence per item, with an optional name and group. New dictionaries save corpus items manually; auto-save can be turned on in Other Settings. Items keep their order within a group: drag an item in the list, or press `Alt` + `↑`/`↓` on it, to move it, and **New corpus item** places the new item right after the selected one. Each group header has a **⋯** menu (also on right-click) to copy the whole group as ExPex or to rename the group; renaming to an existing name merges the group into it. The content box has bold, italic, and small caps buttons, and **Copy ExPex** copies a saved item as a complete ExPex example labelled with its ID. The list loads in windows and uses the dictionary's search rules. When you use an input method, search waits until you finish composing. Switching pages preserves your search text. Each item lists the definitions linked to it. Definition examples are links to corpus items: search the corpus from the definition (Tab in the empty search box fills in the lemma), link an item, or write a new example, which becomes an ungrouped item when the entry is saved. Drag an example's handle, or press `Alt` + `↑`/`↓` on it, to reorder the examples. Each example in an entry has a button that opens its corpus item, and a corpus item's linked definitions can be unlinked there. Right-click an item in the list to copy it as ExPex, add a new item after it, or delete it. `Ctrl` + click a word of the rendered item to jump to it in the content box. Deleting a linked item asks first and removes its links. The quality page has a corpus section for gloss problems.
- **Gloss rendering**: read the way ExPex reads it. `\gla`, `\glb`, `\glc`, and `\glft` (also `\a`, `\b`, `\c`, and `\ft`) start levels; a level runs to `//` or the next marker, so a long level may wrap over lines and `//` is optional. Text before the first level, or `\glpreamble`, is the preamble shown above the gloss. On `\gla`, `+` starts a new line, `@` joins two items, and `\nogloss{…}` has no gloss below it. ExPex wrappers such as `\ex` and `\begingl` and other commands outside a level are skipped. Braces group one aligned item, `{}` is an empty item, lines starting with `%` are comments, and `\textbf`, `\textit`, `\textsc`, and `\textnormal` format text inline. Text after a closed level or a repeated level makes the item show as written, with the reason. The **i** button by the corpus page title explains the syntax. The corpus and entry examples both align corresponding items across levels. The preamble and each level have their own font, size, bold, and italic settings. Plain-text items use the preamble style.
- **Data analysis**: an on-demand overview of lexicon size, coverage, parts of speech, and editing activity, plus tag and tag-set rankings, multi-POS entries and part-of-speech combinations, root families, orthography, IPA checks and distributions, and morphology statistics. Most figures open the matching entries. Quality checks have their own page, grouped by priority and module.
- **Tags**: a dedicated page keeps one ordered registry of parts of speech, display names, red emphasis, and tag order, saving changes as you go. Reloading or closing the tab prompts you if a field still has a draft or a write is pending. With many tags, a compact view shows several per line for reordering by drag. Each tag's actions are in its right-click menu or the ⋯ button.
- **Settings**: per-dictionary options for parts of speech, tag separators and display replacements (the entry list and the filter menu can each show raw tags instead), a tag order that every entry save applies (Apply arranges existing entries; after the order changes, saving the settings offers to do so), whether the entry list's tag row repeats part-of-speech tags, whether the list's part-of-speech text (subtitle and before definitions) shows raw tags, search defaults, gloss rendering, how unsaved edits are handled when navigating, auto-save, IPA keyboard symbols, and navigation order.
- **Saving settings** temporarily locks the current form in Other Settings, Auto IPA, Morphology Functions and Dictionary Manager. Other Settings leaves tag display preferences and the IPA keyboard untouched. The first page switch waits for the save. If it fails, you can keep editing. If creation is unconfirmed, check the refreshed dictionary list before trying again.
- **Fonts**: Layered Glass prioritizes locally installed Segoe UI Variable Text and Segoe UI, with bundled variable Noto Sans as a fallback. The primary UI face's glyph coverage depends on the installed Segoe version. Classic and Liquid Glass use Noto Sans. Headwords, pronunciations, IPA tools, and serif gloss use bundled Charis, while sans-serif gloss uses Noto Sans with browser-synthesized italics. Monospace gloss, corpus and example text editors, Markdown source and code, and shortcut hints prioritize bundled Noto Sans Mono. See the SIL Open Font License in each `OFL.txt` under `assets/fonts/`.
- **Appearance**: Classic, Layered Glass, and Liquid Glass skins, light and dark themes, and Chinese or English UI; the global skin, theme, language, and density are remembered in `data/index.json`. The Appearance menu (palette icon) holds the skin and the density: Auto uses the compact density in desktop windows up to 920px tall, while Compact and Comfortable apply at any window size to the navigation, page heading, entry cards, and entry detail. Liquid Glass is still being tuned and falls back to plain materials when its optics are unavailable or accessibility modes are on.
- **Layout** adapts to the screen with collapsible navigation and entry list, plus mobile drawers. The + button in the entry-list toolbar also appears beside the list toggle when collapsed and in the mobile top bar. By default, it opens quick entry. Wait for any dictionary management operation to finish first.
- **Quick entry** keeps the current entry open while you enter a lemma, pronunciation, tags and definitions. Turn on Definition Tags to add tags to each definition. Press `Ctrl` + `Enter` or `Ctrl` + `S` to submit. You can keep typing while you wait. A successful save clears only the fields you left unchanged. Submit the next entry separately. If a save is unconfirmed, check Recent entries before trying again to avoid duplicates. Full Edit takes the latest draft into the full editor for sources, examples and notes. Other pages return to the editor through the navigation.

- **词典**支持新建、切换、导入、导出、配置和删除。导入时遇到相同的词典 ID 会先确认是否覆盖。已有数据库中的词典 ID 必须完全相同，包括大小写。ID 无效时可选择重新生成 ID 并导入为新词典。本窗口在导入期间暂停编辑，校验失败时保留原词典。新建、切换或替换词典时清空先前的搜索和筛选。
- **存储**：每个词典的词条、形态模板、语料库、语言文档、IPA 规则和设置都保存在各自的 SQLite 文件中；旧 JSON 只作为显式导入、导出和迁移格式。
- **词条**包含词形、发音、标签、多条释义、例句、备注、词源、来源和反向衍生链接。每条释义可带自己的标签，筛选和统计时合并两层标签。打开已保存的词条后，可阅读、完整编辑或按栏目局部编辑。完整编辑底部提供删除、取消与保存，需要空白草稿时使用“新建词条”。取消新建后回到先前选中的词条，即使新建时它还在加载。
- **保存词条**期间，当前表单暂时锁定，重复保存只提交一次。更新词条会保留原创建时间。切页或换词会等保存成功后再前往第一次选择的目标。保存失败可继续编辑。若提示保存结果未确认，请核对词典后再重试，以免重复新建。词条或配置表单有未保存的改动时，关闭或刷新浏览器页面会先提示，包括快速录入、词典资料和 IPA 设置中尚在组字的输入。从导航抽屉切页并选择保存时，若字段校验失败，抽屉会收起，焦点移到需要修改的字段。
- **删除词条**后，如果仍停留在被删除的词条上，会选中相邻词条。已经换词或切页时，保留新选择和正在编辑的内容。删除完成时，当前页面的相关计数、报告和例句连接随之更新。
- **词性**：只有词典设置中列出的标签才算词性，因此一个词条可以有多个词性；列表留空表示该词典不使用词性。多词性的词可以把词性分别放在各条释义上；词性要么只挂在词条上，要么挂在每条释义上。词条头部显示词条与释义的全部标签，并标出来自释义的标签、两层重复的标签和混用两层的词性，质量检查也会报告后两种情况和没有词性的释义。词条列表和悬浮卡片中，副标题只显示词条自身的词性，全部释义都会列出（多条时编号），每条前显示该释义的词性，标签行汇总两层标签。
- **来源**：来源分为词条引用和纯文本。引用显示为可移除的卡片，可拖动或用 Alt+方向键排序；纯文本留在输入框内编辑。修改其他字段时，含逗号或顿号的导入来源仍按原来的条目保存。目标改名时链接不变，目标删除后保留文本，不会自动关联同名词条。词条不能引用自身，也不能重复引用同一目标。未绑定的文本可一步创建为新词条并完成链接，新建衍生词时来源已预先链接。
- **来源补全**：候选来自服务端词形搜索，与词条列表使用相同的匹配规则；每项单行显示词性和简短释义，每次最多 50 项。同形词以词性和释义区分，不显示 ID。来源链接、来源卡片、衍生词卡片和词汇网络节点共用同一词条悬浮卡片。
- **浏览与筛选**：大型列表和词根模式分窗加载，保持一条连续滚动条。词条列表用自带的导航条代替原生滚动条：按词条而不是像素定位，窗口加载时抓手仍跟手。指针移到导航条上时，会显示点下去会跳到哪里，并浮出按当前排序分段的索引（首字母或年月），点索引直接跳到该段第一条；词根模式按词根分段，位置以组计。在支持中键自动滚动的 Windows 浏览器中，可把指针放在词条列表上，按住鼠标中键并上下移动来滚动。搜索支持逐字段严格或模糊匹配、可选 NFC 与大小写折叠，以及自定义等价规则。词性、数据分析和质量检查产生的筛选共用一个筛选栏，并保留当前搜索、排序和位置。
- **词根模式**：衍生词按词根分组显示，支持单组和全局展开／收起，以及快速新建衍生词。
- **词汇网络**：以分层 SVG 展示来源与衍生关系，切换焦点时连续过渡，支持悬浮详情、键盘操作和窄屏纵向布局。网络节点和词条详情、完整编辑中的衍生词卡片直接显示词条与各条释义的全部词性，去重后按登记表排序。关闭网络后显示最后选中的词条，详情加载完毕后焦点回到“词汇网络”按钮。等待期间已移开焦点时保留新位置。
- **字体**：层叠玻璃的界面优先使用本机安装的 Segoe UI Variable Text 和 Segoe UI，回退到随项目附带的可变版 Noto Sans。首选界面字体的字形覆盖随本机 Segoe 版本而异。经典和液态玻璃使用 Noto Sans。词形、发音、IPA 工具和 Gloss 的衬线选项使用随附的 Charis。Gloss 的无衬线选项使用 Noto Sans，斜体由浏览器合成。Gloss 的等宽选项、语料和例句正文编辑框、Markdown 源码与代码、快捷键提示优先使用随项目附带的 Noto Sans Mono。字体的 SIL Open Font License 见 `assets/fonts/` 下各目录的 `OFL.txt`。
- **自动 IPA**：映射、音节划分、音节首／尾辅音簇、多字符音位、重音设置、IPA 虚拟键盘、沙盒测试和批量生成。只补缺失发音时也处理仅含空白的发音，跳过词形为空白的词条。
- **自动形态学**按槽位组织形态表，按释义标签匹配，支持继承、syncretism 引用及逐词覆写。“形态表格”页分为结构视图（槽位、匹配规则、继承、分配试算和词条数）和表格视图（行列、格的状态、词形试算），两者共用一份草稿。改了匹配规则或在槽位之间移动、增删表后，结构视图顶部显示保存后会增减变化表的自动分配词条数，展开后按表列出增减数和至多 20 个示例词条，表卡片显示增减数，点示例词条把它载入分配试算。同一槽位的表卡片可以跨行拖动排序，拖到另一槽位则追加到末尾。切换视图、保存和撤销放在吸顶的页头。宽屏的试算、表格属性和选表列表随滚动保持可见，选表列表按当前可见空间限高。窄屏用页头打开试算和属性抽屉或选择表格。表头、格和表卡片的菜单可用 `⋯`、右键或 `Shift+F10` 打开，`Alt+方向键` 调整顺序，删除行列或表格后可撤销。表卡片的“新建父表”可让新父表接管链顶的行列，原表继续持有自己的模板格和逐词覆写。“设置父表”在原列表中区分同链、跨链和不可选的候选。行数和列数分别相同的表可跨链设置父表，确认后按位置迁移模板格、引用和逐词覆写。词条详情把适用同一组释义的表放在一起，共用表只显示一次。小表能并排时并排，超宽表可在表内横向滚动。详情和词形试算合并显示 syncretism 和连续的“不存在”，详情用提示底色标出直接覆写的格。完整编辑和形态局部编辑可写每张表的备注和逐词覆写，查看并删除未生效的覆写。形态搜索、函数设置和按表分析可用，分析页可直接打开对应的模板。
- **语言文档**：Markdown（CommonMark，另支持表格和删除线，由随项目附带的 markdown-it 渲染），支持分栏、纯编辑和纯预览模式。页面占满窗口高度，编辑区和预览各自滚动；分栏时两栏按源码行对齐，滚动一栏另一栏跟随，输入时预览自动露出正在编辑的段落或表格行。窗口宽度在 980px 及以下时只有编辑和查看两种模式。原始 HTML 显示为文字，链接只接受 http 和 https 地址，在新窗口打开。
- 开启**文档或语料自动保存**后，保存期间可以继续输入。使用输入法时，只保存已确认的文字。保存失败时会出现保存按钮，供手动重试。遇到“保存结果未确认”时，先核对已保存的内容，尤其是新语料，重试可能重复创建。若浏览器提示是否离开，请留在页面上，确认最新内容已保存再离开。
- **语料库**：一句一条，名称和分组可选。新词典默认手动保存，可在其他设置里打开自动保存。新建时先打开草稿，首次保存后才进入列表。放弃新建草稿会关闭编辑，放弃已有语料的更改会恢复上次保存的内容。同组语料保持顺序：在列表里拖动语料，或在语料行上按 `Alt` + `↑`／`↓`，可以调整顺序；“新建语料”把新语料排在当前选中的那条之后。分组标题行的“⋯”按钮（或右键）可以复制整组 ExPex 或重命名分组，改成已有的名称时并入那一组。内容框上方有粗体、斜体、小型大写按钮；“复制 ExPex”把已保存的语料复制成完整的 ExPex 例句，标签用语料 ID。列表按窗口加载，搜索使用词典的搜索规则。输入法组字结束后再搜索，切页返回时保留搜索词。宽屏列表利用当前可见空间，单栏为下方编辑区留出位置。每条语料列出连接它的释义。释义的例句是对语料的连接：在释义里检索语料（检索框为空时按 Tab 填入词形）并连接，或写新例句，保存词条时会存成一条未分组的语料。拖动例句的把手，或在把手上按 `Alt` + `↑`／`↓`，可以调整例句顺序。词条里的每条例句旁有按钮打开对应的语料，语料页也可以解除与某个释义的连接。在列表里右键一条语料可以复制 ExPex、在它之后新建或删除。按住 `Ctrl` 点渲染结果里的词，光标跳到内容框里的对应位置。删除被连接的语料会先确认并解除连接。质量检查有单独的语料库部分，检查 Gloss 问题。
- **Gloss 渲染**：读法与 ExPex 一致。`\gla`、`\glb`、`\glc`、`\glft`（也可写作 `\a`、`\b`、`\c`、`\ft`）开始一层，一层到 `//` 或下一个层标记为止，所以长的一层可以折行，`//` 也可以省略。第一个层标记之前的文字或 `\glpreamble` 是前言，显示在 Gloss 上方。`\gla` 里的 `+` 换行、`@` 连接两项、`\nogloss{…}` 下方不加注释。`\ex`、`\begingl` 等 ExPex 外壳和层外的其他命令会被跳过。花括号把多个词组成一个对齐项，`{}` 是空项，`%` 开头的行是注释，`\textbf`、`\textit`、`\textsc`、`\textnormal` 用于行内格式。`//` 结束一层后多出的文字或重复的层会让这一条按原文显示并说明原因。语料库页标题旁的 **i** 按钮有格式说明。语料页和词条例句的多层内容都按项对齐。前言及各层的字体、字号、粗体和斜体可独立设置，纯文本语料使用前言样式。
- **数据分析**：按需加载的总览（词汇规模、资料覆盖、词性分布、编辑活动），以及标签与标签集合排行、多词性词条与词性组合、词根家族、正写法、IPA 检查与分布、形态统计；多数统计项可直接打开对应词条。质量检查有独立页面，页头切换词典和语料库两部分，左侧列出分类（词典按优先度和检查模块分组），页头吸顶。
- **标签**：独立的标签管理页，用一张有序的登记表管理词性、显示名、红色强调和所有标签的顺序，每次改动立即保存。显示名、显示上限或添加框中有未提交的文字，或标签改动仍在保存时，刷新或关闭浏览器会触发离开提示。标签很多时可切换到压缩视图，一行显示多个标签，专门用来拖动排序；每个标签的操作在右键菜单或 ⋯ 按钮里。词性区永远在普通标签之前；新标签保存词条时自动登记，未使用的标签显示为灰色，在用标签不能删除。词条列表、筛选菜单和悬浮卡片的标签显示选项也在这一页。搜索、视图切换和添加标签所在的页头吸顶。
- **设置**：默认搜索方式、Gloss 渲染、导航时未保存编辑的处理方式、新建按钮默认打开的编辑器、自动保存和导航排序。
- **保存配置**时，其他设置、自动 IPA、形态函数和词典管理只锁定当前表单。保存“其他设置”保留标签显示偏好和 IPA 键盘。切页会等保存成功后再跳转，失败时留在原处继续编辑。新建词典未收到确认时，请先核对刷新后的词典列表，避免重复创建。
- **外观**提供经典、层叠玻璃和液态玻璃三套皮肤，支持浅色与深色主题及中英文界面。明暗切换共用 160ms 柔边转场，太阳与月亮同时旋转淡换。开启减少动态或浏览器缺少转场能力时即时换色。层叠玻璃用云母底、轻投影外壳和更亮的实色卡片分层，最前方的小型浮层、弹窗或词汇网络使用带亮度混合和细噪点的 WinUI 风格亚克力。液态玻璃仍在调校中，光学效果不可用或开启辅助模式时使用普通材质。皮肤、主题、语言和界面密度保存在 `data/index.json`。导航底部的“外观”菜单（调色板图标）里有皮肤和界面密度两组：自动在高度不超过 920px 的桌面窗口里使用紧凑密度，紧凑和舒适在任何窗口下固定使用，作用于导航、页头、词条卡片和词条详情。
- **布局**采用响应式外壳，导航可以收起，移动端的导航和词条列表使用抽屉。词条列表顶部是搜索框和一行列表表头（左边排序，右边筛选、词根模式和新建），三套皮肤相同。词条列表工具栏的“+”（移动端在顶栏）默认打开快速录入，`Shift` + 点击改为在完整编辑器中新建。其他设置里可以为每部词典交换这两种行为。词典管理操作进行中时，等词典更新完毕再打开快速录入。
- **快速录入**保留当前词条，在浮层中逐行填写词形、发音、标签和释义。开启“释义标签”可给每条释义单独加标签。按 `Ctrl` + `Enter` 或 `Ctrl` + `S` 提交后可以接着输入。浮层下的局部编辑草稿也会保留。取消局部编辑时如需重新加载详情，焦点会先停在详情面板，加载后回到原栏目。保存成功只清空提交后没改过的字段，下一条需要另行提交。若提示保存结果未确认，请先核对“最近创建”，避免重复新建。浮层的“最近创建”先列本次提交的词条，再按创建时间倒序列出更早的词条，向下滚动继续加载，点击一行即打开该词条。窗口不小于 900px 时它在字段右侧占一列，更窄时收成底部的折叠条。“完整编辑”把最新草稿带入完整编辑器，用于补充来源、例句和备注。其他页面通过导航返回词条编辑。

## Keyboard Shortcuts / 快捷键

Press `?` outside a text field to see every shortcut in the app. `Ctrl` and `Cmd` are interchangeable. The main ones:

- `Ctrl` + `K`: jump to the entry search from anywhere except the two gloss text boxes below. Other pages go through the usual unsaved-changes check first.
- `Ctrl` + `Enter`: open quick entry when focus is not in a text field. `Ctrl` + `Shift` + `Enter` opens the full editor for a new entry instead.
- `Shift` + click on "+": use the other way of adding an entry. A dictionary setting chooses which one a plain click opens; the two `Enter` shortcuts above never change.
- `Ctrl` + `E`: edit the current entry when focus is not in a text field.
- With focus in an open full or local edit: `Ctrl` + `Enter` saves, and `Esc` cancels, asking first if there are unsaved changes.
- `Ctrl` + `S`: save the active edit form or module when saving is available. In a Save / Discard / Cancel prompt it chooses Save and closes the prompt.
- `Alt` + arrow keys on a focused sort card or drag handle: move it one place.
- In the corpus content box and a new example box: `Ctrl` + `B` bold, `Ctrl` + `I` italic, `Ctrl` + `K` small caps. Pressing one with the caret or selection inside the same mark removes the mark. `{` gets its `}` when only a space or nothing follows.
- Single-line lemma and IPA fields turn each run of line breaks into a space. In Edge, `Ctrl` + `Z` undoes the insertion in one step.

在文本框以外按 `?` 可以查看应用内的完整快捷键列表。`Ctrl` 和 `Cmd` 通用。常用的有：

- `Ctrl` + `K`：从任何页面跳到词条搜索框（下面两种 Gloss 文本框除外）；在其他页面时先走未保存检查。
- `Ctrl` + `Enter`：焦点不在文本框时打开快速录入。`Ctrl` + `Shift` + `Enter` 改为在完整编辑器中新建词条。
- `Shift` + 点击“+”：改用另一种新建方式。普通点击打开哪一种由词典设置决定，上面两个 `Enter` 快捷键不受影响。
- `Ctrl` + `E`：焦点不在文本框时编辑当前词条。
- 焦点在打开的完整编辑或局部编辑内时：`Ctrl` + `Enter` 保存，`Esc` 取消，有未保存改动时先确认。
- `Ctrl` + `S`：在当前表单或模块支持保存时执行保存。在“保存 / 放弃更改 / 取消”弹窗中按下时选择保存并关闭弹窗。
- 聚焦排序卡片或拖动把手后按 `Alt` + 方向键：移动一位。
- 在语料内容框和写新例句的框里：`Ctrl` + `B` 粗体，`Ctrl` + `I` 斜体，`Ctrl` + `K` 小型大写；光标或选区已在同类标记内时按下去掉标记。输入 `{` 时，后面是空白或没有内容就自动补上 `}`。
- 词形和 IPA 单行框把连续换行转成一个空格。在 Edge 中可按 `Ctrl` + `Z` 撤销整次插入。

## Run locally / 本地运行

Use Node.js 26 and npm for development. Run the following in the project root using Git Bash on Windows or Bash on Linux. Install dependencies again when the lockfile changes. Rebuild after changing the application, server, shared models or assets.

开发推荐使用 Node.js 26 和 npm。在项目根目录执行以下命令，Windows 使用 Git Bash，Linux 使用 Bash。首次检出或锁文件变更后安装依赖，改动前端、服务端、共享模型或资源后重新构建。

```bash
npm ci
npm run build
```

| Purpose / 用途 | Command / 命令 | Data / 数据 |
| --- | --- | --- |
| Everyday use / 日常使用 | `npm start` | Keeps dictionaries in `data/` by default / 默认保存在 `data/` |
| Temporary demo / 临时演示 | `npm run demo -- --entries 60` | Creates sample data and removes it on normal exit / 自动生成词典，正常退出后删除 |
| Watch changes / 监听改动 | `npm run dev` | Rebuilds both targets, leaves servers running / 持续构建两端，保留现有服务进程 |

Open the address printed by the server, normally [http://localhost:4173](http://localhost:4173). Both `npm start` and `node server.js` use the last completed build in `dist/conlexicon/` and `dist/server/`. The default `data/` is beside `server.js`. A relative `CONLEXICON_DATA_DIR` resolves from the server process’s working directory. Keep dictionaries outside build directories.

打开服务打印的地址，默认是 [http://localhost:4173](http://localhost:4173)。`npm start` 和 `node server.js` 都使用 `dist/conlexicon/` 和 `dist/server/` 中已完成的构建。默认的 `data/` 与 `server.js` 同级。相对路径的 `CONLEXICON_DATA_DIR` 以服务进程的工作目录为准。词典请放在构建目录之外。

Run `npm run dev` in a separate terminal. It builds immediately and watches for changes. Wait for a successful build, then refresh for client changes. If the server changed, save your work and restart your server before refreshing. The watcher never starts or stops a server. Run `npm run build` again if the build is missing or damaged, including when the demo cannot find `dist/server/demo.mjs`. An incomplete build blocks startup and returns HTTP 503 for static requests on a running server.

另开终端运行 `npm run dev` 会立即构建并开始监听。等构建成功后，只有前端变化时刷新页面即可。若提示服务端已变化，先保存，再自行重启服务并刷新。监听命令不启动或终止服务。若产物缺失或损坏，或演示提示找不到 `dist/server/demo.mjs`，请用 `npm run build` 重建。构建未完成时无法启动新服务，已运行服务的静态请求会返回 HTTP 503。

### Temporary dictionaries / 临时词典

The demo uses a temporary SQLite directory and a free loopback port. It ignores inherited data, port and LAN settings. Try `--entries 3000` or `--entries 10000` for larger lists. **Export edits before pressing Ctrl+C.**

演示使用独立的临时 SQLite 目录和自动分配的本机端口，不沿用外部的数据目录、端口或局域网设置。大词典可使用 `--entries 3000` 或 `--entries 10000`。**按 Ctrl+C 正常退出会删除演示词典，想保留的修改请先导出 JSON。**

In a full Git clone, `npm run demo -- --pair --entries 60` also runs the pre-Vue version from `pre-vue3` (`5d49d83`). Git and tar extract it into a temporary directory. Leave Node’s native TypeScript support enabled for the historical version. The two servers use independent copies of the same sample dictionary.

在完整 Git 克隆中执行 `npm run demo -- --pair --entries 60` 可同时启动 Vue 版与旧版。命令用 Git 和 tar 从本地历史提取 `pre-vue3` 对应的 `5d49d83`，不切换分支。旧版需要保留 Node 的原生 TypeScript 支持。两个服务使用相同初始数据、独立端口和临时目录。

### Offline use / 离线运行

Run `npm run package:local` to build both targets and create a self-contained directory under `.tmp/`. The command verifies both manifests and the copied files. Copy the whole directory and follow the [offline instructions](docs/VUE3_OFFLINE.md). Use Node.js 22.18 or newer with built-in SQLite. The application and demo run from JavaScript without TypeScript loading or installed npm packages. Fonts and third-party notices are included. Dictionaries are excluded.

执行 `npm run package:local` 重新构建前后端，按两份清单核对文件，生成独立离线目录。完整复制终端打印的 `.tmp/` 下的新目录，按[离线说明](docs/VUE3_OFFLINE.md)运行。需要带内置 SQLite 的 Node.js 22.18 或更新版本。应用与演示都运行构建好的 JavaScript，无需加载 TypeScript 或安装 npm 依赖。目录包含字体和第三方声明，不含词典。

**Before overwriting a dictionary**, export a backup and let all windows finish saving. Pause editing until the import completes. An earlier save request reaching the server late can change data imported under the same ID.

**覆盖导入前请先导出备份**，等所有窗口保存完毕，导入期间暂停编辑。旧保存请求如果稍后才到达服务器，仍可能改写相同 ID 的导入数据。

The server listens on 127.0.0.1 by default. Keep LAN debugging off. The existing opt-in LAN setting gives devices on the network read and write access to the chosen directory. Node’s compile cache under the system temporary directory contains compiled code only. Set `NODE_DISABLE_COMPILE_CACHE=1` to disable it.

服务器默认监听 127.0.0.1。请保持局域网调试关闭，原有的局域网开关会让同网段设备读写所选目录。系统临时目录中的 Node 编译缓存只含编译代码，可设 `NODE_DISABLE_COMPILE_CACHE=1` 关闭。

### Checks / 检查

After `npm ci`, choose the check you need. Browser tests run the type checks and build first. They use the installed Microsoft Edge or the absolute executable path in `CONLEXICON_BROWSER_BIN`. No browser is downloaded automatically.

安装依赖后按需选择检查。浏览器测试自带类型检查和生产构建，默认使用已安装的 Microsoft Edge。非标准安装位置可通过 `CONLEXICON_BROWSER_BIN` 指定可执行文件绝对路径。不会自动下载浏览器。

| Check / 检查 | Command / 命令 |
| --- | --- |
| Application, tools, Playwright and Vue template types / 应用、工具、Playwright 与 Vue 模板类型 | `npm run check:types` |
| All Node checks after building / 构建后的全部 Node 检查 | `node scripts/check-all.mts` |
| Model, SQLite and API checks in a built source copy / 已构建源码副本的模型、SQLite 与 API 检查 | `node scripts/business-checks.mts` |
| One browser suite / 单个浏览器测试文件 | `npm run check:e2e -- e2e/editor.spec.ts` |
| All browser suites / 全部浏览器用例 | `npm run check:e2e -- --workers=2` |

The full Node suite includes the business checks. A source copy with both build directories can run `node scripts/business-checks.mts` without `node_modules/`. The smaller offline distribution omits the test suite. The Node suites and Playwright check the build against the source files and reject stale or incomplete output. Rebuild before invoking Playwright directly.

完整 Node 检查已经包含业务检查。保留两份构建目录、未安装开发依赖的源码副本可单独运行 `node scripts/business-checks.mts`。离线运行包不包含测试。两套 Node 检查和 Playwright 都会核对源码与产物，发现版本过期或不完整即失败。直接调用 Playwright 前先构建。

In a complete Git clone, `node scripts/check-demo.mts --pair` additionally checks identical starting data, independent updates, port conflicts and cleanup for the live comparison.

完整 Git 克隆还可执行 `node scripts/check-demo.mts --pair`，核对两版初始数据相同、后续修改隔离、端口冲突和退出清理。

Each browser case uses a real Node process and a fresh temporary database. After building, `npm run compare` measures startup and writes results under `.tmp/experiment/`. To compare with the pre-Vue version, add `-- --base <directory>` with a separate export of `5d49d83`. See `npm run compare -- --help` for other suites and the [archived comparison](docs/archive/VUE3_EXPERIMENT.md) for the original measurements.

浏览器测试每例创建独立的临时数据库和 Node 进程。构建后运行 `npm run compare` 可测量启动耗时，结果写入 `.tmp/experiment/`。要与 Vue 迁移前的版本对照，先将 `5d49d83` 导出到独立目录，再加上 `-- --base <目录>`。其他测量项目见 `npm run compare -- --help`，Vue 迁移时的原始测量见[历史报告](docs/archive/VUE3_EXPERIMENT.md)。

When using the demo, replace 4173 in the tool addresses below with the printed port.

使用演示服务访问以下辅助页时，把 4173 换成终端打印的端口。

### Liquid Glass Lab / 液态玻璃实验页

A standalone tuning and geometry diagnostic page is available at `http://localhost:4173/liquid-glass-lab.html`. It runs the production optical engine only, does not call application APIs, and does not save parameter changes. Open the built page through the local server. It does not run from a `file://` URL. Its five licensed backgrounds from Unsplash and Pexels are credited in `THIRD_PARTY_NOTICES.md`. See [the Liquid Glass specification](docs/LIQUID_GLASS_SKIN_SPEC.md) for details.

独立的参数调试与几何诊断页位于 `http://localhost:4173/liquid-glass-lab.html`，只运行生产光学引擎，不调用应用 API，也不保存参数改动。构建后须通过本地服务打开，直接打开文件无法运行。五张来自 Unsplash 和 Pexels、具有明确许可的背景图，署名见 `THIRD_PARTY_NOTICES.md`。详见[液态玻璃规范](docs/LIQUID_GLASS_SKIN_SPEC.md)。

### Control gallery / 控件对照页

`http://localhost:4173/control-gallery.html` shows every semantic control recipe and its states side by side under each skin and theme, using the production stylesheets, and runs an in-page contrast and state check. It does not call application APIs or save anything. Open it through the local server; it does not run from a `file://` URL.

`http://localhost:4173/control-gallery.html` 用生产样式表并排展示各语义控件配方及其状态，可切换皮肤与明暗，并在页内检查对比度和状态区分；不调用应用 API，也不保存任何内容。须通过本地服务打开，直接打开文件无法运行。详见[样式皮肤规范](docs/STYLE_SKIN_PLAN.md)第 5 节。

### Acrylic Lab / 亚克力 Lab

The Acrylic Lab shows small and large panels on both sides. Choose a recipe independently for each side and tune each panel in its expanded settings. Dragging either panel from its background moves both panels of that size. Open it through the local server; it does not run from a `file://` URL. [Acrylic Lab](http://localhost:4173/layered-acrylic-lab.html)

亚克力 Lab 在两侧同时展示大小面板。左右可独立选配方，各面板的参数默认展开。拖动非控件区域时，两侧同尺寸的面板同步移动。须通过本地服务打开，直接打开文件无法运行。 [亚克力 Lab](http://localhost:4173/layered-acrylic-lab.html)

## Data Storage / 数据存储

```text
data/index.json              dictionary index, active dictionary, UI language, theme, skin, and density
data/dictionaries/*.sqlite   one file per dictionary: content and settings
```

The `data/` directory is ignored by Git so personal dictionaries are never committed.

Separate Auto IPA vowels with spaces, commas or ideographic commas (for example `a e i o u`). Joined vowels count as a single phoneme. IPA frequency counts respect syllable boundaries, so `a.i` stays separate even when `ai` is listed. Legacy JSON is converted on import.

To upgrade a dictionary from the previous morphology schema, export it as JSON using the previous version and back up the SQLite data. Start the current version with a new data directory and import the JSON. The current version detects the old morphology schema before writing to it.

Legacy JSON tables that declare their size by number can have up to 4,096 rows and 4,096 columns each. The combined count of rows and columns across those tables is limited to 65,536 per dictionary. Exceeding either limit cancels the import and leaves the original dictionary intact. These limits apply only to legacy tables.

Run one server process per data directory. Each process serializes index access and replaces the file atomically. If the index is malformed or a dictionary cannot be read, the app reports the error and keeps the existing index. Only a missing database file removes its entry from the list.

`data/index.json` 保存词典索引、当前词典及全局界面语言、主题、皮肤和界面密度。每本词典的内容与设置保存在 `data/dictionaries/*.sqlite`。索引格式错误或词典读取失败时会报错并保留原索引。只有确认数据库文件缺失时，才从列表中移除登记。Git 已忽略 `data/` 目录。

自动 IPA 的元音音位用空格、逗号或顿号分隔（例如 `a e i o u`）。连写的元音按一个音位处理。IPA 统计保留音节边界，即使登记了 `ai`，`a.i` 仍分别计数。旧 JSON 导入时会自动转换。

升级到新的形态存储结构前，用旧版将每本词典导出为 JSON 并备份 SQLite 数据。用当前版本启动一个新的数据目录，再导入 JSON。当前版本会在写入前识别旧形态结构。

旧 JSON 用数字声明形态表尺寸时，每张表最多 4,096 行、4,096 列，整本词典各表的行数与列数之和最多 65,536。超限时取消导入，保留原词典。现行格式不受这项旧表转换限制。

同一数据目录同一时间只允许一个服务进程写入。索引读取和更新在该进程内串行执行，写入通过原子替换文件发布，不协调多个服务进程。

Startup leaves legacy JSON dictionaries untouched. Import individual files from the dictionary manager. For a directory migration, the script reads the source `index.json` and writes to a separate, empty or new directory. Source and target must remain separate after resolving symlinks and directory junctions. If several files declare the same dictionary ID, it keeps the first successful import and reports later conflicts.

启动时不会自动迁移旧 JSON 词典。单个文件可从词典管理页导入。批量迁移脚本读取源目录的 `index.json`，只写入独立的新目录或空目录。解析符号链接和目录联接后，源和目标也不能相同或互相嵌套。多个文件声明同一词典 ID 时，保留第一本成功导入的词典，并报告后续冲突。

```bash
node scripts/migrate-json-data-to-sqlite.mts --from /path/to/json-data --to /path/to/sqlite-data
```

## Repository Contents / 仓库内容

```text
index.html     Build input and first paint / 构建模板与首屏脚本顺序
ui/            Vue entry, views and components / Vue 入口、页面与组件
workbench.ts   Application composition and commands / 应用装配与命令
vite.config.mts  Local production build / 本地生产构建
app/           Frontend core, workspace, components and pages / 前端基础设施、工作区、共用部件和页面
styles.css     Base styles / 基础样式
theme-*.css    Skins / 皮肤样式
lib/           Models shared by frontend and backend, SQLite repository, API routes / 前后端共享模型、SQLite 仓储与 API 路由
server.js      CommonJS bootstrap for dist/server/server.mjs / 本地 HTTP 服务启动入口
scripts/       TypeScript checks, benchmarks and migration tools / TypeScript 检查、基准与迁移工具
e2e/           Playwright tests and fixtures / 浏览器测试与夹具
docs/          Technical documentation / 技术文档
```

## Notes / 说明

This project is designed for local use. Before deploying it publicly, review file persistence and import/export behavior before exposing it to untrusted users.

本项目面向本地使用。如需公开部署，请先检查文件保存和导入导出逻辑，再向不可信用户开放。
