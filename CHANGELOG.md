# Changelog

本文件记录 Conlexicon 的重要功能、行为与兼容性变更。

自 2026-09-19 起，日期表示变更实际完成日期，而非提交或发布日期；同日追加到同一日期段。更早历史日期和编号保留原样。

## 2026-12-20

### 改进

- **工作区的依赖检查（F2）**。应用入口可以导入 `app/workspace/`，工作区可使用本层、core 和共享模块。页面和部件只能引用工作区类型，不能经动态加载或重新导出绕过。运行时导入 `lib/api-contract.mts` 也会报错。应用模块加载检查核对四个目录及各自的静态文件登记。
- **词条客户端（F2）**。`app/core/api.ts` 按方法和路径推导参数、请求和响应，集中编码路径参数。原有 `api(path, options)` 与新调用共用发送和错误处理，返回类型收紧为 `unknown`。标签修改沿用现有共享类型，改经新客户端发送。标签显示偏好仍由设置接口保存。
- 词条详情缓存、形态试算、完整与局部编辑、快速录入经 `app/workspace/entry-api.ts` 读写。提交前序列化草稿，新建及创建来源都去掉草稿 ID，更新按路径指定词条。创建来源返回原词条详情，其他写入不提供该字段。手动保存仍在登记共用结果、锁住表单后发送，保留超时、错误提示与离开流程。静态清单改用新模块路径，接口类型和编译用例不公开。
- 浏览器项目加入 17 个直接调用客户端的类型反例。真实 HTTP 测试覆盖特殊字符 ID、提交快照、来源绑定与回滚、例句 ID、可选标签、错误详情、未匹配的方法和路径、导出下载头，另核对三种写入的请求上限。
- `scripts/benchmark-cold-start.js` 在同一服务上用两个独立浏览器上下文分别测首卡。客户端与 `b935bf4` 的无依赖副本在千词词典上交替各 15 轮，首次打开中位数均为 176.2 ms，配对差值中位数 −0.7 ms。再次打开分别为 131.9 和 131.2 ms，配对差值中位数 +0.7 ms。
- **词条服务端（F2）**。详情、创建、更新、创建并绑定来源由 `lib/entry-http.mts` 按共享契约组装响应。请求体从 `unknown` 收窄，词条 ID 仍按新建生成、更新取路径处理。保留形态、来源和语料校验顺序，来源绑定仍在同一事务内完成。SQL、保存范围、状态码和错误码保持不变。
- `lib/entry-details.mts` 按批次组装详情、释义与例句、来源及形态覆写。用两本临时词典对照 `b935bf4` 和 F2，1,205 条详情、工作区、快照和导出的 JSON 字节一致。服务端增加 8 个类型反例。另在副本中误发草稿 ID、漏写来源基准、发音、例句 ID、计数或原词条回执，六处都在实际构造位置报错。
- **词条手动编辑（F3）**。完整编辑和局部编辑共用 `app/workspace/entry-edit.ts`。打开时固定词典实例、词条详情和 `updatedAt`，重开同一词条也建立独立会话。完整表单只在打开时填入，局部表单只交出本区字段，会话用打开时的详情补齐其余字段。快速录入和手动编辑共用 `lib/entry-edit-model.mts` 的草稿与必填规则。保留现行整条 PUT，未启用 A05 版本条件。创建来源时只在本地保留词典身份，`sourceBinding` 按契约发送原词条、位置、版本和来源列表。
- 会话在表单失焦前登记已序列化的提交，按钮、快捷键和离开检查共用结果。离开、Esc 和创建重试一次只接受一个决定。确认框被替代或本次编辑已结束时，中止原来的操作。上一次创建结果未知时，随后一次明确拒绝仍保留核对与重试提示。
- **写入回执**由 `app/workspace/entry-writes.ts` 按原词典归并。完整编辑、局部编辑和快速录入共用摘要、标签、详情及原词条写回。关系缓存按词典清理，后台词典的回执不重置当前列表。删除或覆盖导入后，旧回执和旧回读均不能写进新实例。只有发起保存的编辑仍有效时才能关闭表单、选词或定位。
- 写入期间词典快照有其他更新时，先使相关缓存失效，再读回统计与标签，详情按需重读。多次回读以最后发起且仍匹配当前快照的一次为准。手动提交与必要的回读共用 30 秒时限，回读失败不重发已确认的写入。新增的运行时模块已列入静态清单，更新代码后需重启服务。
- 会话测试覆盖重开、切换、删除、同 ID 重导、交错回执和三笔写入后的乱序回读。9 个类型反例在临时副本中分别触发编译错误。Edge 验证重开后仅改备注不重复创建例句语料、覆盖导入前的保存不能解锁新表单、快速录入结果不被先提交的完整编辑覆盖。另测真实 400 拒绝和窄屏 30 秒超时，核对焦点、选区和重试保护。
- **文档和语料保存接口（F4a）**。`lib/api-contract.mts` 声明文档保存、语料创建与更新、合并补发的请求与响应。`app/workspace/autosave-api.ts` 和 `lib/autosave-http.mts` 分别检查浏览器调用和服务端回执。JSON 客户端公开准备好的路径与正文，首次创建语料按实际发送的正文判断容量。路径、保存范围、发送方式、事务顺序与错误码保持不变。增加 11 个类型反例，并用临时 SQLite 词典验证合并补发、首存锚点和文档成功后语料失败的部分提交。

### 修复

- **词条重复提交和迟到回执覆盖草稿（F0，A59）**。完整编辑和局部编辑的按钮、快捷键、确认框和离开检查共用一次保存。双击或连按 `Ctrl`/`Cmd` + `S` 只写一次。新建来源同时更新原词条的绑定。回执只结束发起保存的那次编辑。
- 提交前沿用各分区的必填规则，校验失败时聚焦第一个缺失字段。提交后只锁当前表单，超过 200 毫秒显示“正在保存词条”。锁定期间不能修改、重排、删除或取消，`Esc` 不关闭编辑，`Ctrl`/`Cmd` + `Enter` 不另开快速录入。词条菜单会说明删除暂不可用的原因，关闭菜单时收起提示。局部保存后焦点回到刚编辑的分区。
- 保存期间切页、换词或新建只保留第一个离开目标，即使设置为放弃也等待同一回执。成功后优先跳转，跳过默认选词和滚动。重选当前工具页时保留改动。失败时中断跳转，收起窄屏抽屉，恢复焦点、选区和滚动位置，保留草稿和撤销记录。
- 失联、等待超过 30 秒或回执缺少词条时提示结果未确认，保留草稿并刷新列表供核对。再次离开时询问处理方式，直接重试创建也要确认。放弃本地草稿后重新读取相关数据，避免把已经写入的内容误显示为旧值。
- 用临时万词词典对照连按保存和保存后立即切页，分别覆盖有无释义。空闲 8 次、与搜索实际重叠 8 次，每次只有一个创建请求，返回 201，读回均为一条。另用 Edge 控制写入前和写入后的延迟，覆盖创建来源、例句连接、失败重试和回执丢失。
- **词条和 IPA 的 HTTP 写入校验（F1a，A58）**。新建、更新和创建来源在规范化前检查[词条字段](docs/API_CONTRACT.md#词条写入校验)。错误包装、文本、标签、释义和例句整次返回 400 `invalid_entry_payload`，避免清空原数据或写入 `[object Object]`。显式传 `sources: null` 返回 `invalid_source_reference`。客户端指定新词条 ID、来源绑定冲突、形态错误和缺失语料沿用各自错误码。
- [IPA 设置](docs/API_CONTRACT.md#ipa-写入校验)的包装、映射、音节、重音或键盘格式错误时返回 400 `invalid_ipa_settings_payload`。保留直接提交和对象包装、字符串或数组形式的音节列表、合法省略与空列表清空。临时 SQLite 契约测试逐次核对拒绝后的内容、连接、计数和版本。
- **JSON 导入校验（F1b，A58）**。新建、覆盖、重新生成 ID 和目录转换在丢弃空行或转换文本前检查词条、释义、例句、语料和 IPA 字段。格式错误返回 400 `invalid_import_payload`，消息指出字段和数组下标。无效来源、例句缺少目标语料和重复实体 ID 保留专门的错误码。转换服务只选取旧词典包中的一本词典，拒绝嵌套词典包。旧例句、字符串来源、组合元音和重音映射仍可导入，允许省略字段和显式空列表。
- 用临时词典通过真实 HTTP 拒绝 21 组异常导入，逐次读回原词典、例句连接和当前选择。旧格式导入后导出再换 ID 导入，词条、语料和 IPA 一致。目录转换逐本报告坏文件，继续转换合法文件，源文件不变。
- **类型检查漏检（F2，C20）**。`npm run check:types` 独立扫描自有 TS 源码和声明文件，检查各项目直接收录的依赖、HTML 入口与贴图 Worker 地址。首次绘制脚本剥离类型后按经典脚本解析。新增 16 个用例，并在隔离副本中验证漏列入口、漏列独立文件、非法语法和跨层导入都会失败。
- **覆盖导入后仍显示旧词条（F3）**。在词典管理页覆盖同一本词典时，即使文件保留原 ID 和更新时间，也重新读取工作区、词条详情、设置与来源关系，重置词根组和展开状态。迟到的关系和筛选请求不能覆盖已替换的缓存。清理旧状态时与导入确认使用同一个已去除首尾空白的词典 ID。

### 性能

完整 F2 与两个基线分别用千词词典、无依赖的应用副本和无头 Edge 交替各测 15 轮。单位为毫秒，列出中位数和四分位区间。配对差值按每轮 F2 减基线计算。再次打开沿用服务进程，浏览器上下文独立。

| 对照版本 | 项目 | 基线 | F2 | 配对差值 |
| --- | --- | --- | --- | --- |
| 迁移前 `fb41aa4` | 启动到监听 | 105.0 [102.8, 112.8] | 85.4 [84.3, 90.5] | −19.5 [−22.2, −13.0] |
| 同上 | 首次打开到首卡 | 145.4 [142.6, 150.0] | 177.8 [177.3, 183.5] | +35.1 [+29.7, +39.9] |
| 同上 | 再次打开到首卡 | 137.4 [136.2, 139.4] | 133.1 [131.7, 138.7] | −3.8 [−5.9, +1.7] |
| F1 `b935bf4` | 启动到监听 | 91.0 [89.3, 100.4] | 91.8 [89.5, 95.6] | −1.3 [−3.6, +3.0] |
| 同上 | 首次打开到首卡 | 199.1 [188.3, 231.5] | 203.8 [192.1, 223.4] | +0.8 [−11.1, +5.6] |
| 同上 | 再次打开到首卡 | 144.3 [141.2, 167.7] | 147.8 [140.2, 157.0] | −2.5 [−4.8, +3.5] |

另测 5 轮资源加载，首个阻塞绘制的亚克力脚本从请求到首字节的中位数在迁移前、F1 和 F2 分别为 1.1、21.6 和 20.4 ms，第二次为 1.3、0.9 和 0.7 ms。首次加载的额外等待在 F1 已经存在。

F3 沿用千词词典、独立无依赖副本和无头 Edge，分别交替各 15 轮。单位为毫秒，列出中位数和四分位区间。配对差值按每轮 F3 减基线计算。

| 对照版本 | 项目 | 基线 | F3 | 配对差值 |
| --- | --- | --- | --- | --- |
| 迁移前 `fb41aa4` | 启动到监听 | 216.8 [207.8, 232.4] | 191.1 [180.8, 198.8] | −28.0 [−47.5, −8.8] |
| 同上 | 首次打开到首卡 | 294.1 [284.9, 314.4] | 357.4 [352.6, 370.4] | +57.9 [+41.1, +81.8] |
| 同上 | 再次打开到首卡 | 285.0 [272.8, 298.5] | 272.8 [264.8, 277.1] | −11.6 [−25.5, −3.2] |
| F2 `f5d5e9e` | 启动到监听 | 183.9 [176.1, 191.1] | 181.4 [175.0, 193.7] | −9.1 [−11.4, +5.1] |
| 同上 | 首次打开到首卡 | 382.8 [355.8, 391.7] | 372.2 [358.8, 380.4] | +2.7 [−21.2, +9.1] |
| 同上 | 再次打开到首卡 | 280.6 [262.3, 295.1] | 277.8 [268.8, 294.9] | +3.7 [−4.7, +10.2] |

另在临时副本测 5 轮静态服务的类型剥离时间。迁移前、F2、F3 首次打开分别剥离 5、28、31 个文件，各轮合计时间的中位数分别为 11.8、93.1、87.0 ms。F3 新增的三个模块合计约 3.0 ms。同一进程再次打开均命中缓存。

在临时万词词典上分两轮核对 F3 的创建与更新，各测有无释义、连续两次保存与保存后立即切页。每轮 8 组空闲、8 组搜索期间的操作各写一次，最终新增 8 条。按 Edge 资源计时的请求开始至响应结束计算，16 组搜索与写入实际重叠 335.9–470.1 ms。两轮分别有 6 次和 4 次列表续页返回 `409 query_cursor_stale`，写入均成功，词条与切页结果符合预期。第二轮在搜索与写入重叠后重新按词形查询，列表都只显示对应 ID 的一条结果。

### 文档

- 更正 `d063ce9` 未完整说明的[外壳设计取舍](docs/APP_SHELL_SPEC.md#6-设计取舍)。补回开发者关于列表与筛选归属、不迁移到前端框架、先 ES modules 后 TypeScript 的决定和来源，以及 React 标签页试点的比较数据。拆分入口后，列表和筛选仍由应用外壳统一协调。
- [前端重构计划](docs/FRONTEND_REFACTOR_PLAN.md)及[交接路线图](NEXT_IMPLEMENTATION_HANDOFF.md#6-路线图)将 A59 与回归测试提前到 F0。词条手动保存期间锁定当前表单，快速录入、文档和语料保留持续输入。文档和语料的隐藏补发复用保存队列。F5 拆为五步，[TS 计划](docs/TYPESCRIPT_PLAN.md)的 F7d 按四组验收并补上基线行数。
- [词条增量保存计划](docs/ENTRY_INCREMENTAL_SAVE_PLAN.md)明确 A05 与 F2、F3 的先后，保留已定版本参数和冲突选项，补充时钟同毫秒及回拨时的验收要求。[审计清单](docs/AUDIT_OPEN_ISSUES.md)补充表单锁定、补发顺序、前进后退缓存和在途请求容量的核查结果。以上仅调整文档，尚未改变运行行为或 HTTP 契约。

## 2026-12-16

### 文档

- 新增[前端重构计划](docs/FRONTEND_REFACTOR_PLAN.md)，明确编辑会话、保存与离开、词典写入结果、查询、导航和视图的职责，按用户操作安排实施和时序验收。[TS 迁移计划](docs/TYPESCRIPT_PLAN.md)保留全仓严格类型目标，提前词条接口和编辑流程，其余服务端、页面、入口和工具测试分批收尾。
- [交接文档](NEXT_IMPLEMENTATION_HANDOFF.md)更新下一项工作与本线分工，协作规则明确开发者指定分工时仍要做设计复评和改动复查。同步文档索引，修正应用外壳规范中经典脚本、模块 Worker 与辅助页加载方式的过时说明。[审计清单](docs/AUDIT_OPEN_ISSUES.md)补充 A58–A61、C20 及 A56 的撤销问题。本次只调整文档，相关修复尚未实施。

## 2026-12-13

### 改进

- 标签修改接口（`POST /api/dictionaries/:id/tag-registry/changes`）的请求和响应由前后端共用一份 TypeScript 类型（TypeScript 计划第二次试点），接口的请求、响应、错误码和界面行为不变。新增只含类型的 `lib/api-contract.mts`，标签页和服务端都用 `import type` 引用，浏览器不加载它；标签页删掉自己声明的同名类型。`lib/tag-registry-change.js` 转为 `lib/tag-registry-change.mts`，拆成检查请求体形状的 `parseTagRegistryChange()` 和按类型做业务判断的 `applyTagRegistryChange()`，错误码和先后顺序不变；仓储 `changeTagRegistry()` 中写库前的计算和响应构造移到新增的 `lib/tag-registry-update.mts`，事务、搜索记录改写和查询缓存失效仍在仓储，执行顺序不变。`lib/api-error.js` 的 `apiError()` 去掉 `details` 参数多余的默认值 `undefined`（行为和函数的 `length` 都不变），否则 TypeScript 把它推断为只能传 `undefined`。冷启动和服务端启动耗时不变（与改动前交替各 15 轮，配对差值中位数 −1.7 ms 和 −5.8 ms）。
- `npm run check:types` 加入服务端：新增 `tsconfig.server.json`（`nodenext` 模块解析、Node 的类型、不含 DOM），检查 `server.js`、页面不加载的 `lib/*.js` 和全部 `lib/*.mts`，共享模块在两个环境中各检查一次；新增开发依赖 `@types/node` 22.20.8，固定在 README 要求的最低 Node 主版本；根目录 `tsconfig.json` 同时引用两份配置。新增的规则：`server.js`、`lib/*.js` 和没列为共享的 `lib/*.mts` 算服务端模块，可以导入服务端模块和共享模块，前端和共享模块不能导入它们；只有服务端模块可以导入 `node:` 内置模块。服务端现有的 JavaScript 按名字规则检查，没有报出问题。新增 4 个应报出、1 个不应报出的服务端用例，共 42 个；Node 的声明文件也在各用例间共用语法树，整个检查约 6.7 秒（原来约 5 秒）。在真实文件上做了 8 项临时破坏（标签页添加时漏掉 `partOfSpeech`、响应漏掉 `updatedAt`、响应拼错 `tagRegistry`、标签页读取拼错的响应字段、计数回调换成数字、共用接口模块导入 `node:http`、服务端模块使用 `document`、标签页导入服务端模块），`check:types` 都失败。

- 共享模型改用 TypeScript（TypeScript 计划全面迁移第 1 批），界面、数据和接口契约不变。`lib/` 下 13 个模型由 UMD 的 `.js` 转为严格检查的 `.mts`：`search-normalization-model`、`tag-model`、`orthography-model`、`gloss-model`、`ipa-model`、`entity-id`、`morphology-model`、`entry-search-model`、`entry-query-model`、`dictionary-data-model`、`morphology-draft-model`、`etymology-graph-model`、`exit-autosave`。它们去掉 UMD 包装和 `window.Conlexicon*`，`index.html` 删去对应的 13 个 `<script>`，`app.js`、部件和页面直接导入，服务端和检查脚本写出扩展名 `require()`。新增 `lib/plain-record.mts`（`isPlainRecord()`），规范化函数把设置、请求体和旧数据当作 `unknown`，用它或字面量联合的类型守卫收窄后再读字段；`TagRegistryEntry` 类型从 `lib/tag-registry-change.mts` 移到 `lib/tag-model.mts`；`scripts/browser-globals.d.ts` 只剩 `markdownit`。改变的地方：`etymology-graph-model` 只有服务端使用，转换后归入服务端模块，不再在公开静态文件清单里，浏览器请求它返回 404；词典设置的 `tagListSeparatorStyle` 不是字符串时恢复默认值，原来字符串形式合法的非字符串值（如数组 `["commaSpace"]`）会原样保留；浏览器控制台里读不到 `ConlexiconTags`、`ConlexiconDictionaryData` 等全局对象。`scripts/check-dictionary-data-model.js` 的经典脚本顺序检查换成加载真实模块：把 `globalThis.crypto` 临时换成只有 `getRandomValues()` 的对象，确认词典数据模型和形态草稿生成 ID 不调用 `crypto.randomUUID()`；让 `entity-id` 或形态草稿改用 `randomUUID()` 时它都失败。在真实文件上让标签模型出现类型错误、让 IPA 页导入词源图模块，`check:types` 都失败。冷启动不变（无头 Edge、1000 条词典、与提交 `fb41aa4` 交替各 15 轮，配对差值中位数 −0.7 ms，四分位 −7.8–9.7）；服务端启动到开始监听慢了约 60 ms（基线中位数 212.9 ms，现在 275.3 ms，配对差值中位数 +63.4 ms，四分位 52.3–86.4）：新进程中加载这 13 个模型，`.js` 约 28 ms，`.mts` 约 120 ms。其中约 40 ms 是进程第一次剥离类型时的初始化，基线启动时加载试点的 `.mts` 已经付过；其余是 Node 逐个文件剥离类型、按 ES 模块编译的开销，随文件大小增长。
- 第 1 批审查后的修正：`dictionary-data-model` 的 `normalizeDictionarySettings()`、`normalizeDefinition()`、`normalizeDocs()`、`normalizeCorpus()`、`normalizeCorpusItem()` 和 `ipa-model` 的 `normalizeIpaSettings()` 原来的参数是全可选的接口类型，`Array.isArray()` 又把数组收窄成 `any[]`，元素没经检查就被读取，与规范写的“按 `unknown` 接收”不符；现在都按 `unknown` 接收，数组先当作 `readonly unknown[]`，元素逐个收窄，删去不再使用的 `DictionarySettingsInput`、`DefinitionInput`、`CorpusItemInput` 和 `IpaRuleInput`。改变的地方：格式不对的输入不再抛 `TypeError`，不是对象的设置、文档、语料、语料项、释义、IPA 设置和音节设置按空对象处理，原来多数抛错，数组形式的设置还会把下标并入结果；语料、释义、例句和 IPA 映射列表里不是对象的元素丢弃（语料项原来会抛错，现在不会变成一条空语料）；释义的 `meaning`、`note`，语料项的时间戳和 IPA 音节分隔符不是字符串时转成字符串，原来原样保留。`DictionarySettings.glossStyles`、`EntrySearchSettings.fields` 和 `entrySearchFieldValues()` 的结果改为以 `GlossStyleKey`、`EntrySearchField` 为键，拼错的键在类型检查时报错。`check-dictionary-data-model.js` 的局域网 ID 检查改在子进程里先替换 `crypto` 再加载模块，加载时缓存 `crypto` 再调用 `randomUUID()` 的写法原来测不出，现在会失败；新增格式不对的输入的断言。`check-exit-autosave.js` 开头注释的路径改为 `.mts`。
- 浏览器专用模块、贴图 Worker、首次绘制脚本和三个辅助页改用 TypeScript（TypeScript 计划全面迁移第 2 批），界面和行为不变。`lib/` 的列表导航条、词根组布局、词条工具栏菜单、排序控件、液态玻璃几何和引擎由 UMD 或挂在 `window` 上的 `.js` 转为严格检查的 `.mts`（`list-navigator`、`root-group-layout`、`entry-toolbar-menus`、`entry-sort-control`、`liquid-glass-geometry`、`liquid-glass-engine`），由 `app.js` 直接导入，`index.html` 删去对应的 6 个 `<script>`。贴图 Worker 改为模块 Worker `lib/liquid-glass-map-worker.mts`（`new Worker(url, { type: "module" })`），直接导入几何模块，不再用 `importScripts`。`index.html` 首次绘制前的内联脚本移进 `boot.ts`，`lib/layered-acrylic.js` 改为 `lib/layered-acrylic.ts`，两者仍是按此顺序运行的经典脚本，不导入也不导出；液态玻璃 Lab、控件对照页和亚克力 Lab 的内联脚本移进与页面同名的 `.ts` 模块，两个液态玻璃页面直接导入几何和引擎。新增 `tsconfig.worker.json`（WebWorker 的类型，没有 DOM）。改变的地方：三个辅助页只能经本地服务打开，直接打开文件无法运行，液态玻璃 Lab 删去 `file://` 提示和停用产品外观的分支，控件对照页删去 `file://` 时的报错说明，规则复制失败时的提示不再附带本地服务地址，状态行在非探针模式下固定显示“光学引擎可用”（引擎总能创建）；浏览器控制台里读不到 `ConlexiconListNavigator`、`ConlexiconRootGroupLayout`、`ConlexiconLiquidGlassGeometry`、`ConlexiconLiquidGlassEngine`、`createEntryToolbarMenus`、`createEntrySortControl`，也不再有 `app.js` 写入、从未被读取的 `ConlexiconLiquidGlassRuntime`，`window.Conlexicon*` 只剩 `ConlexiconAcrylic`；Worker 返回的失败消息为空字符串时，原来当作成功结果，现在按失败处理并改用主线程生成；排序控件和工具栏菜单在创建时找不到所需节点就抛错；首次绘制脚本读到存储的 `null` 时不再经过异常分支，结果同样是默认主题和皮肤。在浏览器中核对：存储的浅色加液态玻璃、深色加层叠玻璃在 `app.js` 运行前（`body` 仍带 `app-booting`）已经生效，亚克力滤镜已建好，不可解析的值和 `null` 回到默认；真实贴图请求经模块 Worker 返回 PNG 高光图和位移图，引擎的渲染器保留 Worker，Worker 脚本加载失败时三个同时发出的请求都由主线程生成；控件对照页的全部自检结果、亚克力 Lab 一组操作后的状态与改动前逐项相同。冷启动变慢约 18 ms，只发生在服务启动后第一次打开页面（与 HEAD 交替各 15 轮，配对差值中位数 +18.2 ms，四分位 13.0–21.8）：第一个请求的 `.ts` 文件现在是阻塞解析的 `lib/layered-acrylic.ts`，Node 类型剥离器的初始化落到了首次绘制之前；同一服务第二次打开时两版相同（差值中位数 −1.8 ms）。服务端启动不变（差值中位数 0.0 ms）。
- 第 2 批的检查：`check:types` 增加 Worker 程序，`lib/` 模块的归属由三份配置推出（浏览器和服务端都列出的是共享模型，浏览器和 Worker 都列出的是几何模块，只有浏览器列出的是浏览器专用模块，只有 Worker 列出的是贴图 Worker），经典脚本和辅助页模块从四个页面的 `<script>` 标签读出；新增的失败情况是经典脚本含导入或导出、服务端配置列出几何模块或 Worker，分层规则加上浏览器专用、几何、Worker 和辅助页四层；用例由 42 个增至 57 个，新增共享模型或几何模块导入浏览器专用模块、`app/` 导入 Worker、辅助页导入 `app/` 或服务端模块、经典脚本含导入或导出、Worker 或几何模块使用 `document`、Worker 导入浏览器专用模块或 `app/`、服务端导入浏览器专用模块，以及 Worker 按自己的签名带转移列表调用 `self.postMessage()`。`check-app-modules.js` 按清单核对四个页面脚本的顺序和格式（经典或模块）、页面没有内联脚本、`boot.ts` 在应用外壳的标记之前，加载 `app/` 前运行的 `lib/` 经典脚本先剥离类型。`check-style-contract.js` 的隔离检查改为扫描三个辅助页的页面和模块（亚克力 Lab 原来不在检查之内），另查 `WebSocket`、`EventSource`、`navigator.sendBeacon`、`caches`、`cookieStore` 和 `document.cookie`，并先确认它能发现产品接口请求、读写偏好存储、IndexedDB、XMLHttpRequest 和写 cookie 这 5 个反例；依赖导入的脚本顺序断言和内联脚本的语法检查删去，由 `check-app-modules` 和 `check:types` 接替。`check-http-access.js` 的公开资源扫描认出模块 Worker 和辅助页模块的导入；几何、列表导航条和词根组布局的 Node 检查改为 `require()` `.mts`。

### 修复

- 标签页的保存没返回就离开页面时，响应会重绘已经切换到的页面，清空或还原那里的表单：正在编辑的已有词条被清空并变成新建，再保存就多出一条重复词条，新词条草稿、IPA、其他设置和词典管理的输入也会恢复为已保存的值，都没有提示（审计 A50）。现在标签页的保存（登记表改动和显示选项）依次进行，离开页面时先让焦点所在的输入框失焦，正在输入的显示名或显示上限按失焦规则提交，等全部保存返回后再切换。改变的地方：显示选项的保存原来与登记表改动各自并行，现在排进同一个队列；`Ctrl`/`Cmd` + `K` 在显示名框里按下时，先保存显示名再切到词条页，原来切换后才因失焦保存；保存失败时照常离开。`e2e/tags.spec.js` 新增 4 条：点导航离开、输入中按 `Ctrl` + `K`、显示上限三种情况都等保存返回后才切换且只发一次请求，以及保存失败后仍能离开；前三条在修复前失败。

### 性能

- 服务端启动时开启 Node 的编译缓存（`server.js` 调用 `module.enableCompileCache()`，开始监听后 `flushCompileCache()` 写入一次），缓存放在系统临时文件夹下的 `node-compile-cache`，之后的启动不再为 `.mts` 剥离类型和编译。缓存不可用时打印一行警告照常启动，`NODE_DISABLE_COMPILE_CACHE=1` 关闭它。与同一份代码（含全面迁移第 1 批的共享模型）不开缓存交替各 15 轮：服务端启动到开始监听中位数 257.2 ms → 175.5 ms，配对差值中位数 −94.8 ms（四分位 −105.1–−74.7）；启动后第一次打开页面的冷启动配对差值中位数 +25.1 ms（四分位 13.9–42.0）。后者是 Node 的类型剥离器（首次调用约 18 ms）不再在启动时初始化，改由浏览器第一次请求 `.ts`／`.mts` 时付出；之后打开页面不受影响。合计启动加首次打开约快 70 ms。

### 文档

- 新增[搜索优化计划](docs/SEARCH_OPTIMIZATION_PLAN.md)：交接文档“搜索优化”一条的内容（命中显示问题、模糊搜索现状、性能基准、已定案的匹配程度优先和模糊语义提案）连同 11 月 20 日模糊算法原型的对比表移入计划，交接文档只留一句指向；审计 A28 和文档索引改为指向计划。
- [TypeScript 计划](docs/TYPESCRIPT_PLAN.md)记下开发者验收第一次试点；交接文档同步。[标签管理规范](docs/TAG_MANAGER_SPEC.md)第 1 节和[应用外壳规范](docs/APP_SHELL_SPEC.md)的未保存检查写明离开标签页时等保存返回；审计清单删除 A50。
- [TypeScript 计划](docs/TYPESCRIPT_PLAN.md)写上第二次试点的结果。[后端规范](docs/SQLITE_BACKEND_SPEC.md)第 4 节新增服务端模块格式、接口类型模块和标签修改的调用链，[接口契约](docs/API_CONTRACT.md)写明接口类型的位置和同步改动的要求，[应用外壳规范](docs/APP_SHELL_SPEC.md) 5.7、5.8 写上服务端检查程序、分层和共用的请求与响应类型；README 的检查说明和交接文档同步。
- [TypeScript 计划](docs/TYPESCRIPT_PLAN.md)新增 2.10 全面迁移（开发者决定全部迁移、不长期共存）：终点（仓库自有的 JavaScript 只剩一行的 `server.js`，首次绘制前的两个经典脚本也写成 TypeScript，页面内联脚本移进文件）、`lib/` 模块按两份配置分为共享、浏览器专用和服务端专用三类、按方法和路径定义的接口表与带类型的 `request()` 客户端、13 个批次和每批的规则；2.1 加上“不长期共存”，2.4 删去原来留作经典脚本的例外，设计取舍和验收同步。交接文档同步。
- 共享模型转为 `.mts` 后同步各文档：[应用外壳规范](docs/APP_SHELL_SPEC.md) 5.1、5.7、5.8 和设计取舍（加载方式、`check-dictionary-data-model.js` 的做法、已转换的文件、规范化函数收窄 `unknown` 输入的写法），[后端规范](docs/SQLITE_BACKEND_SPEC.md)第 4 节的共享数据模型和实体 ID，[接口契约](docs/API_CONTRACT.md)写明词源图模块只在服务端；各文档和审计清单中这些模型的路径改为 `.mts`。[TypeScript 计划](docs/TYPESCRIPT_PLAN.md)更新状态、2.4 的 CommonJS 导入示例和第 1 批的分组说明，交接文档同步。
- [TypeScript 计划](docs/TYPESCRIPT_PLAN.md)明确共享模型的转换分组、五种检查环境和源码覆盖检查。第 6 批分客户端和服务端两步，默认保留现有路由。调用点随各文件转成 TS 时迁移。补充下载、退出保存、页面命令、贴图 Worker 和测试迁移的验收条件。索引和交接路线图同步。
- 第 2 批完成后同步各文档：[应用外壳规范](docs/APP_SHELL_SPEC.md) 5.1、5.7、5.8 改写加载顺序、首次绘制脚本、模块分层和三个程序的检查；README 写明三个辅助页只经本地服务打开并更新 `check:types` 的说明；[液态玻璃规范](docs/LIQUID_GLASS_SKIN_SPEC.md) 8.3 和 8.13、[层叠玻璃规范](docs/LAYERED_GLASS_SKIN_SPEC.md)、[样式皮肤计划](docs/STYLE_SKIN_PLAN.md) 4.1、[列表导航条规范](docs/LIST_NAVIGATOR_SPEC.md)和 [API 契约](docs/API_CONTRACT.md)的公开清单说明换成新的文件名和加载方式；[TypeScript 计划](docs/TYPESCRIPT_PLAN.md)的状态和交接文档的路线图更新。

## 2026-12-12

### 新增

- 浏览器检查 `e2e/saves.spec.js`（12 条）接手 `scripts/check-editor-saves.js` 在 VM 中运行的文档与语料保存队列、退出补发和退出提示，界面和行为不变；该脚本删除（ES modules 计划第 1 批）。保存停住或失败用 `page.route()` 挂起或改写请求，退出时在页面里派发 `pagehide`、`visibilitychange` 和可取消的 `beforeunload`，`sendBeacon` 和 `fetch` 由初始化脚本记录后照常发出。覆盖：文档保存中继续输入或改回已保存的内容都会在之后补发，切换词典后旧词典的保存响应不动新词典的草稿，保存失败保留草稿再重试；新建语料跟在当前语料后、沿用分组，放弃新建后仍沿用，新建再放弃不写入，首次保存失败后重试仍是 `POST`，没有选中语料时不带位置；开着语料自动保存时，首次创建期间的退出事件和定时保存共用一个带 `keepalive` 的 `POST`，期间的新输入使退出提示出现、创建返回后用 `PUT` 保存且输入框不换，分组改名进行中定时保存和退出都不发出这条语料，已有语料随退出的 `/autosave` 发出，首次保存超过 64 KiB 时不带 `keepalive` 并提示；文档草稿随退出的 beacon 发出，beacon 被拒时改用带 `keepalive` 的 `fetch`；关闭自动保存时退出不发草稿，未保存的文档、形态表格和快速录入草稿提示，提示前先读入还没同步的语料输入。退出请求体的合并和 beacon 回退移到 `lib/exit-autosave.js`，由新增的 `scripts/check-exit-autosave.js` 在 Node 中检查：文档草稿和已保存语料在界面上不会同时未保存，浏览器里构造不出合并的情况。每组都用临时破坏应用代码确认对应测试会失败。

### 改进

- 前端 `app/` 和 `app.js` 改为浏览器原生 ES modules（ES modules 计划第 2 批），界面和行为不变。`index.html` 的 `app/` 脚本和 `app.js` 换成一行 `<script type="module" src="app.js">`，`lib/` 仍是排在它之前的经典脚本。core 导出自己的接口，部件导出命名空间，页面把原来的 `appPages.register({ … })` 改为默认导出描述对象，由 `app.js` 开头的 `PAGES` 数组按原来的加载顺序登记，页面循环的顺序不变；`app.js` 去掉包裹全文的 IIFE；导入语句按各文件实际用到的名字生成。改变的地方：`currentLanguage` 改由 `setCurrentLanguage()` 设置（导入的绑定是只读的）；模块总是严格模式；任何一个模块加载失败整个应用都不启动；core 的名字不再是全局的，浏览器控制台里读不到 `t`、`appPages` 等。新增 `app/package.json`（只写 `"type": "module"`），让 Node 把 `app/` 当作模块加载、不打印 `MODULE_TYPELESS_PACKAGE_JSON` 警告。冷启动不变慢：新增 `scripts/benchmark-cold-start.js`，无头 Edge、1280×800、1000 条生成词典、两版交替各 15 轮，改动前中位数 158.4 ms（四分位 155.8–161.7），改动后 155.7 ms（154.0–158.2），配对差值中位数 −3.9 ms（−6.6–0.7）。
- 新增 `npm run check:names`（`scripts/check-names.mjs`，开发依赖 TypeScript 6.0.3，固定在仍提供 JavaScript 编译器 API 的版本），`npm run check:e2e` 先运行它：把 `app.js` 和 `app/` 当作模块检查，找不到名字、导入的模块或名字不存在、导入未使用、语法和编译选项错误、文件读不进来、违反分层的导入（含多行导入和重新导出）以及任何循环依赖都失败，其余类型错误不报；`lib/` 留下的全局名 `markdownit` 声明在 `scripts/check-names-globals.d.ts`。脚本先对自带的 16 个反例和 1 个只有类型错误的反例自检。
- `scripts/check-app-modules.js` 改为检查模块：`index.html` 只有 `app.js` 一个模块脚本，`lib/` 是经典脚本；在没有 DOM 的 Node 中 `import()` 全部 `app/` 模块，确认加载不访问 DOM、不新增全局属性，部件只导出以文件名命名的命名空间，页面只默认导出带 `id` 和 `render` 的描述对象、`id` 不重复；`app.js` 的 `PAGES` 数组正好是 `app/pages/` 下的全部文件。原来对 IIFE 首尾行、页面登记次数和重复声明的检查随之删除。`check-overlay-stack.js` 和 `check-style-contract.js` 的对话框部分改为 `require()` 真实的 core 模块（对话框用真实的浮层栈和文案，原来是桩），只给 `document` 放桩；`check-dictionary-data-model.js` 读取带属性的 `<script>` 标签；`check-http-access.js` 的公开资源扫描把模块的导入路径按模块所在目录解析，并认出 `../` 开头的路径。以上改动分别用删掉导入、加未使用的导入、违反分层的导入、加循环依赖、页面加载时访问 `document`、从 `PAGES` 删掉页面这些临时破坏确认会失败。

- 前端五个文件改用 TypeScript（TypeScript 计划第一次试点），界面和行为不变：`app/core/page-registry.ts`、`app/core/overlays.ts`、`app/pages/tags-page.ts` 和共享模型 `lib/source-reference-model.mts`、`lib/query-page-cache.mts`。运行仍不需要构建和 `npm install`：浏览器请求 `.ts`／`.mts` 时，`lib/static-server.js` 用 Node 自带的 `stripTypeScriptTypes`（`strip` 模式，行列号不变）去掉类型，以 `text/javascript` 返回；结果缓存到文件的修改时间或大小改变，不支持的语法返回 500，改好后不重启即恢复；每个服务进程第一次剥离时控制台打印一行 `ExperimentalWarning`。两个共享模型去掉 UMD 包装和 `window.ConlexiconSourceReferences`、`window.ConlexiconQueryPageCache`，`index.html` 不再加载它们，`app.js` 和编辑页直接导入；服务端的 `lib/dictionary-model.js` 和对应的 Node 检查改为写出扩展名 `require()` `.mts`。运行要求随之变为不加参数就能运行 TypeScript 的 Node（README 写明）。改变的地方：标签页在 `init()` 时找不到所需节点就抛错，原来要到第一次使用才出错；`app.js` 里从未使用的 `sourceReferenceModel` 删除。冷启动不变慢（无头 Edge、1000 条词典、与改动前交替各 15 轮，配对差值中位数 +6.6 ms，四分位 −16.5–29.1）；服务端启动到开始监听多约 20 ms（配对差值中位数 +22.7 ms），是进程第一次加载 `.mts` 时初始化 Node 类型剥离的一次性开销。
- `npm run check:names` 改为 `npm run check:types`（`scripts/check-types.mjs`），`check:e2e` 先运行它。它读新增的 `tsconfig.browser.json`（继承 `tsconfig.base.json`，根目录的 `tsconfig.json` 只引用它，供编辑器发现）并打开 `checkJs`：TypeScript 文件报全部严格诊断，JavaScript 文件沿用原来的名字和导入规则；新增导入路径必须与磁盘上的文件名完全一致（扩展名和大小写都算），共享模型由配置的 `files` 逐一列出，各层可以导入它们、它们只导入彼此，没列出的 `lib/*.mts` 算服务端模块，分层对 `import type` 也适用，环只看运行时的导入。全局声明改名为 `scripts/browser-globals.d.ts`，加上 `window.ConlexiconTags` 的类型。反例增加到 27 个应报出、2 个不应报出（JavaScript 里的类型错误、只经 `import type` 成环）；各反例共用编译器声明文件的语法树，整个检查约 4.6 秒。
- `check-http-access.js` 对 `.ts`／`.mts` 比较剥离后的内容并确认行数不变，新增修改文件后重新剥离、不支持的语法返回 500、改好后恢复的检查，公开资源扫描认出 `.mts` 的导入（按模块所在目录解析）并跳过 `import type`；`check-app-modules.js` 认 `app/` 下的 `.ts` 文件；`scripts/benchmark-cold-start.js` 另报服务端从启动到开始监听的耗时，页面抛出未捕获的错误时该次测量失败。在真实文件上做了 12 项临时破坏（类型错误、`enum`、漏写 `import type`、共享模型导入 `app/`、`.ts` 写成 `.js`、省略扩展名、大小写不符、响应字段拼错、钩子名拼错、钩子参数类型不符、不存在的快捷键规则、往缓存写入错误类型的值），`check:types` 都失败。

### 修复

- `QueryPageCache.load()` 的类型检查现在也会拒绝通过变量传入、转换结果与缓存值类型不符的 `transform`。标签修改请求的 `update` 操作在编译时要求提供显示名、颜色或两者，和服务端校验一致。
- 页面描述对象的 `confirmLeave` 接受同步布尔值和 `Promise<boolean>`。词条编辑页的保存快捷键钩子拦下按键并提交表单时返回 `true`，没有打开表单时返回 `false`，局部编辑仍优先于完整编辑。
- `check:types` 对动态导入和类型表达式中的 `import()` 检查路径与分层，拒绝运行时拼接的路径。初始化环只检查静态运行时依赖。公开资源检查扫描剥离类型后的代码，避免把纯类型引用当成浏览器请求。新增缓存和导入检查用例，37 个类型检查用例、完整 Node 检查和 137 项 Edge 测试通过。

### 文档

- [应用外壳规范](docs/APP_SHELL_SPEC.md)第 5、6 节按 ES modules 改写：加载方式与导入方向、各层的导出形态、`setCurrentLanguage`、页面登记、检查的职责，以及 `lib/` 仍为经典脚本、保留 IIFE、数组登记和用 TypeScript 编译器做名字检查的取舍；删去“不改用 ES modules”。ES modules 计划完成后删除；README 的检查说明加上 `npm run check:names`；交接文档的前端概述和路线图同步。
- ES modules 计划按复评修订：第 1 批以现有断言为清单、写明“只发一次”指哪两种情况和退出事件的测试做法；第 2 批的依赖方向与循环依赖改由 TypeScript 编译器的语法树检查，测试桩只替换浏览器环境，页面由 `app.js` 的页面数组登记并对照目录检查，冷启动报告中位数、四分位区间和配对差值。
- [TypeScript 计划](docs/TYPESCRIPT_PLAN.md)覆盖前端、共享模型和服务端。明确无构建运行、两套类型检查配置和共享模块清单，先试点五个文件，再用标签修改接口验证前后端共用的请求与响应类型，保留现有路由和仓储事务边界。
- [应用外壳规范](docs/APP_SHELL_SPEC.md)新增 5.8 TypeScript：运行方式、语法限制、扩展名、配置，以及第一次试点定下的写法（DOM 引用、事件目标、`init(shell)` 的形状、钩子写成函数类型的属性、API 响应标注在变量上、允许 `as` 和 `!` 的地方）；5.1、5.2、5.4、5.5、5.7 和设计取舍同步。[接口契约](docs/API_CONTRACT.md)写明 TypeScript 静态文件返回剥离后的内容；README 写上运行要求和 `check:types`；`AGENTS.md` 写明 `.ts`／`.mts` 的语法由 `check:types` 检查；后端规范的文件名和交接文档同步。TypeScript 计划写上第一次试点的结果，补上类型剥离 API 变化时的后备做法，并写明试点里给 API 响应标注变量类型只是第一步，全面引入时重新评估带类型参数的 API 客户端。

## 2026-12-11

### 新增

- `scripts/check-editor-saves.js` 中按函数名切出代码在 VM 里运行的 7 组场景改由浏览器检查覆盖，界面和行为不变（`e2e/unsaved-changes.spec.js` 8 条、`e2e/filter-response.spec.js` 3 条、`e2e/editor.spec.js` 2 条）：Esc 取消完整编辑时，没改动直接关闭并把焦点还给“编辑词条”，有改动时提示，取消保留编辑和焦点，放弃或保存后关闭；保存被服务端拒绝时，从取消提示或切页提示保存都留在编辑里；词条卡片菜单的“编辑词条”在切换被取消时保留当前编辑（对正在编辑的词条也只问一次），允许切换时打开另一词条编辑；空词典里新建后放弃，详情保持空白；从别处打开筛选且没有编辑时选中第一条结果；循环、清除筛选和查询失败后重试都保留打开的编辑；详情加载失败时只对仍选中的词条显示错误，已切走的词条的失败不报错。VM 检查只保留文档和语料的保存队列与退出处理，退出代码的两段切片找不到边界时直接失败。原先断言“判断有无改动时抛出意外错误会记录并阻止切页”的一项没有迁移：这条路径只接住程序错误，正常使用碰不到，浏览器检查里任何未捕获错误都会让测试失败；用户能碰到的保存失败由上面的拒绝保存测试覆盖。“筛选第一页为空时等到后面的页再选中”同样碰不到，也没有迁移。浏览器检查的夹具新增 `allowedPageErrors` 选项，只用于放行已记入审计清单的应用错误。
- 浏览器检查补上语言文档的布局与滚动（`e2e/docs-scroll.spec.js`，6 条）：1280×800、1280×610、768×1024 和 320×640 下页面和工作区不滚动、页头在视口内且不横向溢出，窄屏的“编辑”“查看”“保存文档”可点；宽屏选分栏后缩到 980px 只显示编辑区、“编辑”选中并获得焦点，变宽恢复分栏，窄屏选“查看”后变宽保持查看；分栏时从编辑区和从预览分别滚到中段的标题、列表子项和表格正文行，另一栏对应位置距顶端不超过 4px，到顶和到底时另一栏到同一端；输入跟随；分栏、查看、编辑之间切换停在同一节；离开再返回恢复两栏位置。`e2e/autosave.spec.js` 的文档自动保存一条改为同时核对预览的滚动位置不变，光标改放在可见区中部（光标停在被裁掉一半的首行时，浏览器会为显示光标滚动编辑区）。`scripts/check-editor-saves.js` 的文档页替身补上 `matchMedia`、`ResizeObserver`、`requestAnimationFrame` 和行镜像节点，面板设为编辑模式，保存队列的断言不变。
- 浏览器检查 `e2e/tags.spec.js` 补上 1 条：窄屏在“显示选项”抽屉里把标签显示上限改成新值、不按 `Enter` 直接拉宽窗口，新值保存且只写入一次，停靠后的同一输入框保留焦点和新值。原有的拉宽用例只检查焦点。
- 浏览器检查 `e2e/tags.spec.js` 补上 1 条：在一部词典里改了标签分隔符和“点击标签时筛选”，切到另一部词典后，显示选项显示的是这部词典自己保存的值。

### 改进

- 语言文档的预览改用随项目附带的 markdown-it（CommonMark，另开表格和删除线），取代原先的逐行正则渲染。新支持的写法：表格、有序列表、嵌套列表、五级和六级标题、分隔线、`~~删除线~~`、`\*` 之类的反斜杠转义、行尾两个空格换行，以及 http／https 地址的图片。已有文档的显示随之变化：文字下一行写 `---` 或 `===` 时，这一行文字变成标题；空行后缩进四个空格的行显示为代码块；连续的 `>` 行合成一个引用块；`&amp;` 这类 HTML 实体显示为对应字符。不变的部分：原始 HTML 显示为文字，链接只接受 http 和 https 地址并在新窗口打开，段内单个换行仍并入同一段。浏览器检查 `e2e/forms.spec.js` 补上 2 条：构拟形式、行内代码、带括号的链接地址和原始 HTML，以及表格和有序列表。
- 语言文档页占满工作区在视口内的高度（桌面为窗口，窄屏为应用顶栏下的工作区）：页面本身不再滚动，可见的编辑区和预览各自滚动。原先预览按内容长高、编辑区被拉到同样高度，滚动的是整个页面，两栏同一节的位置随表格和标题越偏越远。现在分栏时两栏按源码行对齐：滚动任一栏，另一栏把同一源码行滚到顶端，任一栏到顶或到底时另一栏到同一端；输入时，正在编辑的块（段落、列表项、表格行等）已在预览中可见就不动，否则预览滚到刚好露出它；分栏、编辑、查看之间切换，以及跨断点或改变窗口宽度后，都停在同一节；离开再回来时布局不变就回到原像素位置，否则按源码行定位。随之改变的行为：编辑区不能再拖动右下角改高度；两栏最小高度从 560px 降到 `9rem`，宽而矮的窗口（如 1280×610）也不出现页面滚动；视图不再预留滚动条宽度；没有词典时页头不再显示模式切换；切换到另一部词典时两栏回到顶部（原先沿用上一部词典的像素位置）；编辑模式下输入不再渲染隐藏的预览，切到分栏或查看时再渲染。
- 标签页页头的搜索框、视图切换、“显示选项”和“添加标签”在没有词典时的禁用，从 `app.js` 的 `renderAvailability()` 移到标签页自己的渲染里，壳层不再引用标签页的内部节点；界面和行为不变。浏览器检查 `e2e/tags.spec.js` 补上 1 条：删除唯一的词典后打开标签页，显示“还没有词典”、登记表隐藏、上述控件全部禁用，提示里的按钮打开词典管理。

### 修复

- 语言文档预览不再吞掉构拟形式的星号（`*kʷe 与 *dʰeh₁` 原先变成一段斜体），行内代码里的 `*` 不再变成斜体，链接地址含括号时不再被截断（审计项 A40，随这次修复关闭并删除）。
- 窄屏（`< 800px`）的语言文档页恢复模式切换和关闭自动保存时的“保存文档”：两者移进 `.view-header-tools`，放不下时换到标题下方（审计 A30 的语言文档一项，随之删除；词典管理和 IPA 两项仍在）。980px 及以下不再提供分栏（开发者 2026-12-11 定）：分栏按钮隐藏、禁用并移出 Tab 顺序，方向键只在“编辑”“查看”之间移动；选了分栏时显示并选中“编辑”，变宽后恢复分栏；窄屏主动选的模式变宽后保留；跨断点使选中项变化时，原在模式组内的焦点跟随选中项。
- 标签页改显示名时按 `Enter` 保存、请求返回前继续输入，返回后的整块重绘不再把未完成的输入再存一次，之后按 `Esc` 回到已保存的值（审计项 A36，随这次修复关闭并删除）。真正离开输入框时仍照常保存。`e2e/tags.spec.js` 中显示名重绘的用例改为同时断言只发出一次保存和 `Esc` 的还原。
- `e2e/tags.spec.js` 中“没有词典”的用例偶尔失败：页面打开后请求选中词条的关系，用例在请求返回前就删掉了词典，请求得到 404，页面记下的错误使夹具判失败。现在删除前先等页面网络空闲。

### 性能

- 语言文档预览输入时只替换内容有变化的顶层块（标题、段落、列表、表格、代码块等），不再整页重建：块里的源码行位置记为相对块首行的偏移，插入或删除行不会改动其他块。3060 行的样本（90 节，每节标题、四句长段落、嵌套列表、12 行表格、代码块、引用和会软换行的长行），无头 Edge、1280×800、关闭自动保存，在表格中部连续输入 30 个字符：输入事件处理中位数 121ms → 19ms（最大 145ms → 26ms），按键到下一帧中位数 297ms → 59ms（最大 480ms → 74ms）。原先的耗时主要是整份预览重新排版（约 69ms）和替换 HTML（约 15ms），解析约 18ms 不变；新增的两栏坐标测量每帧约 9ms，合并到输入后的下一帧。滚轮连续滚动编辑区或预览时，每帧脚本时间实装前后都约 0.03ms，同步只查缓存的坐标表。

### 安全与兼容性

- 首次引入第三方前端库：`lib/vendor/markdown-it.min.js`（markdown-it 15.0.3 的浏览器 UMD 单文件，MIT 许可，许可证见 `lib/vendor/markdown-it.LICENSE`），只删掉了末尾的 source map 注释。运行仍然不需要 `npm install`。渲染器关闭原始 HTML，链接和图片地址只放行 http 和 https。

### 文档

- 审计清单新增迁移编辑检查时发现的 A42（详情加载失败时出现未处理的 Promise 拒绝）。
- 语言文档分栏滚动计划实施完毕后删除，现行设计迁入[应用外壳规范](docs/APP_SHELL_SPEC.md)的“语言文档页”一节，计划的设计取舍并入第 6 节；页面表中 `docs-page.js` 不再有留在壳层的部分，`data-steady-scrollbar` 的视图清单去掉语言文档；README 补充语言文档的布局与同步滚动。
- 标签页前端框架试点结束，结论是不迁移到前端框架（开发者 2026-12-11 定）：原因写进外壳规范第 6 节的设计取舍，试点计划删除，试点分支不合并。交接文档的路线图改为另行评估类型检查（JSDoc 加 `checkJs`，或 ES modules 加原生 TypeScript）。

## 2026-12-10

### 新增

- 浏览器检查 `e2e/`（`npm run check:e2e`），界面和行为不变。仓库新增 `package.json`，唯一的开发依赖是 Playwright（`@playwright/test` 1.65.2）；运行应用和 `node scripts/check-all.js` 仍然不需要 npm install。测试驱动本机已安装的 Microsoft Edge，不下载浏览器，没有 Edge 时直接失败。每个测试启动自己的服务，用系统分配的端口和临时数据目录里的生成词典（`scripts/generate-stress-dictionary.js`），结束后关闭服务并删除目录；页面出现未捕获错误、`console.error` 或 4xx/5xx 请求即判失败。首批 21 条：三种皮肤（含深色、英文）下打开全部 11 个页面；局部编辑切页时弹窗的取消、`Esc`、放弃、保存和 `Ctrl`/`Cmd` + `S`，以及设置为直接保存、直接放弃时不弹窗；完整编辑切换词条前的提示；放弃新建后回到原词条；配置表单离开前的提示；文档和语料自动保存后光标、滚动、模式和选中项不变；编辑或新建期间到达的筛选结果不清掉表单；确认框叠在快速录入上、词汇网络和快捷键一览打开时的按键；3000 条词条时词条和语料列表渲染的行数有上限。AGENTS.md 的“检查”和[应用外壳规范](docs/APP_SHELL_SPEC.md) 5.7 写明何时运行和测试约定，README 补充运行方式。
- 浏览器检查补上标签页（`e2e/tags.spec.js`，16 条），界面和行为不变：摘要与词条数，词条数为 0 时按钮禁用；搜索按标签名和显示名过滤、无结果提示、搜索时拖动把手不可用；显示名失焦保存、`Esc` 恢复，保存引起的重绘不丢焦点和已输入的内容；红色开关；行菜单（`⋯` 和右键）的移到顶部、底部、设为词性、移出词性，在用的标签不能删除，未用的确认后删除；区内方向键、`Home`、`End` 和 `Alt` + 方向键；添加标签的分隔符报错、已有标签定位到该行、新增后输入框保持聚焦；压缩视图的磁贴、方向键和菜单里的“查看词条”；显示面板的保存和非法上限提示，窄屏抽屉的 `Esc` 和变宽收起；从分析页跳来的高亮在离开后消失；标签用量加载失败时的重试；区内、跨区和放到空区的拖动。顺序和保存的值经 API 核对。
- 浏览器检查补上词条详情与编辑（`e2e/editor.spec.js`，11 条），界面和行为不变：完整编辑保存各字段后显示保存结果；`Ctrl`/`Cmd` + `E` 打开、`Ctrl`/`Cmd` + `Enter` 保存、没有改动时 `Esc` 直接关闭；词形为空时提示且不发请求；添加和删除释义；自动 IPA；局部编辑只保存所在区段，`Ctrl`/`Cmd` + `Enter` 保存，`Esc` 和“取消”不保存；新建衍生条目时来源已链接；从来源候选里选中的词条存为链接；删除词条先确认，删除当前词条后显示相邻词条，从菜单删除别的词条时当前词条不变。保存的值经 API 核对。
- 浏览器检查补上语料库（`e2e/corpus.spec.js`，9 条），界面和行为不变：新建语料首次保存前只是草稿，保存后进入列表并选中；“在此之后新建”排在该条之后；`Alt` + `↑`／`↓` 在组内移动；分组改成新名称、并入已有分组和移到未分组；删除没有连接的语料先确认；有连接的语料列出连接的释义、可打开词条，删除时一并解除连接；搜索；手动保存时切换语料先提示，取消保留草稿、放弃恢复原文；`Ctrl`/`Cmd` + `S` 保存。顺序、分组和连接经 API 核对。
- 浏览器检查补上配置表单（`e2e/forms.spec.js`，16 条），界面和行为不变：其他设置保存开关和下拉项，没有改动时提示，保存后编辑器按新设置校验（不允许发音留空），全部搜索字段关闭时拒绝保存，`Alt` + 方向键调整栏目和工具顺序并保存，侧栏随之重排，恢复默认顺序；IPA 添加映射后保存并用于沙盒，删除和移动规则后保存，非整数的默认重音被拒绝，补全空发音先确认再生成，设置未保存时批量生成先提示“保存并生成”；形态函数保存识别对象；语言文档的预览跟随输入、三种模式的显示、按钮和 `Ctrl`/`Cmd` + `S` 保存；四个表单有未保存改动时离开先提示，取消保留输入、放弃后离开。保存的值经 API 核对。
- 浏览器检查补上词典管理（`e2e/manager.spec.js`，5 条），界面和行为不变：新建词典后成为当前词典，再把原词典设为当前；配置保存名称，名称为空时由浏览器校验拦下、不发请求；删除词典先确认；导出的 JSON 按原 ID 导入时先确认覆盖，去掉 ID 后导入为新词典；配置有未保存改动时切换当前词典先提示。词典列表经 `/api/state` 核对。
- 浏览器检查补上分析页和质量检查页的跳转（`e2e/reports.spec.js`，5 条），界面和行为不变：分析页的构成数字和词性分布的条目在词条列表打开对应的筛选，数量与报告一致，清除筛选后恢复；分析页的分页切换；质量检查页点问题里的词条在编辑页打开该词条；分类列出的问题与“在词条列表查看”打开的筛选是同一批词条。
- 浏览器检查补上快速录入和词汇网络（`e2e/quick-entry.spec.js`，5 条），界面和行为不变：快速录入用 `Enter` 逐项前进、`Tab` 填入自动 IPA 和沿用上一条的标签，`Ctrl+Enter` 创建词条后清空并回到词形；缺词形时提示且不发请求；“完整编辑”把草稿交给完整编辑器；从“最近创建”打开刚建的词条，空草稿直接关闭不提示；词汇网络里用 `Enter` 换到衍生词，关闭后编辑页显示该词条。创建的词条经 API 核对。
- 浏览器检查补上搜索、筛选、排序和词根模式（`e2e/search.spec.js`，5 条），界面和行为不变：`Ctrl+K` 聚焦搜索，搜索缩小列表并标出命中，清空后恢复；搜索设置里取消某个字段后它不再命中，恢复词典默认值后重新命中；词性筛选取消不生效、应用后数量与接口一致，“无词性”和重置；排序按词形正反两个方向；词根模式下衍生词收在词根下，展开和收起，搜索命中衍生词时直接显示在词根下，点它在编辑页打开。
- 浏览器检查补上形态表格（`e2e/morphology.spec.js`，6 条），界面和行为不变：分配试算按输入的标签标出生效的表（含排除标签）；改格后词形试算即时更新，保存后经 API 核对；删除行后可撤销，“放弃更改”丢弃草稿；新建表格占一个新槽位并聚焦标题，保存后带上标题；表卡片的词条数在词条列表打开对应的筛选；有未保存的草稿时离开先提示，取消保留输入、放弃后恢复已保存的内容。
- 浏览器检查补上从其他页面打开筛选的离开流程（`e2e/morphology.spec.js`、`e2e/reports.spec.js` 各 1 条）：形态表格有未保存草稿时点表卡片的词条数先提示，取消留在原页并保留草稿，放弃后打开筛选；分析页打开筛选后再回来，滚动位置不变。

### 改进

- 从其他页面打开词条筛选（分析页、质量检查页的数字和问题，形态表格的词条数）与导航切页走同一条离开流程（`leaveActiveView()`）：先记住当前页的滚动位置，再做该页自己的未保存检查和词条编辑检查。形态表格页原先自己补做未保存检查，现在删掉这段补偿，提示和结果不变。筛选打开时也像切页一样通知其他页面（`onOtherPageShown`），所以标签页从分析页带来的高亮在打开任何筛选后清除，在词条页内打开筛选也一样；以前只有导航切页才清除。
- 删除 `app.js` 中只有定义、没有调用的 18 个转调函数（`normalizeTagListSeparatorStyle`、`textMatches`、`cleanIpaText`、`normalizeIpaCompare`、`hasStressOutput` 和 13 个 IPA 包装）以及两个没用到的元素引用（`entryFilterControl`、`entrySearchControl`），共享模块中同名的方法不变。
- 前端模块化第 8 步，词条区拆分第四块的后半（4b），界面和行为不变：词条详情、局部编辑和完整编辑从 `app.js` 移入页面 `app/pages/editor-page.js`，由页面自己登记 `editor`（原先在 `app.js` 开头原地登记）。编辑模式、草稿、待建来源上下文和局部编辑的区段与宿主成为页面的私有变量；壳层经页面命令刷新详情、处理离开检查、开始新建或编辑、删除词条，并判断 `Ctrl`/`Cmd` + `Enter` 所在的表单和 `Esc`；`Ctrl`/`Cmd` + `S` 经页面的 `handleSaveShortcut`。壳层原先十余处直接改编辑模式和草稿的地方改为调用页面的 `closeEditor()`，它同时释放局部表单（这些地方都在局部表单关闭之后执行）；`ensureValidAppState()` 不再检查编辑模式的取值，它只由页面赋值。只有页面用的 35 个 DOM 引用从 `elements` 删除。`scripts/check-editor-saves.js` 的离开检查和取消完整编辑测试改从页面文件切出函数。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 8 步，词条区拆分第四块的前半（4a），界面和行为不变：完整编辑和局部编辑的释义表单从 `app.js` 移入部件 `app/components/definition-form.js`（`DefinitionForm`）。两种编辑原先各有一份的列表渲染和删除按钮显隐合成一份，按列表是否标 `data-partial-definitions` 决定删除按钮的动作；例句的写新、搜索、连接、解除、打开语料、排序和空搜索框 `Tab` 填词形随部件移入，仍在 `document` 上委托，接线位置不变。文本框自动增高移入 `app/core/dom.js`：`initAutoHeightTextareas()` 在启动时创建共用的尺寸观察器并委托输入，释义表单和语料页直接调用 core 的 `observeAutoHeightTextareas()`，语料页 `shell` 去掉这一项。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 8 步，词条区拆分第三块，界面和行为不变：来源卡片与来源补全从 `app.js` 移入部件 `app/components/source-editor.js`（`SourceEditor`）；卡片的删除、拖动和键盘排序、候选查询与列表操作成为部件的私有代码，每个输入框的来源与补全状态成为部件的私有变量。完整编辑、局部编辑词源和详情的来源链接改经 `SourceEditor` 的 `setReferences`、`collectReferences`、`bind`、`resetCompletion`、`stopCompletion`、`homographDetail` 调用，词条关系加载完成后经 `SourceEditor.relationLoaded()` 补上来源摘要；形态表格页的试算选词直接调用 `SourceEditor.bind()`，页面 `shell` 去掉 `bindSourceAutocompleteInput`。从详情的待建来源新建词条仍在壳层。候选框不再放在 `elements`。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 8 步，词条区拆分第二块，界面和行为不变：词汇网络从 `app.js` 移入部件 `app/components/lexical-network.js`（`LexicalNetwork`）；打开与关闭、在相邻词条间移动、SVG 场景的构建、布局与过渡动画成为部件的私有代码，当前词条、浮层的层和场景成为部件的私有变量，浮层的事件改在部件的 `init(shell)` 中绑定。编辑页渲染、切换词条和窗口尺寸变化改经 `LexicalNetwork.render()`、`LexicalNetwork.scheduleLayout()` 驱动，词条关系加载完成后经 `LexicalNetwork.relationLoaded()` 重绘；词条关系缓存和词条悬停卡片留在壳层，由壳层传入。浮层的 12 个节点不再放在 `elements`。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 8 步，词条区拆分第一块，界面和行为不变：快速录入从 `app.js` 移入部件 `app/components/quick-entry.js`（`QuickEntry`）；字段、提示与建议、释义标签行、按键、提交、转到完整编辑、关闭时的未提交检查和“最近创建”列表成为部件的私有代码，草稿与最近列表的状态成为部件的私有变量，浮层的事件和并排显示的媒体查询改在部件的 `init(shell)` 中绑定和创建。新建词条和关闭浏览器时的未提交提示改经 `QuickEntry.open()`、`QuickEntry.hasDraft()`；提交后保留打开的完整编辑或局部编辑的重绘，以及转到完整编辑后聚焦词形框，由壳层传入。浮层的 14 个节点不再放在 `elements`。计划第 8 步写定词条区的拆分顺序：快速录入、词汇网络、来源补全与词源编辑、词条详情与编辑，词条列表与筛选最后再定。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 8 步的一部分：`app.js` 整体包进一个 IIFE（正文不缩进），它的顶层函数和变量不再是全局名字。core、部件和页面若引用它们，执行到时抛出 `ReferenceError`，不再悄悄依赖 `app.js`；浏览器控制台里也读不到 `state`、`elements` 等。`scripts/check-app-modules.js` 检查 IIFE 在 `app.js` 第一行代码打开、在最后一行关闭，中间没有提前关闭。包进 IIFE 时发现质量检查页迁出时漏改的一处：生成“在词条列表查看”的筛选动作时，按优先级分类的范围直接读 `app.js` 的全局常量 `QUALITY_SEVERITY_SUBPAGES`，以前能读到所以没有出错，包进 IIFE 后会让质量检查页无法显示；现在经 `shell.QUALITY_SEVERITY_SUBPAGES`。

### 修复

- 取消新建词条（含新建衍生条目和从待建来源新建）后，详情回到新建前显示的词条，而不再落到列表第一条。按 `Esc`、点“取消”和离开检查选“放弃更改”都如此；新建前没有选中词条，或那个词条在新建期间被删除时，仍按原来的规则选中第一条。
- 从别处打开筛选（例如点标签页里的词条数）后，在等待结果期间开始的新建或编辑不再被回包清掉：结果到达时只更新列表，不再自动选中第一条，选中项和表单保持不变。
- 完整编辑打开时刷新、清除或切换筛选组合，不再用已保存的值重填表单、丢掉未保存的输入；这几项操作只更新列表，局部编辑也保持打开。
- 词条详情请求失败时，如果请求期间当前词条已经换了，不再把失败结果记到状态里并重绘详情，与请求成功时的处理一致。
- 右键当前词条选“编辑词条”时，未保存提示里选“取消”会结束整个操作，不再紧接着弹出第二次同样的提示；右键其他词条时行为不变。

### 文档

- 前端模块化计划全部完成后删除：仍然有效的约定（分层与文件形态、core 接口、各部件与页面的职责和 `commands`、页面注册表的钩子、浮层栈、跨层接口、测试与文件形态检查）及相关设计取舍迁入[应用外壳规范](docs/APP_SHELL_SPEC.md)第 5、6 节；代码注释和文档索引改指外壳规范。

## 2026-12-08

### 改进

- 前端模块化第 7 步第九页，界面和行为不变：“语料库”页从 `app.js` 迁到 `app/pages/corpus-page.js`，自己向页面注册表登记 `corpus`；语料列表、编辑器、保存与自动保存、离开检查与退出补发、语法说明和单栏时列表的高度成为页面的私有函数，草稿、列表、视图和拖动状态成为页面的私有变量，本页事件改在页面的 `init(shell)` 中绑定。语料条目的接口路径和标签也被词条编辑的例句搜索和质量检查使用，留在壳层。语料页与词条详情、完整编辑的例句共用的 Gloss 渲染与输入（例句渲染、语料预览、解析提示、格式按钮、`Ctrl`/`Cmd` + `B`／`I`／`K` 和成对花括号）移入新部件 `app/components/gloss-view.js`（`GlossView`）；例句渲染原先默认读当前词典的 Gloss 样式，现在由词条区显式传入。打开指定语料（词条详情、完整编辑的例句、质量检查）、切换语言时重建语料编辑器、“其他设置”关闭语料自动保存时取消已排定的保存，以及删除词典或覆盖导入时丢弃语料的视图状态，都改经语料页的 `commands`。`scripts/check-editor-saves.js` 的语料检查改为加载语料页和 Gloss 部件的文件，经描述对象和拼入页面源码的一行调用驱动保存队列，不再从 `app.js` 切片。至此计划 3.7 顺序中的页面全部迁出。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 7 步第八页，界面和行为不变：“质量检查”页从 `app.js` 迁到 `app/pages/quality-page.js`，自己向页面注册表登记 `quality`；词典与语料检查的摘要、问题列表、分页加载、重试、来源与分类切换、按词典保存的视图状态和点击处理成为页面的私有函数，请求状态成为页面的私有变量，本页事件改在页面的 `init(shell)` 中绑定。词典检查的来源与分类名、问题文案和分类的词条数也被词条卡片的质量标记和按质量筛选的词条列表使用，留在壳层。质量检查页的滚动位置和删除词典时的视图状态清理，与分析页一样经页面的 `commands` 读写。打开标签页经壳层转给标签页，打开语料仍是壳层的 `openCorpusItem()`。“其他设置”页关闭文档自动保存时原先直接调用文档页的 `commands`，现在经 `shell.cancelScheduledDocsSave()` 转达，符合“页面之间不直接调用”。分析页和质量检查页的动作登记表变量统一命名为 `reportActions`，避免与函数内同名的局部变量冲突。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 7 步第七页，界面和行为不变：“数据分析”页从 `app.js` 迁到 `app/pages/analysis-page.js`，自己向页面注册表登记 `analysis`；五个分析页的渲染、页头切换、子页标签、按词典保存的视图状态和点击处理成为页面的私有函数，本页事件改在页面的 `init(shell)` 中绑定。分析查询的定义、状态和加载由形态模板页和分析页共用，留在壳层；查询加载完成时，壳层在分析页显示、词典未变的情况下调用分析页的 `commands.queryLoaded()`，由页面判断是否重绘，原先这一判断写在 `loadAnalysisQuery()` 里。分析页的滚动位置由壳层的滚动记忆经页面的 `commands.rememberScroll()`／`rememberedScroll()` 读写，删除词典或覆盖导入时经 `commands.forgetViewState()` 丢弃视图状态；打开标签页和模板经壳层转给对应页面。分析页与质量检查共用的分析卡片、标签链接和“控件携带词条或筛选动作”的登记表移入新部件 `app/components/report-view.js`（`ReportView`）；两页原先共用一个筛选动作 `Map` 和计数器，现在各有一份登记表，每次重绘只清空自己的那份。重绘后找回焦点的 `captureFocusKey()`、`restoreFocusKey()` 移入 `app/core/dom.js`。`viewScrollMemory` 里从未使用的 `analysisPage` 字段删除。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 7 步第六页，界面和行为不变：“标签”页从 `app.js` 迁到 `app/pages/tags-page.js`，自己向页面注册表登记 `tags`；标签行与压缩视图、搜索、添加、改名、红色、移动与拖动、删除、显示偏好和窄屏显示抽屉成为页面的私有函数，页面状态成为页面的私有变量，本页事件（含显示抽屉和判断它是否停靠的媒体查询）改在页面的 `init(shell)` 中绑定和创建。标签用量仍由壳层持有，与词条筛选菜单和形态模板页共用；按标签打开词条列表仍是壳层的 `openTagEntries()`。分析和质量检查里的标签链接原先调用 `openTagManager()`，现在调用标签页的 `commands.open()`，效果相同。显示上限的范围改读标签模型导出的常量，`app.js` 里重复定义的两个常量删除，取值不变。`elements` 删除 6 个只有本页用的键。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 7 步第五页，界面和行为不变：“词典管理”页从 `app.js` 迁到 `app/pages/manager-page.js`，自己向页面注册表登记 `manager`；词典列表、资料表单、新建、保存资料、删除确认、导出和导入成为页面的私有函数，本页事件改在页面的 `init(shell)` 中绑定。切换当前词典和新建、删除、导入之后对工作区的改动留在壳层，页面经 `shell` 调用 `activateDictionary()`、`adoptCreatedDictionary()`、`forgetDeletedDictionary()`、`resetAfterImport()` 和 `refreshState()`；删除与覆盖导入各写一遍的“丢弃各页为该词典保留的状态”合并为 `forgetDictionaryViewStates()`。切换语言时给表单的“配置／新建”标签换语言原先在 `applyLocale()` 里、不论当前页面都执行，现在由本页的 `renderLocale` 执行，本页打开时表单会重新填写，看到的结果相同。只转发 `dictionaryStatsText()` 的 `dictionaryManagerStatsText()` 删除。`elements` 删除 9 个只有本页用的键。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 7 步第四页，界面和行为不变：“其他设置”页从 `app.js` 迁到 `app/pages/settings-page.js`，自己向页面注册表登记 `settings`；表单回填、Gloss 样式、搜索设置与规范化规则、两个排序编辑器和保存都成为页面的私有函数，本页事件改在页面的 `init(shell)` 中绑定。切换语言时给排序卡片换标签原先在 `applyLocale()` 里、不论当前页面都执行，现在由本页的 `renderLocale` 执行；本页打开时会按当前语言重建卡片，看到的结果相同。关闭语料自动保存时经 `shell.cancelScheduledCorpusSave()` 清除计时器，关闭文档自动保存时调用文档页的 `commands.cancelScheduledSave()`。页面直接用词典数据、词条搜索和搜索规范化模型，`app.js` 顶部解构里只有本页用的两个默认顺序和七个规范化函数删除。`elements` 删除 24 个只有本页用的键。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 7 步第三页，界面和行为不变：“IPA”页从 `app.js` 迁到 `app/pages/ipa-page.js`，自己向页面注册表登记 `ipa`；表单、规则卡片、沙盒、保存和批量生成都成为页面的私有函数。单栏时把沙盒移入页头的 `placeIpaSandbox()` 原先在 `app.js` 加载时执行，现在由页面的 `init(shell)` 执行，宽度媒体查询也在这里创建；本页的事件同样改在 `init` 中绑定。只有本页用的 `runEntryBatch()` 随页面移入，`app.js` 中只有本页用的 `splitSymbolList`、`normalizeClusterList`、`normalizeIpaRule`、`normalizeIpaKeyboard` 包装删除，页面直接用 IPA 模型。词条编辑器的 IPA 键盘和自动生成留在 `app.js`。`elements` 删除 21 个只有本页用的键。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- `scripts/check-style-contract.js` 检查按钮语义配色时改为扫描 `app.js` 和 `app/` 下的全部脚本，原先只扫 `app.js`，迁出的规则卡片和已有的部件、页面里的按钮都不在检查之内。配色写在模板表达式里的控件跳过；主按钮在删除确认里用危险色（与共用确认弹窗的 `danger` 选项一致）时，按危险配色检查。
- 前端模块化第 7 步第二页，界面和行为不变：“形态函数”页从 `app.js` 迁到 `app/pages/morphology-functions-page.js`，自己向页面注册表登记 `morphology-functions`；表单回填、改动判断和保存成为页面的私有函数，`init(shell)` 查询本页节点并绑定表单提交和“打开词典管理”按钮。改动判断直接比较两份规范化后的函数配置，结果与原先经整份形态规范化的比较相同。配置表单页共用的 `submitFormFromSaveShortcut()` 移入 `app/core/dom.js`。`elements` 删除 `morphologyFunctionsForm`、`morphologyLeftVObjectsInput`、`morphologyRightVObjectsInput`、`morphologyFunctionsOpenDictionaryManagerButton`。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 7 步第一页，界面和行为不变：“语言文档”页从 `app.js` 迁到 `app/pages/docs-page.js`，自己向页面注册表登记 `docs`；草稿、自动保存队列、模式切换和 Markdown 渲染都成为页面的私有函数。页面的 `init(shell)` 查询本页节点并绑定事件，原先在 `app.js` 里绑定；`app.js` 的能力经 `shell` 传入。壳层恢复滚动时经页面的 `commands.restorePaneScroll` 恢复编辑框和预览的滚动，其他设置关闭文档自动保存时经 `commands.cancelScheduledSave` 清除计时器，删除词典和覆盖导入后经 `commands.forgetDraft` 丢弃草稿，原先直接读写文档页的变量和节点。`elements` 删除 `docsModeControl`、`docsMarkdownInput`、`docsPreview`、`docsOpenDictionaryManagerButton`。`scripts/check-editor-saves.js` 的文档检查改为加载页面文件，经编辑框的输入事件和页面的 `confirmLeave`、`exitAutosave` 驱动，不再从 `app.js` 切出函数。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 6 步，界面和行为不变：`app/morphology-view.js` 移到 `app/components/`，改为部件 `MorphologyView`（IIFE，交出 `displayHtml`、`createEditor`、`editorFor` 和模板页共用的表格与菜单函数，`activeDictionary` 由 `MorphologyView.init()` 传入）；写入详情区段的 `renderMorphologyDisplay()` 移回 `app.js`。`app/morphology-template-page.js` 移到 `app/pages/`，改为自己向页面注册表登记 `morphology-tables` 的 IIFE，原先在 `app.js` 里原地登记；`bindMorphologyTemplatePage()` 改为页面的 `init(shell)`，自己查询面板、页头和页头工具，`app.js` 的能力经 `shell` 传入（新增 `loadedTagUsageRows()`，`tagUsagePartsForRender()` 改用它），分析页打开指定模板和形态分析回包后的刷新改为调用页面的 `commands.openTable` 和 `commands.renderDerived`。两个文件的私有函数不再是全局名字。`elements.morphologyTablesHeader` 删除。新增 `scripts/check-app-modules.js` 检查脚本分层、静态文件清单、页面登记次数和文件不泄漏全局名字；`scripts/check-editor-saves.js` 改为给形态表格页登记桩。文件路径已更新到 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 5 步：基础设施从 `app.js` 移入 `app/core/`：`i18n.js`（`currentLanguage`、`t`、`formatText`、`aText`，文案表 `i18n` 不再是全局名字）、`dom.js`（`escapeHtml`、`isSaveShortcutEvent`、边缘渐隐）、`dialogs.js`（确认框、文字输入确认、三选一离开确认、说明弹窗、toast、右侧抽屉）、`api.js`（`api` 与错误提示，含 `searchNormalizationValidationMessage()`）、`context-menu.js`。对话框与 toast 的节点改由 `initDialogs()` 查询并绑定，对应的 12 个键从 `elements` 删除；边缘渐隐的尺寸观察器和滚动监听改在 `initEdgeFades()` 中创建，二者都在 `app.js` 组装完 `elements` 后调用。`closeEntryContextMenu()` 改名 `closeContextMenu()`。`showContextMenu()` 不再固定监听词条列表和语料列表的滚动，改由调用方传入 `scrollContainers`：词条菜单传词条列表，语料的分组和条目菜单传语料列表，标签页和形态页的菜单只在页面滚动时关闭；另一个列表在这些页面上不显示，界面上看不出差别。`scripts/check-style-contract.js` 的确认框检查改为加载 `app/core/dialogs.js`。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。README 的仓库内容补上 `app/`。
- 前端模块化第 4 步：新增 `app/core/overlays.js` 的浮层栈 `appOverlays`。确认框、说明弹窗、快速录入、词汇网络、形态删除确认和两个右侧抽屉打开时进栈，按键只由最上层决定：`Tab` 循环、`Esc`，以及新建（`Ctrl`/`Cmd` + `Enter`）、全局快捷键（`Ctrl`/`Cmd` + `K`、`E`，`?`）和页面保存（`Ctrl`/`Cmd` + `S`）是否响应，原先由 `handleNewEntryShortcut()`、`handleAppShortcut()` 和主键盘处理函数各自列举浮层，各浮层各自接焦点循环。`trapFocusWithin()` 移入浮层栈内部，`morphologyModalIsOpen()` 删除；形态删除确认不再在 `window` 捕获阶段监听按键。移动端抽屉不进栈，`Esc` 仍在没有浮层时关闭它。行为变化见本日“修复”。新增 `scripts/check-overlay-stack.js`。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。
- 前端模块化第 3 步，界面和行为不变：关闭浏览器时是否提示未保存（`hasUnsavedChangesOnExit()`）和页面隐藏、卸载时的自动保存补发（`flushAutomaticModuleSaves()`）改由页面在注册表登记的 `hasUnsavedChangesOnExit` 和 `exitAutosave` 钩子处理，壳层遍历全部页面（不限当前页），另加快速录入草稿；文档和已保存语料返回的片段仍合并成一次 `/autosave` 请求，未首次保存的语料仍走自己的创建请求。文档和语料的判断移入新函数 `docsHasUnsavedChangesOnExit()`、`docsExitAutosave()`、`corpusHasUnsavedChangesOnExit()`、`corpusExitAutosave()`。`scripts/check-editor-saves.js` 改为运行 `app.js` 里真实的页面登记和退出监听，新增文档与语料同时有改动时的请求数、`sendBeacon` 被拒时的 `fetch` 回退、64 KiB 的 `keepalive` 界限和 `beforeunload` 先补发再判断提示的断言。
- 前端模块化第 2 步，界面和行为不变：切换页面前的未保存检查、`Ctrl`/`Cmd` + `S` 的按页保存、切页时清除标签高亮，以及重复打开当前配置页时的表单判断，改由各页面在注册表登记的钩子处理，原先是 `confirmLeaveUnsavedConfigView()`、保存快捷键处理函数、`showView()` 和 `activeConfigFormIsDirty()` 里的逐页判断。`activeConfigFormIsDirty()` 删除。

### 修复

- 浮层打开时的按键（随前端模块化第 4 步）：
  - 词汇网络打开时，`Ctrl`/`Cmd` + `Enter` 和 `Ctrl`/`Cmd` + `Shift` + `Enter` 不再在网络下面打开快速录入或完整编辑（审计 A27）；`Tab` 和 `Shift` + `Tab` 在网络内循环，原先会走到下面的页面。
  - 确认框叠在快速录入上时，即使焦点被放回快速录入，快速录入也不再处理按键：`Enter`、`Ctrl`/`Cmd` + `Enter` 不再提交下面的草稿，`Ctrl`/`Cmd` + `S` 由确认框按“保存”处理（审计 A26）。确认框打开时 `Ctrl`/`Cmd` + `Enter` 一律拦下，原先快速录入在下面时放行。
  - 说明弹窗（如快捷键一览）里 `Tab` 在弹窗内循环；`Ctrl`/`Cmd` + `S` 不再保存下面的页面。
  - 快速录入的焦点落到面板外（如点了空白处）时，`Ctrl`/`Cmd` + `S` 不再保存下面的页面，`Tab` 回到面板内，`Esc` 不再取消下面的完整编辑。
  - 确认框、说明弹窗和词汇网络处理 `Esc` 后阻止默认行为，后面的按键监听不再收到它。
  - 窄屏形态表格页的抽屉里打开父表选择时，`Tab` 也在抽屉内循环。
  - 焦点在词汇网络面板本身（刚打开时）按 `Shift` + `Tab`，焦点移到网络的最后一项，不再离开网络。
- 窄屏形态表格页在试算或属性抽屉里按 `Ctrl`/`Cmd` + `S`，保存要求确认删除时，删除确认框原先在抽屉下面，按钮点不到也无法聚焦，只能按 `Esc` 取消（审计 A32）。现在抽屉先收起再弹确认框；取消或“删除并保存”后抽屉重新打开，焦点回到原来的字段，草稿保留；点示例词条离开本页时抽屉不再打开，随后的未保存确认框也就不会被盖住。确认框打开期间窗口变宽时，面板回到右栏，不残留抽屉。

### 文档

- 审计清单新增 A35（删除确认期间窗口变宽，焦点没有回到右栏的字段）；删除已解决的 A26、A27。
- 审计清单新增补标签页浏览器检查时发现的 A36（显示名编辑中的重绘会保存未完成的输入）、A37（非法上限的提示消失使下一次点击落空）、A38（设为词性后重开该行菜单，页面滚到顶部、菜单关闭），以及补词汇网络检查时发现的 A39（在词汇网络里换到详情未加载的词条后关闭，焦点落到页面上）。审计项 C12（前端残留未调用的 IPA 函数）随这次清理关闭并删除。

## 2026-12-01

### 改进

- 前端模块化第 1 步，界面和行为不变：新增 `app/core/page-registry.js`，11 个页面在 `app.js` 开头登记；渲染当前页、切换语言后的刷新、标签用量返回后的刷新和侧栏高度更新改由注册表分派，原先是四处逐页判断。新文件已加入 `index.html` 和静态文件清单，更新代码后须重启服务。

## 2026-11-30

### 新增

- 从语料预览跳到源码：语料页里按住 `Ctrl`（`Cmd`）点渲染结果的一项或一个词，光标跳到内容框里它的开头，并滚进视野。对齐层按项定位；前言、自由翻译、纯文本和因有解析提示而按原文显示的内容按词定位，花括号或 `\textbf{…}` 里的多个词算一个。普通点击和拖选不变。只在语料页预览，词条例句不带定位标记。共用解析器记下每一层各段在源码里的位置，新函数 `glossSourceStart()` 按内容框当前文本查位置，`parseGloss()` 的结果不变。快捷键一览“语料内容和新例句”一组新增一行。
- 语料页解除连接：“连接的释义”每行新增解除按钮，确认后解除，语料和释义都保留，正在编辑的内容不保存也不丢。新端点 `DELETE /corpus/items/:itemId/links/:definitionId`，更新该词条的 `updatedAt` 和搜索文本；连接已不存在时返回 404 `corpus_link_not_found`，界面提示并重读连接。
- 语料行右键菜单：复制 ExPex、在此之后新建、删除，搜索结果里也可用。复制正在编辑的语料用编辑框里的内容；删除别的语料时正在编辑的语料不动；在此之后新建以这一条为锚点，先走未保存检查。
- 词条详情的每条例句右侧新增“打开语料”图标按钮，走同一未保存检查。
- 语料内容框和写新例句的框里花括号成对：没有选区时，`{` 后面是空白、行尾或内容结尾就补上 `}`；后面正好是 `}` 且全文括号已成对时，输入 `}` 直接跨过；在空的 `{}` 中间按退格两个一起删。转义的 `\{`、`\}`、粘贴和输入法组字不处理，改动可以撤销。

### 改进

- 删除语料的确认写出语料的名称（没有名称时写列表里显示的文字），原先写“这条语料”。
- 在语料列表里滚动时关闭打开着的右键菜单（含分组菜单），与词条列表一致。
- 语料页“连接的释义”在窄屏放不下时，按钮换到文字下方。
- 解除连接的按钮改用断开的链条图标，语料页和词条编辑里的例句共用，原先是通用的叉号；语料页的这个按钮改为与“打开词条”等高的正方形。移除尚未保存的新例句仍用叉号。
- 语料页的文案改为按一条语料说：“保存语料库”改为“保存语料”，保存后的提示、未保存确认和保存请求格式无效的提示随之修改，中英文一致。原文案来自整库保存的旧模型，现在每次只保存正在编辑的一条。
- “保存语料”从页头移到语料卡片里，在内容框下方、“连接的释义”上方，仍只在自动保存关闭时显示。按钮只保存这一条，原先却在卡片外面；窄屏（800px 以下）隐藏页头操作，原先触屏上没有保存按钮。
- 数据分析的五个顶层页在窄屏也用分段控件，放不下时横向滑动、两端渐隐，并保持当前页可见；原先视图窄于 480px 时换成下拉框，与质量检查的“词典／语料库”不一致。
- 标签页的显示选项在窗口不超过 1024px 时改用右侧抽屉。原先面板插在登记表上方，滚动后点“显示选项”，面板展开在视口之外，看不到变化。关闭抽屉时保存正在编辑的标签显示上限；打开状态不再保留；抽屉打开时全局快捷键不响应。宽屏的显示面板高度不超过可见空间，超出时在面板内滚动，原先矮窗口要滚到页面末尾才看得到最后几项。
- IPA 页在窗口不超过 980px 时，沙盒移到吸顶页头里的一行“输入 → 最终输出”，按钮展开映射和音节划分；原先排在全部规则之后。宽屏不变。窄屏用 `Tab` 移到规则字段时，字段不会被页头挡住。
- 形态表格页的抽屉改用与标签页共用的右侧抽屉，外观不变；抽屉打开时 toast 显示在抽屉之上，原先被遮住。

### 修复

- 语料页“连接的释义”、删除有连接的语料和解除连接的确认，在释义文字前显示该释义自己的词性，按登记表顺序和显示名（审计 A29）。连接读取、解除连接的响应和 `corpus_item_linked` 的 `details.links` 每项新增 `parts`。
- 在词典管理、其他设置、自动 IPA 和形态函数页改了表单但不保存，再点一次导航里的当前页，输入保持原样。原先表单会静默恢复成已保存的值。词典管理里再点正在配置的词典的“配置”、填写新词典时再点“词典管理”也是如此。表单没有改动时照旧重绘。
- 形态表格页窄屏抽屉打开时按 `Ctrl`/`Cmd` + `S` 保存，保存期间抽屉里的内容与页面一起锁住。原先仍可输入，保存成功后这段输入会丢失，页面还显示没有未保存的更改。保存成功、失败或取消删除确认后，焦点和光标回到原来的字段；出错需要定位到别处时焦点去出错的位置；保存期间仍可按 `Esc` 或点外部收起抽屉。

### 文档

- 轻量语料库计划第 1 节改为语料页只能解除、不能建立连接（开发者决定），界面一节补上以上交互；API 契约、README 和交接文档的真实环境风险同步更新。应用外壳规范补上 2026-11-25 加入的带输入框确认弹窗：焦点在输入框，处理期间不响应 `Esc`、取消和点击遮罩。
- 轻量语料库四个阶段都已完成，计划文档 `docs/CORPUS_LIGHTWEIGHT_PLAN.md` 删除。仍有效的内容迁入新的 [Corpus Specification](docs/CORPUS_SPEC.md)，端点、schema 和旧字段转换仍在 API 契约、SQLite 后端规范和导入导出规范。收尾时删除了没有样式的类名和无效的 Gloss 样式规则，界面不变。
- 清理规范里残留的旧语料模型：API 契约去掉词条质量已不存在的 `gloss` 模块；API 草案去掉语料位置索引；SQLite 后端规范改正语料保存读取的模块、ID 检查和方法清单，语料一段从“暂缓 SQL 化”移到词条核心；样式皮肤规范的控件清单去掉语料块、层、单元和属性；导入导出规范补上空标题块、重名块和没有单元的块、层的转换规则。
- 删除已无来源的代码，界面不变：`app.js` 中没有调用的函数和文案，只认 `data-view-target` 的点击处理（没有任何地方输出这个属性），以及分析页旧卡片、旧网格、筛选组和弹窗操作栏的样式。样式契约不再检查已删除的 `.chip.amber`。分析接口返回的 `{ type: "view" }` 动作不变，前端没有使用它。
- 审计清单新增 A30：语言文档、词典管理和 IPA 的页头操作在窄屏被隐藏，没有其他入口。应用外壳规范写明页头只放针对整页的操作。
- 前端模块化计划按 2026-11-30 的提交更新：规模与依赖数字；浮层规则加入标签显示抽屉，两个右侧抽屉共用一行；补上打开语料的跨页入口、共用的 Gloss 部件、右键菜单对列表滚动的依赖和 IPA 沙盒的初始化；绕过 `showView()` 的跳转只剩 `activateFilter()`。第 1 步补上 `renderDerived` 和语言刷新的逐页条件、登记位置、新旧分派对比等三项验收，以及换代码后须重启服务。
- 前端模块化计划按 Codex 的审计和实测改写：第 1 步不接管分析回包，`renderDerived` 改为 `onTagUsageLoaded`，写明侧栏、语言刷新和其他入口的边界，验收改为运行真实登记代码；补上保存快捷键、退出补发、浮层按键、壳层 DOM 和文件形态检查的约束，纠正标签高亮的例子；A27 可先单独修，是否做完整浮层栈待定。
- 审计清单新增 A31（重复打开当前配置页丢弃未保存的表单）、A32（窄屏抽屉盖住确认框）和 A33（形态表格保存期间抽屉里的输入丢失），更新 A26、A27 的复测结果。
- 审计 A31、A33 修复后删除；新增 A34（导入 JSON 丢弃词典管理页未保存的表单，由代码确认）。应用外壳规范写明重复打开当前配置页的行为。

## 2026-11-29

### 文档

- 前端模块化计划按 GPT 的复评和代码核对改写：切换语言不回退到普通渲染，避免覆盖未保存的表单；注册表分成渲染、离开检查与保存、退出处理三批接入；补上分析页打开模板、异步结果和布局的入口；浮层按键改为逐项的规则表，并列出预期的行为变化；跨层依赖改为显式传入的接口，放弃源码依赖扫描；退出保存沿用现有断言；依赖数量按语法树重新统计。

## 2026-11-26

### 文档

- 新增[前端模块化计划](docs/FRONTEND_MODULE_PLAN.md)（设计草案，未实施）：保持原生 JS、无构建，`app/` 分为 core、部件和页面三层；页面注册表替换 `renderActiveView()`、`renderLocaleActiveView()`、切换页面的未保存检查、按页面的保存快捷键、关闭浏览器时的提示和补发自动保存这六处逐页分派；浮层栈统一 `Esc`、焦点循环和全局快捷键的放行；之后逐页迁出 `app.js`。文档索引、交接路线图随之更新，审计 A26、A27 注明对应计划，A26 另记确认框焦点循环已在 2026-11-22 加入、是否仍能复现待核对。

## 2026-11-25

### 新增

- 语料行内格式：语料内容框上方有粗体、斜体、小型大写三个按钮；在语料内容框和写新例句的框里，`Ctrl`/`Cmd` + `B`、`I`、`K` 分别插入 `\textbf{}`、`\textit{}`、`\textsc{}`。选中文字时包裹并把光标放在 `}` 后；没有选中时插入空标记，光标在括号内；光标或选区已在同类标记内（或正好选中整个标记）时去掉最内层的标记、保留文字。改动走浏览器的撤销历史并触发输入事件，草稿、预览和自动保存照常；输入法组字时不处理。快捷键一览新增“语料内容和新例句”一组。
- 语料编辑区的“复制 ExPex”：首次保存后出现在删除旁边，把编辑框里当前的内容复制成完整的 ExPex 例句，标签用语料 ID。别名规范成 `\gla`／`\glb`／`\glc`／`\glft`，补齐外壳和 `//`，前言写成 `\glpreamble`，`\gla` 的 `+`、`@`、`\nogloss{…}` 保留，注释保留，层外被跳过的命令和原来的 `\ex` 选项、标签不输出；纯文本输出 `\ex<ID>`、各行和 `\xe`；落单的 `%`、`_`、`&`、`#`、`$`、`^`、`~` 转义，命令和成对的 `$…$` 原样输出。有解析提示的语料按原文复制并提示，空内容不复制。生成函数 `glossToExpex()` 在 `lib/gloss-model.js`，前后端共用。
- 释义例句排序：完整编辑和局部编辑里每条例句（含尚未保存的新例句）左侧有拖动把手，拖动或在把手上按 `Alt` + `↑`／`↓` 调整顺序，保存时按显示顺序写入。
- 语料分组菜单：分组标题行右侧新增“⋯”按钮，在标题行上右键也能打开。菜单有“复制本组 ExPex”（所有分组，含“未分组”）和“重命名分组…”（“未分组”没有）。整组复制由新端点 `GET /corpus/expex?group=` 在服务端生成：按组内顺序逐条输出，各条之间空一行，空语料跳过，有解析提示的语料整条加 `%` 注释掉并加一行标题；提示里写出复制了几条、几条被注释掉、几条空语料未复制，正在编辑的语料属于这一组且有未保存的改动时另加一句；整组都是空语料时只提示，不覆盖剪贴板。拼接函数 `glossGroupToExpex()` 在 `lib/gloss-model.js`。
- 分组重命名：弹窗里改名，输入框下方随输入说明去向，确认按钮跟着变成“重命名”“并入“X””或“移到未分组”（与原名相同时禁用）；改成已有的名称时这组语料按原顺序接到那一组末尾，不再弹第二次确认。新端点 `POST /corpus/groups/rename` 带上用户确认的 `merge`，目标分组在此期间有了变化时返回 409 `corpus_group_rename_conflict`、不写入，弹窗按实际情况更新说明后等再次确认。确认后弹窗保持忙碌直到结果写进草稿：开着自动保存且有改动时先保存，保存失败就不改名；请求在途时自动保存的计时和页面隐藏、卸载时的补发都跳过语料；成功后草稿已保存的分组和仍是旧名的分组输入框改成新名，内容框和它的撤销历史不动。旧分组折叠时新分组也折叠，合并时沿用目标分组的状态。按钮里过长的分组名缩到 10 个字符，说明里仍写全名。
- 同组排序：按分组浏览时，在语料行上按 `Alt` + `↑`／`↓` 移动一位（到组首、组末不动，不跨组），或直接拖动语料行，行间显示插入线、只接受同组位置，指针靠近列表上下边缘时列表自动滚动。先在已读入的页里调整顺序，再按“在某条之前／之后”发新端点 `POST /corpus/items/:itemId/move`，只改动被跨过的行；相邻的行还在读取时等那一页读完再处理。连续按键的请求依次发送；某次失败时丢弃排在后面的移动，提示错误并重读这一组。移动时丢弃这一组还在读取的页和所有搜索结果，响应的组内位置与本地不一致时重读这一组。焦点留在移动的行上。搜索结果不能排序。
- 在当前句后新建：“新建语料”先走未保存检查，再把当时选中的已保存语料作为锚点，草稿首次保存时（`POST /corpus/items` 新增可选的 `afterItemId`）排在锚点之后，组内后面的语料各后移一位；草稿保存前改了分组、或锚点已删除时照常追加到组末。选“保存”时刚保存的那条成为锚点；放弃一条新建草稿时新草稿沿用它的锚点和分组；选“取消”什么都不变。原先新语料总是追加到组末。

### 改进

- 语料列表只要不为空就显示分组标题行，所以只有未分组语料时也有一行“未分组 N ⋯”；原先所有语料都未分组时不显示标题行。标题行从整行按钮改为两个按钮（折叠按钮和“⋯”），折叠按钮仍带 `aria-expanded`；可排序的语料行带 `draggable` 和 `aria-keyshortcuts`。
- 确认弹窗新增可选的单行输入框（`appTextPrompt()`）：说明和确认按钮随输入更新，`Enter` 在按钮可用时确认，确认后的处理期间输入框和按钮禁用，`Esc` 和点遮罩不关闭。其他确认弹窗不变。
- 语料列表整体重读（新建、重命名等之后）先等排队的移动请求发完再读分组概览，不会读回移动之前的顺序。
- `Ctrl`/`Cmd` + `K` 在语料内容框和写新例句的框里改为插入小型大写，不再跳到词条搜索；其他地方不变。README 和快捷键一览已写明。
- 共用的列表拖动排序（`setupListDragSort()`）不再取消不是从把手开始的拖动，交给浏览器默认处理；结果是 IPA 规则卡片的输入框里可以拖动选中的文字。拖动结束后 `onMove` 收到被移动的行。
- 释义例句的每一行改用网格排列：把手固定在左列，宽度不足 440px 时按钮整行排在例句下方，与原来的换行方式一致。

- 从 `app.js` 拆出的两个形态脚本 `morphology-view.js`、`morphology-template-page.js` 移到新目录 `app/`，静态路径随之变为 `/app/…`。约定写进交接文档的仓库速览：`app/` 放与 `app.js` 共用全局作用域、在它之前加载的普通脚本，`lib/` 只放不依赖 `app.js` 的自成一体模块。

### 性能

- 语料分组操作的服务端耗时（`scripts/benchmark-corpus.js` 新增移动、重命名、合并、整组 ExPex 和在组首之后新建）：1 万条时都不超过约 53ms；10 万条、单组 2 万条时组首相邻移动约 3ms，跨整组移动约 98ms，在组首之后新建约 106ms，整组 ExPex 约 376ms，重命名这个大组约 0.9 秒（每条重算搜索文本），合并一个 250 条的组约 13ms。

### 文档

- 轻量语料库第 3 阶段 3b 完成，计划状态和路线图随之更新，计划中“移动时丢弃在读的页”一段按实现改写（用丢弃代替版本号，效果相同）。API 契约新增移动、重命名和整组 ExPex 三个端点、新建的 `afterItemId` 和四个错误码 `invalid_corpus_move`、`invalid_corpus_group_rename`、`corpus_group_not_found`、`corpus_group_rename_conflict`（都有中英文提示）。`scripts/check-corpus.js` 覆盖移动的各种写法与错误、组内有空缺时的移动、相邻移动只写两行、新建定位、重命名与合并、409 不写入和整组复制；`scripts/latex-expex-probe.js` 加一组含注释掉条目的整组输出，pdflatex 编译通过。README 写入分组菜单、排序和在当前句后新建。
- 轻量语料库计划的第 3 阶段拆成 3a（本次完成）和 3b（分组重命名、整组复制、同组排序、在当前句后新建，待细化设计）；快捷键表的小型大写由 `Ctrl` + `Shift` + `K` 改为 `Ctrl` + `K`（开发者决定），并写入 ExPex 转义和标签的实现细节。新增 `scripts/latex-expex-probe.js`：用 pdflatex 编译几组 ExPex 输出，PATH 上没有 pdflatex 时在 Windows 上改用 WSL；需要装有 ExPex 的 TeX，不在 `check-all` 里。
- `AGENTS.md` 在术语上区分开发者与用户：“开发者”指与代理协作、分派任务、做决定和验收的人，“用户”只指 Conlexicon 的使用者。开发者用 Conlexicon 管理的个人词典与工程无关，仓库里不记录针对个人词典的待办，需要处理时只在回复里说一次。`AGENTS.md`、交接文档、审计清单以及液态玻璃、形态、笔记本密度和词条编辑器去框化各文档中指做决定者的“用户”随之改为“开发者”，“待用户决定”改为“待开发者决定”；指产品使用者的“用户”不变。交接文档删掉了“用户待办”一节和对真实词典的重新导入安排。
- `AGENTS.md` 新增五条协作规则：发现已提交的错误先说明可选做法，由开发者选定后再动 Git；旧库经 JSON 重新导入不算成本，不据此捆绑、推迟改动或预留空列；删除数据的操作写“删除”并用危险样式，恢复默认才写“清除内容”“恢复…”；规范里的设计目标多半由代理起草，修改时用实测代价和收益论证，推翻前先问开发者；没有通行中文译名的术语在文档里保留英文，不自造译名。

## 2026-11-24

### 新增

- 形态表格页的保存前影响：改了匹配规则、在槽位之间移动表或增删表后，结构视图在槽位列表上方显示“保存后，自动分配的词条中有 N 个会增减变化表”（没有变化时写“自动分配的词条不会增减任何变化表”），展开后按表列出增减的词条数和至多 20 个示例词条，表卡片的词条数后显示“保存后 +N −N”。点示例词条把它载入分配试算，不离开模板页，窄屏同时打开试算抽屉。编辑停止 400ms 后自动计算；只改顺序、标题、备注、继承或格时不计算；规则有错误时只显示提示。新结果返回前只保留上一次的总数并标“正在更新”，撤销回已保存的分配、放弃更改、保存成功或离开页面时清除结果并取消待发和在途的请求。统计只覆盖自动分配的词条，手动选表的词条因删表失去选择仍由保存时的删除确认列出。内置浏览器在形态测试词典上核对了 1280×800、1280×610、375px 和中英文：连续输入只发一次请求，只改顺序不发请求，规则出错、更新中、删表后撤销、放弃更改（含 400ms 内放弃）、保存后清除，示例载入试算和窄屏抽屉的焦点返回；未测触屏。
- 新增只读端点 `POST /api/dictionaries/:id/morphology/assignment-preview`，请求体只带槽位、表 ID 和匹配规则，返回增减计数和示例；校验与错误码复用保存时的槽位、表 ID 和规则校验，另要求槽位和表都带 ID；请求体上限与形态保存相同（32 MiB），规则很多、能保存的模板也能预览。服务端按上下文标签组合缓存自动模式词条的匹配输入，与查询会话一起失效。见 API 契约“分配预览”。

### 改进

- 写入计划判断“分配变化”改用共享的 `morphologyAssignmentKey()`，模板页决定何时预览也用它，前后端口径一致；判断结果与原来逐表比较相同。保存校验中槽位、规则和重复 ID 的检查抽成共用函数，错误码不变。

### 性能

- 分配预览在压力词典上（直接调用仓库层）：1 万条首次约 150ms、缓存后 9–13ms；10 万条首次约 1.36 秒、缓存后 21–28ms。首次读取期间阻塞服务端，模板保存和词条写入后缓存清除，之后第一次预览又会慢一次。计数与逐词条比较一致。已保存的一侧只读取槽位、表和匹配规则，不读格、行列。

### 修复

- 形态表格结构视图的表卡片（规则、覆盖关系、词条数、试算判定）只在内容变化时重写，重写后焦点留在原来的控件上。原先每次派生渲染都整块重写：词条数、分配试算或保存前影响的结果返回时，焦点若在卡片的“N 个词条”或“词条数加载失败，重试”上会落到页面顶层，展开的“部分覆盖”也会收起。

### 文档

- 形态分配重做三个阶段都已实施并通过审查，计划文档 `docs/MORPHOLOGY_ASSIGNMENT_PLAN.md` 删除。仍有效的内容迁入新的 [Morphology Specification](docs/MORPHOLOGY_SPEC.md)：模型语义、“形态表格”页的两个视图（含表头与行列操作、撤销、试算和保存前影响）、词条侧的详情与编辑器、设计取舍、与规则引擎和多级表头的边界，以及定案记录。数据形状、端点和错误码仍以 API 契约为准，schema 与旧数据转换仍在 SQLite 后端规范和导入导出规范。改造前的基线、分阶段实施和验收清单没有迁移。交接文档中指向计划的位置改指新规范，形态分配条目只留触屏确认。

## 2026-11-23

### 改进

- 语料列表、形态表格页的表格列表和质量检查的分类栏也像词条列表一样上下边缘渐隐：只有那一侧还有被藏住的内容时才淡出 12px，原先在边缘硬切。渐隐改为通用机制：滚动区标 `data-edge-fade`，样式变量改名为 `--edge-fade-size`，`app.js` 的 `syncEdgeFades()` 在渲染后接管新出现的滚动区，滚动在捕获阶段统一处理，原先只服务词条列表的 `updateEntryListEdges()` 删除。顺带的行为变化：四处列表加了 `12px` 的 `scroll-padding`，用 `Tab` 移动焦点时被滚入视野的项不落在渐隐区里；从例句或质量检查跳到某条语料时，定位的那一行同样让开渐隐区；后三处显示原生滚动条，滚动条两端也随内容一起淡出。内置浏览器在 1280×610 下核对了词条列表、语料列表（临时生成的 400 词条压力词典）和形态表格列表在顶部、中间、底部的渐隐状态，形态页重新渲染后状态随恢复的滚动位置正确，语料定位后行与边缘相距 12px；质量检查分类栏在 1280×440 下核对，窗口变矮出现滚动后渐隐随之出现。

- 词条页和语料库也保持版面宽度不随页面滚动条变化：在短词条和长词条之间切换、进入完整编辑时，详情区和右上角的按钮不再左右跳 15px；没有滚动条时右侧多出一个滚动条宽度的留白。生效范围改由视图上的 `data-steady-scrollbar` 标记决定，原先按“页头里有分段控件”判断；原有五个页面照旧，形态表格、质量检查和数据分析在没有词典时也生效。内置浏览器在 1280×610 下核对了词条页逐个切换和进入完整编辑时按钮位置不变、质量检查照旧、IPA 和其他设置不受影响；语料库因测试词典里没有语料未实测切换。

### 修复

- 窄屏（应用外壳进入抽屉模式，`< 800px`）下，质量检查切换词典和语料库、数据分析切换页面、离开再回到语言文档时，重新记住并恢复滚动位置。原先读写的是 `window` 的滚动位置，而窄屏滚动的是工作区，切回后总是回到顶部。滚动位置改由 `pageScrollTop()` / `scrollPageTo()` 按外壳模式取工作区或窗口。内置浏览器在 375px 下核对了质量检查滚动后切到语料库再切回，位置恢复、分类不变；1280×610 下窗口滚动照旧。语言文档和数据分析走同一函数，未单独实测。

- 质量检查页头切换和分类列表上的数量补上读屏单位（“个词条”“条语料”），界面上仍只显示数字。数量本身不变，仍是受影响的词条数或语料条数，与“在词条列表查看”的条数一致；外壳规范原先写成“问题数”，已改正。

- 页头有分段控件的页面（语言文档、标签、质量检查、数据分析、形态表格）在桌面宽度下不再用 `scrollbar-gutter` 预留滚动条位置：没有滚动条时那条预留区只能平涂一种颜色，液态玻璃的渐变在右侧断开，先是白边，加打底色后仍是一条纯色窄条。现在改为没有滚动条时 `body` 右侧补上滚动条宽度的内边距，有滚动条时补 0，版面和控件位置与预留时相同，背景连续；滚动条宽度由 `measureScrollbarWidth()` 量出，写在 `--scrollbar-width`，浏览器缩放后重量。液态玻璃页面背景为此加的打底色撤回。内置浏览器在 1280×610（紧凑密度）下核对了三套皮肤明暗共六种组合，质量检查切换词典和语料库前后控件位置不变，没有横向溢出，右侧背景连续；标签和形态页吸顶照常，375px 不加内边距。

## 2026-11-22

### 新增

- “槽位操作”菜单可在当前槽位末尾新建表格，选中新表并聚焦标题，窄屏打开属性抽屉。完整检查通过，无头 Edge 验证了中英文菜单、键盘操作和保存。

- 加入新建表格后，“槽位操作”菜单的第一项是“在此槽位新建表格”，用键盘打开菜单后直接按 `Enter` 会新建表格，原先是上移槽位。（补记）

- 表卡片可为独立表或子表新建父表，选中新表并聚焦标题。新父表接管原表自己的模板格，原表及后代沿用已有坐标和逐词覆写。完整检查通过。无头 Edge 验证了 1280×610 中文键盘操作、320px 英文属性抽屉、两种父表位置的保存和覆写保留。

- 表卡片的“设置父表”在原列表中用浅绿标出同链候选、浅黄标出跨链候选，灰显不可选项并写明原因。独立表和已有子表都可在同行列数的链之间换父表，确认后按草稿中的当前位置迁移模板格、引用和逐词覆写。完整检查通过。无头 Edge 检查了三套皮肤的明暗状态、中英文、窄屏、键盘、确认弹窗和保存。

### 改进

- 原有的“改换父表”从弹出菜单改为在槽位列表里选候选的模式。选择期间分配试算、表格属性、槽位拖动和右键菜单暂停，列表下方的“新建表格”隐藏；按“取消”或 `Esc` 回到原表卡片，保存前也会先退出选择。（补记，随“设置父表”提交时未写明）

- 吸顶页头改为共享实现：页头标 `data-sticky-header` 即可吸顶，渐隐、换行后只留控件的偏移和供侧栏使用的 `--sticky-header-height` 都由同一套样式和 `measureStickyViewHeader()` 处理。形态表格页改用它，表格列表与新的质量检查分类列表共用 `.page-side-list` 样式；页头工具（`.view-header-tools`、`.view-header-row`、`.view-header-switch`）同样共用。页头工具组的间距统一为 8px。完整检查通过。内置浏览器在形态验收词典上核对了：质量检查 1280×800、1280×420 的分类栏吸顶与栏内滚动，分类和部分切换、各自记住分类、焦点保留，“在词条列表查看”跳到词条页，375px 中英文的页头换行、吸住后只留控件和下拉框切换；数据分析页头切换、方向键、375px 英文下拉框；标签页吸顶与显示面板位置；液态玻璃下两个新分段控件已注册为紧凑控件表面；形态表格的吸顶、右栏和表格列表回归。层叠玻璃和暗色没有单独查看；大词典下的长列表因测试词典是旧 schema 没能实测。

- 标签页的页头吸顶，搜索、列表／压缩切换、显示选项和添加标签滚动时保持可见；宽屏右侧的显示面板改为贴在页头下方 12px（原先距窗口顶边 24px）。

- 质量检查改版：页头用分段控件切换“词典 / 语料库”，各显示问题数；“在词条列表查看”和说明按钮移到问题卡片标题行的右侧，只在词典部分显示，页头因此只有切换控件，切换时不会移动。原先三组共 14 个分类页签和下方的“当前类别：…”一行删除，改为左侧分类列表（词典按“按优先度”“按检查模块”分组，语料库不分组），显示各分类数量，数量为 0 的分类仍禁用；列表贴在页头下方随滚动保持可见，工作区窄于 760px 时改为页头里的下拉框。页头吸顶。两个部分各自记住上次选的分类，切回时回到那里。问题卡片的标题改为当前分类名（原先优先度分类都叫“质量检查”）。分类不再是页签，读屏把选中项读作当前项。说明弹窗的文案改为描述左侧分类和窄屏下拉框，删去已不存在的“Glossed 例句”模块，并写明“切换筛选条件”在哪一组内切换、会跳过没有问题的分类。

- 桌面宽度下，页头有分段控件的页面（语言文档、标签、质量检查、数据分析、形态表格）固定预留页面滚动条的位置，切换到更长或更短的内容时页头控件不再左右移动。原先内容超出一屏时出现的滚动条会把整页挤窄十几像素。预留区在没有滚动条时只能用背景色平涂，渐变画不进去，所以液态玻璃的页面背景加了打底色（取渐变的中间色标，浅色 `#edf1f5`、暗色 `#10141c`），否则会露出白边；液态玻璃浅色下仍能隐约看出一条纯色窄条，经典和层叠玻璃的背景本来就是纯色，看不出来。

- 数据分析的五个顶层页从页内页签移到页头的分段控件，方向键直接切换（原先页签要再按 `Enter`）；视图窄于 480px 时改为页头下拉框，英文五段在手机宽度放不下。子页签留在页内不变，页头不吸顶。只给这两处用的页签样式和液态玻璃、层叠玻璃里对应的选择器删除，样式契约同步。

- 形态表格页的控件移进页头，结构与语言文档页一致：标题右侧依次为“结构 / 表格”分段控件、保存状态、“放弃更改”和“保存”，窄屏的“试算”“属性”或选表下拉框、撤销提示和设置父表提示在页头下方另起一行。原先标题下面另有一条通栏控制栏，底色是实色并画上下分隔线，按钮全是自绘的无边框文字（悬停出下划线），视图切换是下划线标签页，保存只是染色文字，选表下拉框被去掉了边框和底色；这些自绘样式全部删除，改用产品的分段控件、主按钮、次要按钮和默认下拉框，三套皮肤和液态玻璃光学因此都接管了它们。整个页头吸顶（原先只有控制栏吸顶，标题随内容滚走），底色是页面自身的背景，液态玻璃下与固定的页面渐变无缝衔接，不再是横切渐变的实色带；控件换行到标题下方时（约 640px 以下），标题滚走、只有控件吸顶。从页头下方经过的内容在 12px 内淡出，与词条列表的边缘渐隐一致；渐隐重画的是页面背景，静止时看不出来，为此页头与内容的间距不小于 12px，紧凑密度下内容比原先低 8px，移动端低 4px。宽屏右栏和表格列表改为吸在页头下方。“结构 / 表格”的语义从标签页改为单选组，方向键现在直接切换视图（原先只移动焦点，要再按 `Enter`），Tab 只停在当前视图上。液态玻璃把它和语言文档、标签页的分段控件一样注册为紧凑控件表面。皮肤新增 `--ui-page-background` token：经典和层叠玻璃等于 `--ui-canvas-bg`，液态玻璃为原先写在 `body` 上的页面渐变（降低透明度、不支持模糊和强制颜色模式下仍为实色），`body` 改为读取它；样式契约改为检查这个 token 里的渐变。完整检查通过。内置浏览器核对了经典浅色与液态玻璃暗色 1280×800、1280×420、1280×610（紧凑密度）的吸顶与右栏位置，700px 和 375px 中英文的换行与吸顶偏移，保存、保存期间锁定、放弃按钮状态、抽屉开关与焦点返还、设置父表时在页头按 `Esc` 退出，以及方向键切换视图；渐隐在经典浅色和液态玻璃浅色下临时放大到 48px 目视过，静止时三种宽度的间距均不小于 12px。层叠玻璃没有单独查看。

- “设置父表”中同链候选的“共用行列”标签改用各皮肤的强调色浅底，与跨链的警告色和不可选的灰色区分。删除只为它新增的 `--ui-success-badge-*` 颜色。

- 应用内的确认弹窗按 `Tab` 只在弹窗按钮间循环，不再跳到背后的页面，默认焦点统一落在确认按钮。跨链设置父表的确认原先单独加了焦点陷阱并把焦点放在“取消”，现在与其他确认一致。

- 词条详情按形态表适用的释义分组，全部释义共用的表置顶，每张表只显示一次。同组小表可跨槽位并排，空间不足时换行，超宽表在表内横向滚动。表的空白角格跟随行标题宽度。完整检查通过，无头 Edge 在临时词典核对了中英文、320px、768px、1280×610 和 1920px 的布局，以及宽表键盘横滚和手动选表顺序。

### 修复

- 形态表卡片换行后按纵横坐标准确定位插入位置。插入线与选中和试算样式独立。卡片、槽位和表头拖动时复用起拖时读取的位置，落点变化才更新标记，放回原位时保留草稿和页面。完整检查通过。无头 Edge 核对了跨行、跨槽位、行列和槽位移动，拖动中改为 320px 宽、横向滚动后的列表头落点、焦点、保存及三套皮肤明暗样式。同一落点重复触发 180 次时，形态模块序列化、卡片矩形读取和标记写入均为 0 次。

- 分配试算改写或清空选词查询时清除旧判定，查询变化和离开页面时丢弃仍在加载的详情响应。撤销删除行列会保留后来主动清空的格，并恢复其余未编辑的引用。完整检查通过，无头 Edge 核对了迟到响应、窄屏候选与抽屉的键盘操作、撤销后的焦点和保存结果。

- “新建父表”改为由新链顶接管原有行列，原表继续持有自己的模板格和逐词覆写。新父表的自有格初始为空。撤销删行列时，行列恢复到新链顶，格和引用恢复到原表。完整检查通过，无头 Edge 核对了表头、格状态和保存结果。

- 窄屏形态表格页的试算和属性抽屉中按 `Ctrl+S` 可以保存整份草稿，抽屉保持打开，输入焦点和光标位置不变。此前抽屉打开时这个快捷键被拦下，也没有提示。完整检查通过，内置浏览器在 700px 宽核对了保存、焦点和关闭抽屉后提示框归位。

- 保存形态表格途中离开页面或切换词典，会等这次保存结束：成功就离开，失败或取消删除确认就留在页面，草稿和撤销记录不变。此前保存途中仍会弹出未保存确认，选“放弃更改”后请求照样把草稿写进数据库，选“保存”还会再发一次请求。完整检查通过，内置浏览器用延迟的保存请求核对了成功后离开和失败后留下两种结果。

- 删除行列后，子表的引用被清掉、恢复继承父表的引用，若因此形成引用循环，删除不再生效，并指出出错的表和格。循环检查改为按组成环的格判断是否新出现，表里已有的环不再掩盖新环；设格、整行／整列同、设置父表、解除继承和撤销也用同一检查。删除操作消除已有的环照常允许。完整检查通过。

- 手机等设备通过局域网调试地址（普通 HTTP）访问时，新建释义、形态表、行列和解除继承不再因浏览器没有 `crypto.randomUUID()` 而报错。浏览器端的 ID 改由新的共享模块 `lib/entity-id.js` 用 `crypto.getRandomValues()` 生成，格式不变。完整检查通过。

- 语料列表和形态选表栏按实际可见空间限高。语料单栏给下方编辑区留出空间，形态选表栏在工具栏吸顶后调整上限。完整检查通过。无头 Edge 核对了宽窄屏、980px 分界、矮窗口、吸顶前后以及词条列表的原有高度。1280×610 下语料列表从 370px 增至 463px，形态选表栏在页面打开时完整可见。

- 宽屏语料浏览器取消原来 420px 的最小高度；单栏时语料列表的上限从固定 320px 改为页面打开时搜索栏下方可见空间的三分之二。（补记，随上一条提交时未写明）

### 性能

- 形态结构视图按槽位缓存覆盖关系。无头 Edge 验证了试算输入和改表名时复用缓存、修改规则时只重算所在槽位、跨槽移表时只重算来源和目标槽位。

### 安全与兼容性

- 以下随“新建父表”和“设置父表”提交，当时未写明，此处补记。
  - 解除继承不再要求先保存新子表的继承关系。草稿按表记录行列承接的已保存坐标，保存时据此迁移逐词覆写。
  - 形态保存接口新增 `coordinateMappings`：按表提交「已保存行列 ID → 提交后 ID」，附带表的 `expectedUpdatedAt`。版本不一致时返回 409 `morphology_coordinates_changed`，整次不保存。只迁移覆写时也推进表的 `updatedAt`。本次保存的时间戳不早于各映射表原版本之后 1 毫秒，保证版本前进。
  - `detachments` 的 `tableId` 可以是链内保存前已存在的表，不必是新链顶。[API 契约](docs/API_CONTRACT.md#形态分配与保存)
  - 通过接口把已保存的独立表不带映射挂到另一条链下，原先按删除原坐标上的覆写处理，现在返回 400 `invalid_morphology_inheritance`。界面没有这个操作。
- 释义文字、备注、标签和例句全为空的释义在保存和导入时去掉，不再写入数据库，也就不参与形态匹配。此前导入的空白释义会让词条详情多出一个只用词条标签的匹配上下文，完整编辑里却看不到它，保存后又被删掉。已有数据库里的空白释义在重新导入 JSON 或保存该词条后消失。完整检查通过。
- 形态保存接口删除旧的 `detachments` 字段，解除继承和跨链设置父表统一使用 `coordinateMappings`。换了链顶却没有映射的已保存表返回 400 `invalid_morphology_inheritance`。完整检查通过。[API 契约](docs/API_CONTRACT.md#形态分配与保存)

## 2026-11-21

### 新增

- 形态分配重做第二阶段：恢复形态界面。“形态表格”页分为结构视图和表格视图，共用一份草稿，切换视图不经过未保存检查。结构视图按槽位排列表卡片，标出规则、继承、覆盖与部分覆盖和当前词条数（点击进入词条列表），右栏是分配试算（输入标签或选择词条，多条释义时按“合并 / 释义 N”切换，选中一条时列出参与匹配的词条标签和释义标签，并解释每张表为什么生效或不生效；生效的表卡片加底色、左侧色条和实心标记，其余卡片变淡）和选中表的属性；工作区窄于 760px 时试算移到上方、只留输入和上下文切换，属性改用抽屉。表格视图编辑行列与格：表头和格的菜单可用 `⋯`、右键或 `Shift+F10` 打开，行列可在任意位置插入、移动、删除，格可标为不存在、设为同某格或整行／整列同，子表的格显示继承来的内容；下方的词形试算按草稿即时显示当前表算出的形式。删除行列、删除表格和覆盖已有记录的“整行同…”可撤销，撤销不影响之后的其他修改。保存会带走词条数据时弹出独立确认，列出各删除目标的词条数和示例词条。词条详情按槽位显示生效的表，释义匹配到不同的表时分栏，syncretism 的格合并显示并为读屏保留逐格的语义表；完整编辑和形态局部编辑可写每张表的备注和覆写、标出模板结果、查看并删除未生效的覆写，手动模式可添加、排序和删除表。分析页的表格统计行可直接打开对应模板。草稿操作放在共享模型 `lib/morphology-draft-model.js`，有独立检查。完整检查通过；内置浏览器验证了两个视图的主要操作、键盘菜单和选格、撤销、删除确认的取消与确认、离开检查、按释义分栏、词条编辑器的覆写保留，以及 375px、760–1000px（抽屉导航与侧栏两种状态）、1280×610、1280px（导航展开与收起）、1920px 和深色模式下的布局；拖拽排序未能在代理环境验证。[计划](docs/MORPHOLOGY_ASSIGNMENT_PLAN.md)

### 改进

- 形态分配重做第一阶段落地。形态表按释义标签在槽位内匹配，同槽位的具体规则按 elsewhere 决胜，各槽位和释义的结果合并。模板与覆写改用稳定行列 ID，支持表继承、syncretism 引用和显式不存在。解除继承时用行列映射保留逐词覆写。删除表或轴会带走词条数据时，API 先返回受影响词条和示例，确认后在同一事务中清理。搜索与分析改按表工作。结构化标签维持大小写区分。形态详情、词条形态编辑和模板编辑在第二阶段恢复。完整检查通过，无头 Edge 验证了中英文过渡提示、普通编辑保留覆写、形态搜索、按表分析跳转和形态函数的未保存检查。[计划](docs/MORPHOLOGY_ASSIGNMENT_PLAN.md) · [API 契约](docs/API_CONTRACT.md#形态分配与保存)
- 形态表格页采用贴住工作区顶边的平面控制栏，用文字切换与操作，当前视图用下划线标记。标题随主区滚动，视图切换、保存状态和撤销提示保持可见。宽屏的分配试算、表格属性和选表列表固定在控制栏下方。矮窗口默认收起判定详情。窄屏从两行控制栏打开试算、属性抽屉或选择表格，关闭抽屉时焦点返回触发控件。词形试算的隐藏表题保留在表内，避免窄屏长表撑开页面外层滚动。完整检查通过。无头 Edge 在临时词典中验证了长页贴顶、320px 与工作区 760px 阈值两侧的布局、1280×610 的右栏滚动、保存和撤销、键盘选词与关闭抽屉，以及中英文和三套皮肤的明暗布局。[计划](docs/MORPHOLOGY_ASSIGNMENT_PLAN.md)

- 液态玻璃下，形态结构视图的表卡片复用 Q1 小卡片材质，固定的分配试算和表格属性复用 Q1 内容外壳。选中描边和试算生效色条继续显示，槽位边线仍用于分组。窄屏抽屉按控件实际高度排版，长试算结果在抽屉内滚动。无头 Edge 在临时词典中核对了明暗材质、卡片状态、窄屏抽屉、减少透明度和强制高对比模式。完整检查通过。[液态玻璃规范](docs/LIQUID_GLASS_SKIN_SPEC.md#86-表面角色与正式覆盖)

- 形态表格的规则说明集中到标题旁的弹窗，涵盖条件行的匹配方式、槽位竞争与并列生效、词条数口径和形态语法。无头 Edge 核对了中英文、320px 下的布局、键盘开关以及编辑草稿时的计数显示。

- 移除形态槽位的备注字段，同步更新 SQLite schema、形态 API 和 JSON 交换格式。完整检查通过，无头 Edge 验证了槽位改名、排序和保存。

- 词条详情和词形试算将相邻的“不存在”合并，每个区域显示一个破折号。详情用警告语义底色标出直接覆写的坐标，混合区域中的其他格仍用合并底色。读屏保留逐格状态与行列表头。无头 Edge 核对了三套皮肤的明暗主题、320px 窄屏和词形试算，完整检查通过。

- 右键点击形态槽位的空白处可打开“槽位操作”菜单，上移或下移槽位。无头 Edge 核对了单表和多表槽位、菜单定位、键盘焦点和排序保存。

- 形态表格视图用下拉框切换表格后焦点留在下拉框。保存成功且没有剩余改动时，焦点移到当前视图的标签；取消删除确认或保存失败后，焦点回到保存按钮。点窄屏抽屉外部会关闭抽屉。词条详情和词形试算中供读屏使用的语义表排在视觉表之前。（补记，原随上述形态页改动提交时未写明）

- 分配试算的判定说明（包括手动选表词条的说明）收进可折叠的“判定详情”。手动展开或收起后，之后的试算刷新保持这个选择。（补记，原随上述形态页改动提交时未写明）

### 性能

- 形态投影批量复用模板解析，只求值有格记录或覆写的坐标。只调整显示顺序时更新位置。1 万词条临时压力词典预热后测三次中位数，模板保存由 421 ms 降至 315 ms，投影全量重建由 1911 ms 降至 756 ms，形态分析由 61 ms 升至 69 ms。前后投影记录数和分配总数一致。

### 安全与兼容性

- 形态模块保存的删除确认必须附带用户看到的摘要 `confirmedReferences`（总引用数和各目标的词条数）。服务端在保存事务里重算，摘要不一致时整次不执行并返回新的 409 摘要，确认期间只改了无关词条时照常保存。[API 契约](docs/API_CONTRACT.md#形态分配与保存)
- 旧形态 JSON 在导入边界转换为槽位与表，保留手动选择、休眠叠加层和覆写。旧分组的匹配优先级转为排除条件，含释义标签的词条按各释义独立匹配。用验收夹具和 1 万词条压力词典逐词比对了分配顺序和格值。旧 ID 的覆写转换使用无原型字典。坐标超出表格或指向组外表格的旧覆写（旧版不显示，缩小表格时也未必清掉）在转换时丢弃并写入转换报告的警告，不再让整本导入失败。旧形态 SQLite 数据库在写入前被识别，请用旧版导出 JSON 后导入新库。[导入规范](docs/IMPORT_EXPORT_SPEC.md#52-旧形态转换)

### 文档

- [Morphology Assignment Plan](docs/MORPHOLOGY_ASSIGNMENT_PLAN.md) 定稿，所有决定点由用户定案，正文按 `AGENTS.md` 的计划结构改写为问题、方案、设计取舍、关系、分阶段实施、验收和决定记录，删去复评章节与 D/M 待定清单。新增的设计：匹配上下文按释义生成，结果不同时详情按槽位分栏；格有规则、不存在、同某格、还没填四种状态，“不存在”覆盖普通表、子表和逐词覆写，旧数据的空格按还没填转换；syncretism 用“同某格”引用表示，在逐词覆写和继承之后解析，详情把任意连通区域合并显示，文字放在面积最大的内接矩形里；行列改用稳定 ID，表头菜单插入、移动、删除取代数字框加“应用尺寸”，删除行列造成覆写丢失时先确认；补上解除继承、改换父表的限制和删除被继承父表的 409。不做多维特征空间；多级表头记入交接文档路线图。释义标签规范、API 契约、词条增量保存草案和 `docs/README.md` 中指向旧决定点 D6 的说法随之更新。仅为设计，未实施。
- 形态分配计划把模板页的词形试算并进阶段 2：在表格编辑区输入示例词形，按草稿即时显示当前表算出的形式，渲染与详情相同（"不存在"、syncretism 合并），不应用逐词覆写；分配试算选了词条时默认填入它的词形。交接文档删去“形态模板试算词形”候选。仅为设计，未实施。
- 形态分配计划实施前复评一次，直接改正文：删除表或行列会带走词条数据（手动选择、叠加层、逐词覆写）时，改为 409 `morphology_references_in_use` 加独立确认弹窗，列出受影响的词条数和示例，确认后带 `confirmReferenceRemoval: true` 在同一事务里清除，删表和删行列共用一套流程；补上行列 ID 的唯一性校验（`invalid_morphology_shape`）、子表里 syncretism 引用的解析位置、同一张表可能出现在几栏、旧序号标签照抄为文字，以及转换在按释义匹配下的准确结果（每条释义得到旧规则对"词条标签 ∪ 该释义标签"的结果）和对应的验收项。交接文档删去已由此定案的“形态模板保存被引用拦下时的反馈”，并把形态分配重做排为下一条功能线，规则引擎排在其后。仅为设计，未实施。
- 交接文档删去“工具分工”小节：仍然有效的协作规则（复评过的设计实装方与审查方不同、有计划的任务以计划为规格、不同时改同一块文件、由完成方更新 CHANGELOG 与交接文档）移入 `AGENTS.md` 新增的“多工具协作”；任务由用户逐项分派，谁在做哪一项只写在路线图条目里。形态分配重做条目记下阶段 1 由 GPT 实装、Claude 审查，阶段 2 由 Claude 实装，都在 `main` 上进行，过渡期形态界面不可用。
- 形态分配计划改写阶段 2 的模板页界面。模板页在同一个导航目的地里分为结构视图和表格视图，共用一份草稿、切换不经过未保存检查。结构视图：槽位画成横条、同槽位的表卡片并排，覆盖关系用文字标注而不用缩进，规则只在这里编辑并提示没有词条使用的标签，右栏是分配试算，多条释义时用“合并 / 释义 N”切换并写明参与匹配的标签；标题为空的表统一显示“未命名表格”。表格视图：按槽位分组的表格列表、表格编辑和词形试算。表头与格的菜单都可用 `⋯`、右键和 `Shift+F10` 打开，行列可用 `Alt+方向键` 和拖拽手柄重排，删除有内容的行列后显示撤销提示，撤销按逆操作恢复、不影响之后的修改；子表的提示里带“编辑父表”。删除表格用同一套撤销，仍被继承的表在菜单里就不可删。模板页整页保持铺满，在右栏、表卡片、表格列表和网格上设宽度上限。设计取舍、验收和决定记录随之更新，交接文档记下开工前由 GPT 复评。仅为设计，未实施。
- 形态分配计划阶段 2 实装前复评。补齐草稿校验与两种试算的数据范围（分配试算为选中的词条读取完整详情）、子表表头保留整行／整列同、“编辑行列”跳到链顶表、已保存的空行列删除后也可撤销、撤销冲突与连续解除继承的坐标映射、取消确认与示例跳转、词条模式切换的覆写保留、释义编号，以及 syncretism 用并行语义表供读屏逐格访问。已有的独立表不再能改设父表，改为从目标父表新建子表。删除确认按用户看到的各目标词条数核对，不新增令牌。覆盖关系区分“覆盖”与“部分覆盖”。规则输入保持分隔符文本，未改动的输入框原样保留标签数组。“整行同…”“整列同…”覆盖已有记录时可撤销，撤销记录作为数据保存、只保留最近一条，已保存数据的历史记录随同步日志另行设计。设计取舍、验收和决定记录随之更新。仅为设计，未实施。[形态分配计划](docs/MORPHOLOGY_ASSIGNMENT_PLAN.md)
- 形态文档里的“合形”改用英文 syncretism，不再翻译；界面不用这个术语，表头菜单的“整行同…”“整列同…”不加分组标题。形态分配计划补上词条编辑器的未生效覆写（可查看，确认后删除）、有备注或覆写的表默认展开、覆写格标出模板结果，并把删除数据与恢复默认的措辞分开：删除写“删除”并用危险样式，恢复写“清除内容”“恢复继承”“恢复模板结果”。API 契约改正改设父表的说明：独立表改设父表时原有覆写按删除确认处理。仅为设计，未实施。

## 2026-11-20

### 文档

- 整理交接文档与 `docs/`，只留现行内容和未完成事项：交接文档的待验收条目只写未验证项与待定事项，共同缺口集中写一次。液态玻璃规范删除 LQ-1–LQ-6 的历史设计、实施记录和验收记录，光学引擎章节改为第 8 节，LQ-7 改为第 9 节。样式皮肤规范改为现行规范：去掉实施批次和迁移流水，新增“词条编辑表单结构”一节，收下去框化 U1–U3 的约定；去框化草案只剩 U4。笔记本密度草案把按日期追加的修订合进正文。应用外壳规范去掉阶段 A 验收记录。`docs/README.md` 的状态列只标文档类型。`AGENTS.md` 新增文档维护规则：待验收条目的写法、用户确认验收后当场删除、规范不留被替代的设计、计划修订直接改正文、进度只写在文首，以及开新线前先整理。
- 重写 `AGENTS.md`，分为硬约束、工作方式和文档三部分。硬约束只留跨模块、违反代价大的规则，模块细节改指向对应规范；新增“代理自己的选择”：小取值在回复里说明，方案里的选择经用户回复即定案，交接文档的“待用户决定”只收确实未定、用户会注意到且没展示过的事项。UI 验收改为按改动影响选维度，未验证项在回复里说明，交接文档只记需要真实环境确认的风险和待决定的取舍。交接文档第 3 节随之改为“待决定与待确认”，只剩一项待决定、六类风险和两项未完成的工作。[应用外壳规范](docs/APP_SHELL_SPEC.md)新增“未保存检查”一节；[SQLite 后端规范](docs/SQLITE_BACKEND_SPEC.md)补上 SQL 化判断准则和语料组内顺序；[API 契约](docs/API_CONTRACT.md)写明前端按错误码本地化。
- 审计清单 A28 标为“可能已解决，待验证后删除”：衍生词行已显示全部释义及各自词性；命中片段不带词性的剩余部分并入交接文档“搜索优化”。
- [Morphology Assignment Plan](docs/MORPHOLOGY_ASSIGNMENT_PLAN.md) 新增 3.8 表继承：不规则子类显式指定父表，只写不同的格，其余格沿链沿用；子表的格可以标为不存在；形状沿用父表。继承只决定内容，不参与分配。同时补上相应的 schema（`inherits_from`、子表形状列可空、格的 `absent`）、边界校验、写入计划、子表编辑界面和验收项，复评见 8.5：否决了代理初稿的"空格隐式回退到被覆盖的表"，因为回退目标依赖标签，而按 elsewhere 的平局规则底表实际上只能有一张。重音类型、缺项这类跨变化类的不规则留给第 3 阶段规则引擎。用户确定了显式继承和形状沿用父表，其余细节列为 M14–M21 待确认。仅为设计草案，未实施。
- 交接文档路线图记下对照 Qonlang 与 lingocon 得到的形态候选：第 3 阶段新增两条待评估的设计输入（格内按词条标签写条件、一格以另一格的结果为起点），另列两项未设计的功能候选（形态覆写对账、模板页试算词形）。

## 2026-11-19

### 改进

- 完整编辑加入紧凑密度：界面密度为紧凑时，表单沿用词条详情的紧凑内边距（28px → 16px 18px）、页头分隔和分区间距，切换查看与编辑仍不跳动。字段标签与输入框的间距 7px → 4px，页头内部间距 18px → 10px；词形输入框字号随详情标题缩小（1280 宽时 38.4px → 28px，高 60px → 48px），发音框高 50px → 42px；释义、词源说明和形态备注等多行框默认高两行，词条备注默认三行，原来分别是三行和四行，手动拖过高度的框保持原高。释义之间、形态组之间和形态表格的间距一并收紧。输入文字的字号和单行控件高度不变，舒适档不变。无头 Edge 在 1280×610 下用一个有三条释义、词源说明和形态表的词条测量：液态玻璃深色中文的表单高 2123px → 1784px，经典浅色英文 2321px（舒适）→ 1838px；1366×650 与 1280×610 结果相同。局部编辑和快速录入尚未调整。完整检查通过。 [设计草案](docs/LAPTOP_DENSITY_PLAN.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- 快速录入新增“最近创建”列表，替代原先字段上方最多 3 条的“已创建”记录。列表先列本次打开期间提交的词条，再按创建时间倒序列出词典里更早的词条，用一条分隔线分成“本次”和“更早”。数据来自现有的词条列表接口（`sort=createdDesc`），每页 50 条，滚到底时继续加载，直到全部列完；提交后新词条直接插到列表顶部，不重新请求。提交使游标失效时，下一页改为从头重读已加载的条数。每行的显示规则与词条列表相同：词形后跟词条自己的词性，下一行是全部释义，有多条时编号，多词性词条的词性写在各条释义前，超出一行截断；没有释义文字的词条只显示词形。原先每条记录后的“打开”按钮去掉了，整行就是按钮，点击后沿用原来的流程：先关闭快速录入（有草稿时弹出“保存 / 放弃更改 / 取消”），再跳到该词条。窗口宽度不小于 900px 时，浮层宽 560px → 840px，列表在字段右侧占一列，高度跟随字段，在区域内滚动，所以提交后字段不再被推下去，浮层高度也不变。更窄时列表收成底栏下的“最近创建”折叠条，默认收起，显示最新创建的词形和本次的条数，展开后在固定高度内滚动；折叠状态只在本次打开期间有效，列表也要等第一次展开才读取。读取失败时显示原因和“重试”。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- 导航底部的皮肤按钮改为“外观”菜单：按钮固定显示“外观”（英文 Appearance），图标换成调色板，读屏名称和紧凑档下的提示写明当前皮肤和界面密度。菜单分“皮肤”和“界面密度”两组，密度选项与皮肤名称对齐，菜单宽 256px → 284px。前一天只管词条卡片的密度偏好改为一个总的界面密度：自动沿用高度不超过 920px 的桌面窗口取紧凑，紧凑和舒适在任何窗口下固定使用，作用于导航宽度与内边距、页头、词条卡片和词条详情；导航项的高度仍随可用高度自适应。偏好在 `data/index.json` 中改名为 `uiDensity`，接口错误码改为 `invalid_ui_density`；卡片密度偏好尚未推送，没有兼容旧字段。样式不再按窗口高度写紧凑规则，统一按前端写入的 `body[data-density]` 生效，样式契约检查据此调整。无头 Edge 用 1 万词条的临时词典核对了 1920×1000 与 1280×610 下三种取值的导航宽度、内容起点、卡片高度、详情内边距和底部按钮布局，刷新后的保留，菜单的分组与选中状态，以及三套皮肤、中英文下菜单标签不截断。完整检查通过。 [API 契约](docs/API_CONTRACT.md) · [设计草案](docs/LAPTOP_DENSITY_PLAN.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- 词条详情去掉释义里的“释义备注”和“例句”小标题。例句由底框和 Gloss 排版区分；释义备注改为弱化色、略小字号的一段，紧跟在例句后面。详情里的“词条备注”分区标题改为“备注”，完整编辑和栏目排序设置里仍叫“词条备注”，与释义备注区分。浏览器在临时词典中核对了明暗主题下备注的颜色与字号，并截图目视了浅色主题；其余维度未查。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

## 2026-11-18

### 新增

- 皮肤菜单新增“词条卡片”一组：自动（随窗口高度）、紧凑、舒适。自动沿用紧凑档阈值，紧凑和舒适在任何窗口高度下都固定使用该样式，大屏也能一屏多看几张卡片。设置是全局界面偏好，与皮肤一样保存在 `data/index.json` 的 `uiEntryCardDensity`，经 `PUT /api/preferences` 写入，未知值返回 400 `invalid_ui_entry_card_density`。结构同时调整：前端统一算出当前密度并写在 `body` 的 `data-entry-card-density` 上，卡片的紧凑样式和列表的估算卡片高度都只看这一个属性，不再各自匹配媒体查询。仓库契约和 SQLite 生命周期检查覆盖默认值、保存与非法值；无头 Edge 用临时词典核对了三种取值在 1920×1000 与 1280×610 下的卡片高度、刷新后的保留、菜单的方向键顺序、`Esc` 关闭、中英文标签不截断，以及菜单在 610px 高的窗口里完整显示。完整检查通过。 [API 契约](docs/API_CONTRACT.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

- Gloss 样式加入独立的 `\glpreamble` 设置，可选字体、字号、粗体和斜体。语料预览、词条例句和编辑时的关联例句共用该前言样式，纯文本整条使用它并保留换行。旧词典缺少前言的字体或字号时沿用 `\gla` 对应设置，粗体和斜体默认关闭。检查脚本覆盖默认值和缺键补齐，无头 Edge 核对了旧 SQLite 设置的加载、保存和重读。 [格式规范](docs/CORPUS_LIGHTWEIGHT_PLAN.md#3-gloss-格式) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

### 改进

- 桌面窗口高度不超过 920px 时（典型是 1080p 屏开 125%／150%、1440p 屏开 150% 缩放），界面改用紧凑密度。导航栏宽 300px → 220px（英文界面 272px，放得下 "Morphology Functions" 等长标签），导航项 54px → 36px、间距 10px → 2px，底部的皮肤、明暗、语言三个按钮合成一行图标按钮，名称改由 tooltip 提供。工作区内边距 28px → 18px；词条页的词条数、词根数和语言名移到词典标题右侧同一行，标题字号缩小，页头从 96px 降到 34px。词条卡片的读音和词性与词头同行，内边距和释义字号缩小，卡片高 131px → 91px；词条详情的内边距、分区间距、词头、释义、分区标题和形态表都缩小。粗指针（触屏）下导航项和底部按钮仍保持 44px。更高的窗口尺寸与改动前相同；三套皮肤的对应尺寸改为读取共享的密度 token，词条列表的估算卡片高度随密度在 145px 与 100px 之间切换。无头 Edge 用 1 万词条的临时词典实测：1280×610 下三套皮肤的 11 个工具全部可见（此前 6 个），内容起点 124px → 64px，同屏完整卡片 3 张 → 4 张，详情区 564px → 649px；1707×840 下同屏 6 张卡片；1920×970 下各项尺寸与改动前一致。样式契约检查新增：皮肤不得直接声明密度 token、粗指针下保持 44px、`app.js` 与样式使用同一条紧凑档媒体查询。完整检查通过。 [设计草案](docs/LAPTOP_DENSITY_PLAN.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- 导航项的高度和间距不再随紧凑档阈值跳变：工具列表按导航剩下的高度分配各行，每行在 36px 到 54px 之间（液态玻璃和图标栏最高 50px），放不下才滚动；项间距随窗口高度在 2px 到 10px 之间变化（液态玻璃最多 4px）。此前窗口刚低于 920px 时导航项一下子从 54px 压到 36px，下方空出一大块。高窗口下的尺寸不变；粗指针（触屏）下各行最低 44px，手机抽屉里的导航因此从需要滚动变为 11 项都放得下。无头 Edge 实测经典皮肤在 1280×610、760、920 下分别为 42、52、54px，三套皮肤 11 项均可见。完整检查通过。 [设计草案](docs/LAPTOP_DENSITY_PLAN.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

### 修复

- 词根模式定位属于多个词根组的衍生词时改为就近：前端把视口中部所在的组下标作为 `nearGroupIndex` 传给定位端点，后端在候选组中取下标距离最近的一个，距离相同时取靠前的。此前前端取已加载组里最靠前的、衍生词已读出的组，读不到时后端取整个结果里最靠前的组，所以只要更靠前的组展开过，定位就总落到它下面。“在词条列表中定位当前词条”、保存后定位、词汇网络返回和详情页的来源／衍生词链接都走这条路径；点击某组里的衍生词卡片仍留在该组。滚动步骤去掉了“找不到目标键就滚到第一个含该词条的行”的退路，它同样会落到靠前的组。仓库契约覆盖就近选择、`preferredRootId` 优先和非法参数。 [API 契约](docs/API_CONTRACT.md)

### 文档

- 增强滚动条计划和释义标签计划已实施完毕，转为现行规范后删除：新增 [列表导航条规范](docs/LIST_NAVIGATOR_SPEC.md) 和 [释义标签规范](docs/DEFINITION_TAG_SPEC.md)，只保留仍然有效的交互、定位、显示规则和设计取舍；决定编号、实施记录和复评过程留在 Git 历史与本文件里。规范按当前代码核对过：滚动中也恢复锚点、重载窗口只缩放无缓存高度的行、标签显示顺序由登记表决定、显示偏好在标签管理的显示面板。释义标签计划原先等的 S1（自动形态按有效标签匹配）本来就是形态分配计划 D6 决定前的默认行为，改由形态分配计划和规范第 6 节记录。未实施的 1c 触屏快速拖动手柄移入交接文档。同时更新文档索引、交接文档和代码注释里的引用；去框化计划在索引里的状态改为“U4 待实施”（tint 已于 2026-11-02 定案）。本文件里较早条目指向两份旧计划的链接保持原样，需要时从 Git 历史查看。

## 2026-11-17

### 修复

- 亚克力 Lab 的大面板采用产品快速录入的布局，桌面实测与默认快速录入同为 560 × 386px。可用宽度不足时，两组预览上下排列，舞台高度随面板调整。无头 Edge 验证了直接打开、本地服务、明暗主题和五档宽度。 [皮肤规范](docs/LAYERED_GLASS_SKIN_SPEC.md#亚克力-lab)

- 亚克力 Lab 的主题选择与产品一致，默认浅色，可手动切到深色。页头改为「Acrylic Lab」。

### 改进

- 层叠玻璃的界面字体优先使用本机 Segoe UI Variable Text 和 Segoe UI，回退到项目附带的 Noto Sans，中文回退在微软雅黑前优先使用 Microsoft YaHei UI。普通按钮、左栏导航、数据分析两级页签、词条卡片副标题和词性筛选选项使用字重 400，卡片词形、标签和页面标题使用 600。Gloss 的无衬线字体使用 Noto Sans。完整检查通过。无头 Edge 核对了中英文实际字面、明暗主题、五档宽度和皮肤作用范围。 [皮肤规范](docs/LAYERED_GLASS_SKIN_SPEC.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- Gloss 的等宽选项、语料与例句正文编辑框、Markdown 源码和代码、快捷键提示共用随项目附带的 Noto Sans Mono 2.014，依次回退到 Consolas 和系统等宽字体。单份可变字体覆盖 100 到 900 字重，附 OFL 1.1 许可。完整检查通过，无头 Edge 确认 IPA 样本使用了随附字体。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- 词形、发音、IPA 工具和衬线 Gloss 使用的随附字体由 Charis SIL 6.101 升级为 Charis 7.000，采用官方常规、粗体、斜体和粗斜体 TTF 及许可。字符映射增加 213 个码位，U+1088E 改由回退字体处理。新版默认行距更紧，临时词典实测发音显示行由 39px 降至 33px，窄屏编辑框里的堆叠附标完整显示。旧服务需重启以读取新的静态字体路径。完整检查通过。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- 词条详情顶部的发音框和词性框改为底边落在词头基线上，各宽度下与词头的相对位置一致，窄屏不再下沉。词头字号改按详情区宽度在 36 到 44px 之间取值，不再随窗口宽度在 32 到 51px 间变化。发音框高度与词性框统一为 30px。浏览器不支持 `text-box` 裁切时保持原来的居中排列。无头 Edge 用临时词典核对了三套皮肤、中英文、明暗和五档宽度，以及缺少发音或词性、长词头换行、汉字词头、叠加附标和下方标签行。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- Noto Sans 2.015 改为随项目附带一份官方正体可变 TTF，覆盖 100 到 900 字重，入口只预加载一次。文件约 2.05 MB，包含原静态文件的全部码位。完整检查通过，无头 Edge 确认 600、700、800 等字重分别渲染，Gloss 的 IPA 样本使用随附字体。已运行的本地服务需要重启以读取新路径。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

## 2026-11-16

### 改进

- 没有选中词条时，词条详情区不再显示内容；原先那里是标题“还没有词条”加一个“释义”栏目和同一句话的提示卡片。空词典的提示移到词条列表，写作“还没有词条”，与搜索或筛选无结果的“没有匹配的词条”分开。词条详情加载中或加载失败时只显示一行状态，不再带“释义”栏目和“还没有词条”的提示。
- 完整编辑和局部编辑里，释义标签输入框常显，排在释义文字框左侧，640px 以下排在上方；去掉了“添加释义标签”按钮、两个框的标题和释义标签的说明文字，标签框以“标签”作占位符。局部编辑释义时焦点落在第一条释义的文字框。 [释义标签计划](docs/DEFINITION_TAG_PLAN.md)
- 精简编辑界面的文案。词条标签的说明改为“用逗号或顿号分隔。词性也写在这里。”；形态表格组“自动匹配词条标签”的分隔符说明同样缩短。例句搜索框的“检索”统一为“搜索”，词源来源提示的“链接”“建议”统一为“连接”“候选”，并写明纯文本可用逗号或顿号分隔。词条形态的说明改为“单元格留空则使用表格规则。”，没有形态组时不显示；“组标题覆盖”改为“组标题”；形态组卡片不再重复显示“自动匹配 / 手动配置”。
- 以上三项完整检查通过。浏览器在临时词典中用脚本核对了空词典、搜索无结果、加载状态、编辑保存往返和 480／768／1280／1440px 下两个框的位置；面板无法截图，没有目视。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- 词根模式的衍生词行由只显示第一条释义改为显示全部释义：与普通词条卡片用同一份释义摘要（多条时带编号，释义自身的词性跟在编号后），连成一行，超出截断。行高仍是 44px。原先第二条及以后释义和它们的词性在行里看不到。在临时 1 万条词典中用脚本核对了多释义衍生词的行内文字和行高；浏览器面板没有及时重绘，画面未目视。
- 词根模式的词条列表也改用导航条，不再显示原生滚动条（[增强滚动条计划](docs/ENHANCED_SCROLLBAR_PLAN.md)第 11 节的 2a）。这一批只有抓手：可以拖动和点轨道跳转，没有刻度和气泡，与功能结果筛选下相同。抓手按各行的估算高度定位（词根卡 145，展开的衍生行每条 44），卡片量出真实高度不会让它移动；展开或收起词根组会改变总量，抓手随之变化。拖动期间不再为经过的词根窗口和展开组发请求，指针停住 50ms 或松手后才加载当时可见的部分；此前全部展开时拖过大段列表，每个经过视口的展开组都会发一次衍生词请求。词根模式同时启用渲染后立即测高。手动展开、“全部展开”下的手动收起原来是两个集合，现在合成一张表并记下组的位置和衍生词数，窗口被淘汰后仍能算出它的权重；搜索或排序变化后，这些组在各自窗口重新加载前不计入未加载窗的估算。列表上下渐隐不再需要为原生滚动条测宽度和保留第二层遮罩，已删除。
  - 验证：估算与权重的计算是纯函数（`lib/root-group-layout.js`），Node 检查覆盖四种展开状态下“未加载窗的权重等于替换它的各行之和”和非整数权重下位置换算互逆。浏览器中用 1 万条压力词典（8,147 个词根组）：手动、全部展开、搜索三种状态下总权重与公式一致；把列表定位到未加载窗内的 13 个位置，窗口加载后读回的位置与目标相差都不到一条衍生行（未测高时 0–0.5，测高后最多 29，单位与像素相同，一条衍生行为 44）；展开一个组后把它所在的窗口淘汰再加载，总权重全程不变；用模拟指针事件连续拖动 0.4 秒期间没有请求发出，停住后才请求当前窗口，窗口加载后可见的展开组载入了衍生词；松手后抓手位移为 0。完整检查通过。未完成的验收项见交接文档。
- 词根模式的词根组和组内衍生词改为与普通模式相同的顺序：先比 `sort_key`（词形去首尾空白转小写，按码位），再比词形、词条位置和 ID；时间排序先按时间戳字符串比较，再按同样的次序。此前词根模式用 `localeCompare("zh-CN")`，带附加符号的字母与基础字母交错排列（`s` 与 `š` 各一两组轮流出现），与普通模式的顺序不一致，导航条按首字母分段时被切成许多小段（1 万条压力词典 567 段）。现在两种模式的顺序和分段一致（同一词典都是 21 段）；可见的变化是词根模式下 `č`、`š` 这类字母排到基础拉丁字母之后，与普通模式相同。用户 2026-11-16 选定。后端检查断言六种排序下词根组顺序与词条列表一致、分段相同。
- 词根模式的导航条补上分段索引（[增强滚动条计划](docs/ENHANCED_SCROLLBAR_PLAN.md)第 11 节的 2b）：指针移到导航条上时浮出按词根当前排序分段的刻度（首字母或年月日），气泡显示所在分段和组序号（如“r”和“4,989 / 8,147 组”），点刻度精确跳到该段第一个词根；不足 100 组时只有抓手和气泡。新增 `GET /root-group-overview`，返回各段的起始组下标、组数和与 `windowMetrics` 同义的四个合计；前端据此按当前展开状态把各段换算到导航条上，展开、收起或“全部展开”后刻度重新摆放，不重新请求。组序号在已加载的行上是精确的；位置落在未加载窗内时按该窗的组数均分，全部展开或搜索时是近似值。导航条组件不再假定“位置 = 条数”：气泡的序号文字、刻度提示里的数量和点刻度的落点都交给调用方。
  - 验证：分段起点换算是纯函数（`lib/root-group-layout.js` 的 `segmentStarts()`），Node 检查覆盖四种展开状态和展开记录落在分段前后的情况；后端检查断言各段首尾相接、合计等于组总数、四个合计与 `windowMetrics` 一致（未搜索、仅衍生词命中、仅词根命中）。浏览器中用 1 万条压力词典（8,147 组）：手动、全部展开、全部展开后收起一组、搜索四种状态下，分段总权重与列表总权重相等；点 14 次刻度（含未加载窗内的段），每次都落在该段第一个词根上，该行的权重起点等于刻度的起点；按创建时间排序时按日分段；按下轨道时气泡的组序号与加载后顶部词根一致（4,989）；普通模式的刻度、气泡、提示和点刻度跳转照旧；控制台无报错。完整检查通过。未完成的验收项见交接文档。
- 词条关系接口（`GET /entry-relations/:entryId`）不再返回 `rootGroup`。前端从未显示这个字段，唯一读它的地方是一条永远不会命中的兜底查找；而为了生成它，每次打开词条详情都要取词根拓扑、把所属词根组的全部成员读成摘要（组内有几百个词条时就是几百条），多来源词条还只能从几个词根里按词形挑第一个。现在关系接口只读来源和直接衍生词，不再碰词根拓扑。词源网络视图以后要画到词根层级时，再按那时的设计决定返回什么。
- 清掉剩下的旧词形排序（`localeCompare("zh-CN")`）：数据分析“词根家族”在衍生词数相同时的先后改用与词条列表相同的顺序；词根拓扑不再给各组的衍生词预先排一次没人读的序；后端的 `compareEntryValues()` 和前端无人调用的 `compareEntries()` 删除。测试里三份各自实现的参考排序合成 `scripts/root-groups-reference.js` 的 `compareEntriesInListOrder()`，改为按词条列表的实际顺序比较。完整检查通过；浏览器中确认关系接口响应、词条详情的词源栏和词汇网络照常显示，控制台无报错。
- 删除虚拟列表“滚动期间不应用新量到的高度”的旧机制：滚动后 180ms 内把高度攒起来、停下后或每 500ms 至多一次再统一修正的那套定时器和待处理队列，以及在新旧两种做法之间切换的开关。它是为拖动原生滚动条时滑块不跳而设的；词条列表的两种模式都已改用导航条并立即测高，语料列表的行高由样式固定（实测与估算同为 46px），这条路径已经不会执行。现在所有虚拟列表量到高度后都在绘制前立即应用并对准。`app.js` 减少约 180 行。完整检查通过；浏览器中用 1 万条压力词典确认普通模式和词根模式（全部展开）在定位到未加载窗、再向上滚动后，测高前后顶部是同一行、偏移不变，语料列表照常渲染和滚动，控制台无报错。真实滚轮下的手感没有验证。
- 列表在滚动中重新渲染时也恢复锚点。原先滚动后 180ms 内的重渲染（窗口或衍生词加载完成、展开收起等）不记顶部那一行，只保持滚动位置的像素值，视口上方的内容高度一变，屏幕上的内容就跟着移动；这是为拖动原生滚动条留的最后一处规则。现在任何时候重渲染都对准原来的顶部行，“滚动活跃期”的判断和 180ms 常量随之删除。用户 2026-11-16 用真实滚轮和拖动验收立即测高无顿挫后决定。浏览器中确认：词根模式下紧跟一次滚动事件展开视口上方的一个组，重渲染后顶部仍是同一行、偏移不变；两种模式的点刻度跳转照常落在目标行。完整检查通过。真实滚轮下这条路径本身没有单独验证。

### 性能

- 词典数据库改为通过内存映射读取（`PRAGMA mmap_size`，上限为 SQLite 默认最大值约 2GB）。此前连接使用 SQLite 默认的 2MB 页缓存，而搜索要扫描搜索投影表，1 万条压力词典的两张投影表合计约 28MB、10 万条约 290MB，每次搜索都把这些页面重读一遍。只改读取方式，搜索结果、SQL 和索引都不变。临时压力词典上对整次首次查询（全部八个字段，取首窗 200 条）改动前后交替各测两轮：1 万条严格搜索 `kin` 由约 270ms 降到 60ms，全字段模糊由 310–370ms 降到 153ms；10 万条严格由 3.0–3.5s 降到 0.48s，模糊由 4.9–5.4s 降到 1.8s。测量在关闭性能模式的本机上做，绝对值偏慢，未测真实词典和冷启动后第一次读盘。完整检查通过，其中包括 Windows 上删除与替换词典文件的检查。映射的内存属于操作系统文件缓存，任务管理器里服务进程的内存占用会随读过的数据增长，最多到词典文件大小，系统内存紧张时会被回收。
- 词条列表和词根模式的首窗查询在上一个尚未返回时不再立即发出：等它返回后只发最新的那个，其间输入的中间查询不发送。服务端一次只能算一个查询，以前慢搜索期间每个前缀都会排队做一次完整扫描，结果又被前端丢弃。列表状态和显示不变，只是请求的发送时机变了。浏览器中把首窗响应人为延迟 1.5 秒、以 350ms 间隔依次输入五个前缀验证：普通模式和词根模式都只发出第一个和最后一个查询，最终列表与数量是最后一个查询的结果；单次搜索和清空搜索照常。完整检查通过。未用真实的慢词典验证。

### 修复

- 词根模式下搜索时，尚未加载的窗口不再把“只有词根命中”的组的衍生词算进占位高度。搜索只自动展开有衍生词命中的组，原来的估算按全部衍生词计，占位偏高，窗口加载后整段内容会缩短。`pageInfo.windowMetrics` 每窗补了三个数（有衍生词的组数、有衍生词命中的组数、这些命中组的衍生词总数），前端按当前展开状态精确估算，同时补上每个展开组多出的 5px。后端检查覆盖仅衍生词命中和仅词根命中两种组。
- 进入词根模式或在词根模式下换查询时，首窗各行的估算高度不再被错误缩放。首窗加载时读到的“原占位高度”其实是列表上一个状态的内容高度（从普通模式切过来时是 200 条 × 145px），首窗 100 组的估算被拉伸到约两倍，量出真实高度前滚动条总长偏大。现在首窗直接用自然估算。浏览器中确认各已加载窗的缩放系数均为 1。
- 被淘汰后重新加载的窗口现在与它替换的占位等高。重载时，量过的卡片直接用缓存的真实高度，原来的缩放（占位高度 ÷ 自然估算）却作用在全部行上，把量过的行与估算的偏差又分摊了一遍，窗口比占位高出或矮一截；这个窗口在视口上方时，下面的内容会跟着移动，滚动进行中不恢复锚点，表现为列表跳一下。现在缩放只让没有缓存高度的行去补齐差额，在窗口加载后的第一次渲染时算定（`settleQueryWindowEstimateScales()`）。浏览器中用 1 万条压力词典确认：普通模式一个窗口量过 27 张卡片（合计比估算高 182.94px）、淘汰后重载，高度与占位 29182.94px 相同，按旧公式会多出约 158px；词根模式（全部展开）同样的步骤相差 0。首次加载的窗口没有缓存高度，结果与原来相同。完整检查通过。
- 按住导航条抓手停住时，后续的加载不再等到松手。指针停住 50ms 后导航条放开加载暂停，但随即又把它锁上，要等下一次移动后的停顿或松手才再放开；于是停住那一刻发出的请求能回来，回来之后才需要发的请求却被挡住。词根模式最明显：停在没加载过的位置，词根窗口加载出来了，其中展开组的衍生词要到松手才请求；普通模式下是相邻窗口的预加载被推迟。现在暂停只在指针移动期间有效，停住即结束，下一次移动再开始。用户用真实鼠标发现；浏览器中用模拟指针事件确认按住不放时窗口和展开组的衍生词都加载并渲染（按住期间暂停标志为关、5 个展开组的衍生词状态为成功）。完整检查通过。

### 实验

- 将层叠玻璃调试页和 WinUI 对照页合并为亚克力 Lab。左右独立选配方，大小面板同时显示，各组参数默认展开。拖动面板的非控件区域可同步移动另一侧同尺寸面板。「当前产品」共用生产滤镜和材质参数。完整检查通过，无头 Edge 核对了明暗主题、两种入口、拖动与五档宽度。 [皮肤规范](docs/LAYERED_GLASS_SKIN_SPEC.md#亚克力-lab)

### 文档

- 删除增强滚动条的交互原型 `scrollbar-prototype.html`，以及开发服务公开清单和 HTTP 访问检查中的对应条目。它是开发期间的临时夹具，计划约定在导航条验收后删除；用户已用真实鼠标验收产品中的导航条。完整检查通过。

## 2026-11-11

### 修复

- 放弃已有语料的更改时，输入框、预览和列表恢复到最近保存的版本。新建语料先在编辑区打开草稿，手动保存或首次自动保存时才写入词典。放弃草稿直接关闭表单。首存成功后沿用原输入框，继续保存请求期间输入的内容。完整检查通过。无头 Edge 在临时词典中核对了保存、放弃、取消、延迟首存、撤销和立即刷新。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)
- 词汇网络节点及详情、完整编辑中的衍生词卡片显示词条与各条释义的词性并集，去重后按登记表顺序显示。衍生词卡片里的长词性可以换行。完整检查通过，无头 Edge 用临时词典验证了释义级词性、重复词性、窄屏和网络悬浮卡片。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

### 改进

- 层叠玻璃在支持 SVG 背景滤镜的 Chromium 浏览器使用 WinUI Default 亚克力配方。菜单和弹窗的背景先做 30px 高斯模糊，再做亮度混合和染色，最后叠静态细噪点。可用采样面最多一层。其他支持普通背景模糊的浏览器使用原有配方，减少透明度和强制颜色使用实色。完整检查通过。无头 Edge 核对了真实浮层的明暗色块、中英文五档宽度、叠加回退和词汇网络合成耗时。 [皮肤规范](docs/LAYERED_GLASS_SKIN_SPEC.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

## 2026-11-10

### 修复

- 皮肤选择菜单里三个候选缩略图原先读取当前激活皮肤的 token，在别的皮肤下显示的颜色和材质不是它自己的（层叠玻璃缩略图还写死了十六进制色，暗色主题下也不变）。现在每个缩略图是所属皮肤明暗两套 token 作用域的成员，只读自己皮肤的值；层叠玻璃缩略图改读 token。浏览器已在浅色和暗色下依次激活三套皮肤，确认三个缩略图的边框、底色、卡片色和强调色标记在不同激活皮肤下保持一致。样式契约新增了对三个缩略图作用域的检查。
- 修正 GPT 审计列表导航条 1b 时发现的问题。① 分段概览接口从 `GET /api/dictionaries/:id/entries/overview` 改为 `GET /api/dictionaries/:id/entry-overview`：导入的词条 ID 格式不受限，ID 为 `overview` 的词条原先读不到详情，读到的是分段概览。② 刻度与悬停预览改用同一份当前几何数据：刻度原先只在刻度栏或抓手高度变化时才重排，抓手停在最小长度时卡片测高会改变比例尺而刻度不动，同一高度上气泡与点刻度可能指向不同的段，结果少时明显。现在比例尺变化也会重排，悬停和点刻度时先按当前几何重排；只在刻度栏显示时重排，滚动时不额外计算。③ 点刻度后等待窗口加载的跳转绑定发起时的查询，切换搜索、筛选或排序后作废，不再把新列表滚到同一下标的另一条词条；概览清空或导航条停用时，气泡与提示一并隐藏。④ 带搜索的概览只按命中 ID 分批读取排序键，不再读入全词典。验收：完整检查通过；`check-entry-overview.js` 新增 ID 为 `overview` 的词条，断言 `/entries/overview` 返回该词条、`/entry-overview` 返回概览；1 万条临时词典中，345 条结果的搜索（抓手为最小长度）把可见卡片高度改为 1.5 倍前后，在刻度栏上每 3px 比较刻度高亮与悬停预览，178 处均一致；点刻度后立即切换排序，新列表停在顶部、待跳转被作废；点刻度仍落在各段第一条。未用真实鼠标；刻度与预览的一致性没有拿修改前的代码做对照。
- 审计第 ⑤ 条（15 分钟时区缓存会把跨当地午夜的记录合并到同一天）不修：只有 1972 年以前、当时偏移不是整刻钟的时区（如利比里亚 UTC−0:44:30）会受影响，修正会让所有时间排序的概览变慢约 60%（1 万个正常时间戳由约 20ms 变为约 33ms）。用户于 2026-11-10 决定保留现状，限制写在 `lib/entry-overview-model.js` 的注释和审计清单“已评估、不处理”中。
- 修正 GPT 实验报告 T3.3：在导航条中部点一下、再点轨道底部，窗口加载后列表停在离底约 30px 处，看不到最后一条的下半部分。原因有两处：未加载窗口的占位行带着 12px 行间距，渲染出的高度比位置表多 12px，浏览器按渲染高度收回滚动位置；“是否停在底部”又按位置表判断，于是没认出已到底，窗口加载后按首条可见词条恢复，离底的差距留了下来。现在占位行不带行间距（占位高度本身已按条数×估算高度计入间距），到底判断改用浏览器的实际滚动高度，窗口渲染后再按到底状态对齐一次。验收：1 万条临时词典中复现原操作，加载完成后离底 0px，最后一条完整可见；占位行实际高度等于 200×145px；直接把列表滚到底、窗口加载使总高度变化后仍贴底；拖动落点与抓手位置在加载后不变；完整检查通过。用面板截图强制出帧，rAF 换成了定时器。同一报告的 T5.4（点刻度后差 0.5px）不修：稳定滚动只修正超过 0.5px 的偏差，这个差距不可见。

- 修复词条列表中键自动滚动时突然跳到上方的问题。虚拟列表复用上下占位块，避免卡片移出渲染范围并失焦时，浏览器按暂时缩短的滚动范围收回滚动位置。完整检查通过。无头 Edge 用临时词典核对了快慢上拖、下拖、接近底部、键盘焦点、分页到底和空搜索恢复，并补测了词根模式和语料列表。 [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

### 改进

- 层叠玻璃的强调色从青绿改为 Fluent 品牌蓝：浅色 `#0f6cbd`（悬浮 `#115ea3`，浅底 `#ebf3fc`），暗色 `#479ef5`（悬浮 `#62abf5`，浅底 `#0a2e4a`），取自 Fluent UI 的 brandWeb 色阶。对比度按纯色计算：浅色白字在强调色上 5.38:1，强调色在云母画布上 4.75:1；暗色深字在强调色上 6.22:1，强调色在暗色画布和内容外壳上分别为 5.70:1 和 5.14:1。经典和液态玻璃的强调色不变，仍是青绿，因此层叠玻璃现在是唯一的蓝色皮肤。尚未在浏览器里逐页检查蓝色对警告、危险和选中状态的区分。

- 三套皮肤的明暗按钮共用 160ms 柔边转场。文字与底色在同一次更新里换色，新画面从导航侧显露。转场期间暂停各控件的换色过渡，结束即恢复。减少动态或浏览器缺少转场能力时即时切换。主题偏好独立异步保存，失败时恢复原主题并提示。完整检查通过。Edge 临时实例覆盖三皮肤、中英文、五档宽度的明暗双向切换，以及延迟保存、失败回退、键盘焦点和移动抽屉。 [样式规范](docs/STYLE_SKIN_PLAN.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

- 明暗按钮恢复太阳／月亮的旋转和淡入淡出，与柔边转场共用 160ms。图标颜色随主题一次切换。Edge 临时实例核对了三套皮肤、中英文和五档宽度的双向图标过渡、减少动态和无 API 的即时降级。

- 层叠玻璃拉开常驻材质的明度差。云母画布、内容外壳和卡片逐级变亮，内容外壳加轻投影，详情分区间距由 4px 调为 8px。完整检查通过。Edge 临时词典覆盖中英文、明暗和五档宽度，并对照了同一词条在两种主题下的改前与改后画面。 [皮肤规范](docs/LAYERED_GLASS_SKIN_SPEC.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

- 词条列表表头下方的状态行改为统一结构，并显示当前结果数量。搜索时显示“N 条结果”；筛选时在筛选名称后显示“N 条”，搜索与筛选同时存在时是两者相交后的数量；词根模式显示词根组数（搜索时为“命中 N 个词根组”）。没有搜索、筛选和词根模式时不显示这一行。筛选名称放不下时截断，数量不截断。查询更新期间保留上一次的数量并变淡，新结果到达后替换。数量来自各查询已返回的结果总数，没有新增接口。只有数量、没有按钮时（单独搜索，普通模式和词根模式都是），这一行压成一行文字高并向表头靠拢，比带按钮时少占 22px。

- 词根模式的列表改版。衍生词由完整卡片改为 44px 的紧凑行：词形、词性、第一条释义，超出截断；同一组的行连成一个面板，贴在词根卡下方。搜索时，衍生词行额外显示读音和命中片段。选中的衍生词以强调色浅底标示。展开控件从词根卡下方单独的一行移到卡片右下角，并显示衍生词数量。“全部展开／全部收起”改为状态行右侧的两个图标按钮，位置固定，当前不起作用的那个不显示；搜索时两个都不显示。

- 词根模式的高度估算按新尺寸重写：词根卡与普通模式共用每张 145px 的估算，衍生词行按 44px 计。临时 1 万条词典（液态玻璃）中实测，词根卡行 143.2px，展开的词根卡行 135.2px，衍生词行 44px，面板末行 57px，与估算常量一致。

  验证范围：完整检查通过。在临时 1 万条词典中用脚本和截图检查了液态玻璃浅色、经典浅色与暗色下的词根模式列表，中英文的数量文案与展开控件的读屏标签，普通模式下搜索、筛选、搜索加筛选三种状态的数量，以及 375px 宽度下状态行和衍生词行没有横向溢出。未完成的验收项见交接文档。

- 层叠玻璃的小型浮层使用 15px 亚克力模糊，应用内弹窗和词汇网络使用 20px。底色不透明度为浅色 70%、暗色 80%，静态噪点的不透明度峰值分别为 8/255 和 4/255。叠加时只有最前方的浮层采样背景。完整检查通过。无头 Edge 临时词典覆盖中英文、明暗及五档宽度，核对了浮层叠加和实色回退。恢复暗幕后复核了明暗主题下的单层和叠加效果。控件对照页自检结果与改动前一致。 [皮肤规范](docs/LAYERED_GLASS_SKIN_SPEC.md) · [待验收项](NEXT_IMPLEMENTATION_HANDOFF.md)

### 实验

- 将层叠玻璃材质调试页和 WinUI 对照页移到项目根目录。调试页可独立拖动并调整大小面板，对照页把产品配方和 WinUI 应用内画刷的网页近似放在同一背景上。两页复用仓库的字体和图片，可直接打开，也可从本地服务访问。 [打开方式](README.md)

## 2026-11-09

### 新增

- 增强滚动条第 1b 批：词条列表导航条加上分段索引。指针移到导航条上或拖动时，刻度栏浮在卡片右侧，按当前排序列出分段：词形排序为首字母，时间排序按时间跨度自动分日、月或年（在本地时区切分，没有日期或无法识别的归入“无日期”）。刻度放不下时相邻小段合并成“a–c”，刻度栏宽度随最宽的标签变化；整条刻度栏按刻度分块，点块内任意位置都会跳到该段第一条，等所在窗口加载完再对准，并避开上下渐隐区。拖动时左侧气泡显示目标位置的段名和序号；指针沿轨道移动、未拖动时，气泡预览点下去会跳到哪里（触屏不触发）。结果少于 100 条时只有气泡，没有刻度。功能结果与质量结果筛选下只显示滑块。新增 `GET /api/dictionaries/:id/entries/overview`（契约见 API 契约“列表概览”）和 `lib/entry-overview-model.js`，概览在指针第一次移进导航条时才请求，并按查询缓存；新增 `scripts/check-entry-overview.js`，`check-list-navigator.js` 补充刻度布局检查。验收：完整检查通过；1 万条临时词典中用模拟事件验证了悬停时请求概览（21 段）、悬停预览、点 r、m、x 三个刻度各自落在该段第一条且距顶部 20–26px、拖动气泡、按创建时间排序的分段与切换排序后旧概览隐藏；截图目视经典浅色与液态玻璃深色 1280px 下的刻度栏和气泡。未用真实鼠标；层叠玻璃、英文界面和窄屏抽屉未目视；测试词典的创建时间全部相同，多月份与“无日期”段只由检查脚本覆盖；功能结果筛选只读了代码。
- 增强滚动条 S12：导航条接管的词条列表在量到卡片真实高度后立即修正位置，不再等滚动停下 180ms。原先的延迟是为了拖动原生滚动条时滑块不乱动；导航条按结果下标定位，不需要它，而它会让鼠标滚轮往上滚到还没量过高度的卡片时，列表内容上下闪动（浏览器自带的滚动锚定和停下后的手动对准各补偿一次）。现在修正在 ResizeObserver 回调里完成，也就是排版之后、绘制之前，按修正前的位置表记下的那一条对准回去，并对该列表关闭浏览器滚动锚定（`overflow-anchor: none`），避免重复补偿。语料列表和词根模式仍用原生滚动条，保留原来的延迟修正。验收：完整检查通过；1 万条临时词典中跳到中段未量过的区域，逐步往上滚 11 步、每步截图触发测量，参照卡片每步都正好下移 40px（误差 0.4px 以内）；词根模式切换后退回延迟修正并恢复浏览器锚定，切回后恢复；“定位当前词条”仍避开上下渐隐区。浏览器面板不绘制时 ResizeObserver 只在截图时触发，连续滚动下的旧闪动没有在产品中复现作对照（原型中已复现）；未用真实鼠标滚轮和触控板。

- 增强滚动条第 1a 批：词条列表普通模式（含搜索和筛选）用自定义导航条取代原生滚动条（`lib/list-navigator.js`，计划见 [增强滚动条计划](docs/ENHANCED_SCROLLBAR_PLAN.md)）。导航条按结果下标而不是像素定位：未加载的窗口按条数等分，卡片量出真实高度后抓手不再跳动，拖动松手后列表也不跳。抓手平时是 3px 细线，指针移上去或拖动时变宽到 14px 并显示轨道，最小长度 32px；点轨道空白处按比例跳过去，并可接着拖动；指针停在导航条上时滚轮照常滚动列表。拖动经过的窗口不加载，指针停住 50ms 或松手后才请求（原型阶段定为 120ms，用户试用后改为 50ms）。列表“正在更新”时导航条随列表变淡。导航条设为 `aria-hidden`、不占 Tab 停靠点，与原生滚动条相同；键盘和触屏滚动仍由列表自身处理。词根模式暂时保留原生滚动条。分段索引、刻度和气泡属于第 1b 批，尚未实装。新增 `scripts/check-list-navigator.js`，检查下标与滚动位置互为反函数、未加载窗口的插值和边界。验收：完整检查通过；1 万条临时词典中用模拟指针事件验证了拖动（移动中 0 个请求，停住后 3 个，松手后抓手偏移 0.03px）、快速点击轨道顶部、中部、底部、滚轮转发、搜索与无结果、词根模式切换（原生滚动条恢复）和“正在更新”变淡；三套皮肤明暗下读取了抓手颜色，液态玻璃 mail 布局下截图确认位置；1440、1024、768、480、320px（后三者在列表抽屉中）均无横向溢出。未用真实鼠标、触控板和触屏；悬停变宽的过渡动画在不绘制的浏览器面板中没有播放，只确认了起止宽度；读屏未测；英文界面无新增文案。

### 改进

- 词条列表普通模式（含搜索和各种筛选）改为统一估算未测高的卡片高度（每张 145px），删除按卡片类别分别估算的 `ENTRY_CARD_HEIGHT_ESTIMATES` 与 `estimateEntryCardHeight()` 及其辅助函数。导航条按结果下标定位、S12 在绘制前修正高度之后，分类估算已没有可见收益，反而让拖到未加载窗口时的落点差几条：占位块按条目均匀分布换算位置，窗口加载后卡片却按类别估算排开。统一估算下，加载后的页内分布与占位块完全一致，落点就是目标那一条。窗口加载时仍按原占位高度缩放整页，被淘汰后重新加载的窗口保持原来测得的高度。词根模式另有一组固定估算，不受影响。验收：完整检查通过；`check-list-navigator.js` 新增断言，窗口从占位块换成统一估算的卡片后，任意滚动位置对应的结果下标不变；1 万条临时词典中拖到三个未加载的位置，停住加载后松手，视口顶部都在目标那一条之内（与目标下标相差 0.15–0.81 条），松手后抓手移动 0.001–0.019px。未用真实鼠标。
- 词条列表上下边缘加 20px 渐隐，三套皮肤统一：卡片在边缘逐渐变透明、露出后面的背景，不再被硬切。只在该边外还有内容时出现（顶部静止时没有，滚到底时没有），出现和消失有 140ms 过渡（减少动态下关闭）。渐隐用遮罩实现，不采样背景；导航条不受影响，词根模式的原生滚动条按测得的宽度留在遮罩外。键盘选中或跳转到词条时，词条停在离边缘 20px 处，不落进渐隐区。验收：测试实例（1 万词条）中液态玻璃浅色下普通模式与词根模式的渐隐状态、滚动条留白和键盘定位符合预期，截图确认上下两端的卡片淡出；未看经典和层叠玻璃、暗色、窄屏，过渡动画没有播放过，长列表滚动的帧耗时没测。
- 语料库：新词典默认关闭自动保存，改为手动保存；已有词典的设置里都存有这个值，保持不变，只有不含这个字段的旧 JSON（2026-06-24 之前导出）导入后会变成手动保存。语料列表里正在编辑的那一行随输入在下一帧显示草稿的名称和内容（无名称时取 `\gla` 等），不再等自动保存的 700ms 防抖和保存往返；列表重渲染时仍显示草稿，放弃更改后恢复原名。只改这一行的内容，不重建整个列表，行高不变。验收：临时实例中用脚本确认输入后约 20ms 列表名称更新且尚未保存、整表重渲染后保持、放弃后恢复，以及通过接口新建的词典 `corpusAutoSave` 为 `false`；完整检查通过。未用真实键盘输入，未做视觉检查。
- 语料内容框和释义里“写新例句”的文本框随内容自动增高：语料内容框 7 到 18 行，写新例句框从原来的最小高度到 10 行，两者都不超过窗口高度的 60%（除非低于最小值），超过后在框内滚动；宽度变化时重新计算，打开已有长内容时直接按内容高度显示。增高时保持外层滚动位置，不影响撤销历史和自动保存；这两个框不再能手动拖动高度。验收：临时实例中用脚本确认语料内容框 7 行最小、10 行时撑高、30 行时停在 18 行并在框内滚动、删短后恢复，视口矮时上限降到 60% 且外层滚动位置不跳，320px 下打开长内容直接按内容高度显示；写新例句框 92px 起、10 行封顶、卡片重绘后保持；经典皮肤浅色 1024px 截图确认显示。浏览器面板不绘制，宽度变化后的重新计算（依赖 `ResizeObserver`）未能实测；未用真实键盘输入，未检查深色主题和其他皮肤。
- 液态玻璃词条列表工具栏（Mail 布局）重新排布。第一行只有搜索框，撑满列表宽度，搜索设置移进搜索框尾部（有搜索词时清空按钮在它左边）。第二行改为平的列表表头，不再是玻璃胶囊：左边是排序文字按钮，直接显示当前排序（如“词形 · A → Z”，过长时截断，完整说法在 tooltip 里；320px 视口的抽屉里去掉排序图标），右边依次是筛选、词根模式和新建三个图标。新建前有一条细分隔线，从描边按钮改为带强调色浅底的“+”（去掉边框和凸起阴影，是表头里唯一默认带底的按钮），点击、Shift 点击和 tooltip 不变。“全部展开／全部收起”移出工具栏，和筛选状态共用表头下方一行：词根模式与筛选互斥，有筛选时显示筛选状态，处于词根模式时显示带图标和文字的展开／收起，不在词根模式时隐藏。词根模式按钮仍常驻原位，有筛选时禁用。原先七个图标挤在一条胶囊里，约 380px 以下视口会把新建单独挤到第二行；现在 320px 抽屉里也只有一行。工具栏的玻璃表面 `.entry-mail-tools-surface` 及其引擎注册删除；液态玻璃引擎新增平面控件区 `FLAT_CONTROL_SCOPE`（`.entry-mail-tools`），表头里的按钮不注册逐控件光学；控件对照页的“玻璃工具栏”一节改用搜索胶囊作外壳。经典和层叠玻璃不变。同日试过“五个图标、前四个靠左”和“三段等宽文字按钮”两种方案，由用户比较后选定现方案；新建按钮原先放在搜索框右边，是 44px 的圆形描边按钮，用户觉得太抢眼，改为现在的位置和样式。验收：完整检查通过；临时实例中 1440、1024px 与 768、480、320px（抽屉）工具栏都是一行、无横向溢出，360px 及以上排序标签不截断，320px 下中文“词形 · A → Z”完整显示，英文排序和中文时间排序会截断；截图看了暗色中文 360px、浅色中英文 320px；表头四个按钮都未注册光学，新建按钮边框透明、无阴影（后改为强调色浅底，这一版未在浏览器检查，由用户目视确认），点击打开快速录入、Esc 关闭；应用筛选后筛选按钮显示强调色、词根模式禁用；三套皮肤来回切换后节点按原顺序复原、弹层回到原位；对照页玻璃一节的表面就绪、内部 64 个按钮均未单独注册。未看：浅色中文与暗色英文截图，真实鼠标、键盘、触屏，减少透明度与强制高对比。
- 经典和层叠玻璃也改用液态玻璃的两行词条列表布局，旧布局删除。三套皮肤现在结构相同：第一行是搜索框（搜索设置在框内），第二行是列表表头（左边排序文字，右边筛选、词根模式和新建），展开／收起与筛选状态共用下方一行；列表最窄从 220px 改为 240px（最宽仍是 340px），词条卡片最小高度从 126px 改为 104px、内边距从 14px 改为 12px，释义从一行改为最多两行。搜索框内和表头上的按钮在三套皮肤里都是平面按钮（静止时无底、无边框、无凸起阴影）；圆角改由 `--entry-toolbar-radius` 决定，经典和层叠玻璃用普通控件圆角，液态玻璃保持胶囊形。工具栏改为 `index.html` 中的静态结构，三个弹层直接写在 `body` 下；`lib/entry-workspace-layout.js` 改名为 `lib/entry-toolbar-menus.js`，只负责弹层定位和搜索清空按钮，不再按皮肤移动节点；删除 `data-entry-layout` 属性、旧布局样式（`.filter-row` 网格、40px 搜索设置按钮、绝对定位的弹层等）和 app.js 中的布局分支。清空按钮的读屏名称改用 `clearSearch` 文案。验收：完整检查通过；临时实例中三套皮肤在 1440、1100px 与 768、480、320px（抽屉）下工具栏都是一行、无横向溢出，搜索框、表头按钮、卡片的计算尺寸三套一致（只有圆角不同）；截图看了经典暗色与浅色、层叠玻璃浅色与暗色 820px，层叠玻璃暗色英文 320px；经典和层叠玻璃下三个弹层都能打开并定位在触发器下方，外部点击和 Esc 关闭，应用筛选后词根模式禁用、筛选状态占用下方一行，词根模式下显示展开／收起，清空按钮正常，键盘顺序为搜索框、搜索设置、排序、筛选、词根模式、新建；液态玻璃下表头按钮仍不注册光学；控件对照页的搜索框样本三套皮肤都按新样式显示。未看：经典英文与液态玻璃的截图（液态玻璃只核对了计算样式），真实鼠标、键盘、触屏，减少透明度与强制高对比。
- 词条列表表头的排序文字改用短说法，英文时间排序不再被截断：按钮上显示“Edited · Newest”“Created · Oldest”这类，完整的“Last edited · Newest first”留在 tooltip、读屏标签和排序菜单里；中文短说法与原文相同。新增 `sortKeyUpdatedShort`、`sortNewestFirstShort`、`sortOldestFirstShort` 文案。去掉排序图标的宽度门槛从 320px 视口扩到 360px，并在这些宽度把排序按钮左右内边距从 10px 缩到 6px。原先桌面宽度下英文“Last edited”两种和“Created · Newest first”超出约 2–19px。验收：临时实例经典皮肤中，英文六种排序在 1440px 与 480、360px（抽屉）下都完整显示，中文六种在 360px 下完整显示；320px 下英文全部、中文时间排序仍会截断（完整说法在 tooltip 里）；排序菜单仍显示完整说法。未看其他皮肤（结构与尺寸相同），未用真实鼠标查看 tooltip。
- 词条列表上下边缘的渐隐从 20px 缩短到 12px。换成两行布局后表头是平的，卡片也变矮了，20px 的淡出段显得过长。键盘选中或跳转时词条离边缘的距离读同一个变量，也随之变为 12px。验收：临时实例 300 词条词典中经典暗色 860px 截图确认上下两端的淡出段；过渡动画与其他皮肤未单独看。
- 删除桌面端的词条列表收起功能：词典名旁的“⌄”开关、列表收起时出现的“+”，以及对应的运行期状态、文案和样式。这个功能不记忆状态，搜索或筛选出结果时又会自动展开，实际很少能保持收起；“⌄”开关还容易被误认成切换词典的下拉菜单。导航栏仍可收起，移动端的列表抽屉不变，`Ctrl` + `K` 照常跳到搜索框。验收：完整检查通过；临时实例中 1100px 下标题行只剩词典名，列表与详情并排，从设置页按 `Ctrl` + `K` 回到词条页并聚焦搜索框；900px 下列表与详情并排、无横向溢出；360px 下列表抽屉能打开和关闭。未用真实键盘鼠标。
- 层叠玻璃改用 Fluent 材质。画布、导航和移动顶栏使用随主题变化的实色云母，内容外壳与详情卡片用明度和细边分层。控件与小卡片采用 4px 圆角，外壳与浮层采用 8px。导航、词条和语料当前项加 3px 青绿标记，暗色实底按钮使用深色文字。临时浮层采用单层亚克力，下层弹窗使用实色。移除环境渐变、外壳反射和指针光场。完整检查通过。Edge 临时词典覆盖中英文、明暗和五档宽度，检查了叠加弹窗、辅助模式和 2 万词条滚动。控件对照页的层叠玻璃两种主题均无未达标项。材质边界与待验收项见 [皮肤规范](docs/LAYERED_GLASS_SKIN_SPEC.md) 和 [实施交接](NEXT_IMPLEMENTATION_HANDOFF.md)。

### 修复

- 导航条刻度栏的点击范围改为与这一段在轨道上的实际范围一致：从本段起点到下一个刻度的起点，标签放在块的中间；最后一块延伸到栏底，矮于 20px 时并入上一组（如“š–ə”），其余各块由合并规则保证至少 20px。原先每块上下延伸到与相邻刻度的中点，而刻度标在段的起点，所以点击范围整体偏上半段，点在某个标签上方一点会跳到这一段，悬停预览却显示上一段。验收：检查脚本断言各块的上下边界换算回结果下标正好是段的起止、末尾过短的块并入上一组且各块不矮于 20px；1 万条临时词典中在 m 块上下边界内外各 1px 处悬停，刻度栏高亮的段与悬停预览的段名一致（m／l、m／n）。原型同步修改。未用真实鼠标。
- 语料列表的行改为固定高度，虚拟列表的估算值与实际一致：条目 44px、分组标题 32px（各加 2px 行间距，估算值为 46px 和 34px）。原先三种行共用 44px 估算，实际条目为 46px、分组标题 34px，未加载的占位行只有 42px，加载后变成 46px；条目标签的音标字体行高为 `normal`，字体未加载或回退时条目会矮到 42px。语料列表仍用原生滚动条，滚动期间延迟修正高度，估算不准时往上滚到没量过的区域、或一页语料在视口上方加载完成，停下后列表会跳动。分组标题不存在未加载状态：语料页先读完全部分组概览才渲染列表。验收：临时实例中经典、层叠玻璃、液态玻璃下条目、分组标题和占位行的实测行高分别为 46、34、46px，与虚拟列表各行的位置步长一致；把音标字体改为不存在的字体后仍为这些高度；截图确认外观不变。测试词典只有 11 条，列表无法滚动，修正前的跳动没有实际观察到。
- “保存 / 放弃更改 / 取消”弹窗打开时按 `Ctrl` + `S`（`Cmd` + `S`），现在等同点“保存”：保存后关闭弹窗，并继续原来的切换、跳转或关闭。之前快捷键会绕过弹窗直接提交底下的表单，弹窗留在原处，原操作也停着。所有离开确认（词条完整编辑与局部编辑、快速录入、词典管理、其他设置、自动 IPA、形态功能与形态表、语言文档、语料库）共用这一个弹窗，一并修复。删除等普通确认弹窗里按这个快捷键不做任何事，不再保存底下的表单。验收：临时实例中用脚本派发按键事件，确认其他设置离开时按快捷键会保存并切到目标页，快速录入关闭时按快捷键会保存词条并关闭，普通确认弹窗保持打开；词条编辑切换走同一分支，但测试数据设为直接放弃，未单独实测。未用真实键盘。

### 性能

- 新增 `scripts/benchmark-corpus.js`：在临时目录生成压力词典并补到指定数量的分组 Gloss 语料（`--corpus 10000,100000`），测服务端的分组概览、窗口读取、搜索、保存和新建，以及保存后重建的词条查询与语料质量；结束后删除临时目录，不读写已有数据。1 万词条下的测量结果：1 万条语料时语料读写都在约 11ms 内；10 万条时搜索约 105ms、2 万条大组末页约 32ms、保存后首次打开语料质量约 550–730ms，保存始终约 3ms。另在浏览器面板中测了前端：10 万条时整表重渲染约 88ms，1 万条时约 7ms。编辑语料后回到词条页，只有词条页开着搜索时多等约 250ms，与语料规模无关。结论和暂缓的优化写在交接文档的“语料独立版本号”和“语料大数据量”两条。机器负载会让服务端数字波动到约两倍。
- 语料的连接数改用同一段 SQL：列表窗口原先每页把全部释义连接按条目分组统计一遍再拼接，单条读取用的是按条目的子查询，现在两处共用后者，按 `idx_definition_examples_item` 只数本页条目。返回内容不变。基准（1 万词条，4065 条带连接的语料）中小分组第一页从约 2.4ms 降到约 0.6ms，大分组深页不变（耗时在分组内排序）。完整检查通过。

### 文档

- 新增 [增强滚动条计划](docs/ENHANCED_SCROLLBAR_PLAN.md)（设计草案，未实施）：词条列表用自定义导航条取代原生滚动条，按条目下标定位，索引只跟随当前排序，不做位置标记，第一期不含词根模式。接续 2026-07-06 交接中的“增强型滚动条／词典地图”设想，推翻其中“左偏首字母、右偏日期”的双索引。计划已做独立复评，复评修正了松手后的对齐方式和词根模式的滚动条，补上了功能结果与质量结果筛选、时间分段时区和无日期段，并拆成两批。SQLite 后端规范第 11 节的对应暂缓项改为指向该计划；交接路线图新增该计划和“自定义字母表排序”两项。新增交互原型 `scrollbar-prototype.html`（开发夹具，加入静态服务公开清单，1b 验收后删除），用产品样式和模拟数据重现分窗加载；试用后定下的视觉和手感项记为计划的 D6–D13。原型中发现现行虚拟列表滚动期间延迟修正卡片高度会让向上滚动时列表闪动，改为渲染后立即测量并对准的方案记为待确认项，产品中未验证。

## 2026-11-08

### 新增

- 轻量语料库计划第 2 阶段：语料库改为一句一条，释义的例句改为连接语料。语料从整块 JSON 拆成 `corpus_items` 表，连接存于 `definition_examples`，删除 `definitions.example` 列和语料模块；语料块、语料层、父级关系、属性继承、语料标签和完整性面板全部删除。语料页改为左侧可折叠分组的列表、右侧单条详情：列表按窗口从服务端读取，搜索使用词典的搜索规范化；详情有渲染预览、可选的名称和分组、内容和连接它的释义（可打开词条）；新建的语料加入当前语料的分组；单条自动保存不重建输入框。释义编辑里的例句区列出连接的语料（可解除连接或打开语料），检索框为空时按 Tab 填入词形并检索，也可以写新例句，保存词条时建成未分组语料。删除被连接的语料先确认并列出受影响的释义，再一并解除连接。质量检查的 Gloss 规则从词条移到新的“语料库”子页，覆盖所有语料，同一句话只报告一次，并新增“无法完整解析”；词条质量去掉 Glossed 例句模块和对应筛选。语料的“卡片”和“单元名称”两个渲染设置合并为“语料内容”，新词典默认与词条例句相同。新增语料 API（分组概览、窗口、单条读写、连接列表），`autosave` 改为保存正在编辑的单条语料；新增 `scripts/check-corpus.js`。验收：完整检查通过；临时实例中用脚本点击走通了语料的列表、分组折叠、搜索、新建、编辑自动保存、改分组、删除和带连接删除，词条例句的显示、Tab 检索、连接、写新例句与保存，从词条跳到语料，以及质量页语料库子页；检查了经典皮肤中英文、浅色与深色和 320、1440px。未用真实键鼠；浏览器面板拿不到焦点，焦点保持只确认了保存后输入框未被替换。

### 安全与兼容性

- 第 2 阶段改动了 SQLite schema，不转换已有词典：旧数据库仍能打开，但旧例句和语料不再显示，需要用旧版本导出 JSON 后重新导入。导入时旧例句转成未分组语料并连接（相同文本不合并）；旧语料块转成分组，单元保留 ID 和顺序，层名、发言人、模态、备注、标签和属性转成 `%` 注释行，被多处链接的单元保留首处并记入导入报告；运行期不再转换字面 `\n`，改由导入转换。审计 R06、R11 与 A18 随之关闭。

### 改进

- 精简无词典时的提示文案。10 个页面的无词典面板原先都是小字标签“尚未创建词典”、标题“先创建一个词典”加一句说明，现在只留标题“还没有词典”（No dictionaries yet）和“打开词典管理”按钮。删掉的说明句要么讲显示条件，要么讲内容会存进当前词典，要么介绍功能；编辑页那句还提到“切换词典”，但没有词典时根本无从切换（有任一词典时会自动选中第一个）。词典管理的空列表原先也复用这句“进入词典管理……”，现在只写“还没有词典”。语言文档预览为空时原先显示“语言文档会保存到当前词典文件中”，现在改为“还没有文档内容”。编辑页顶栏在无词典或后端未连接时本来就隐藏，删掉了往里写文字的两段分支。验收：在空数据的临时实例中逐页检查了中英文案，确认没有未翻译的键名漏出；截图看了中文浅色和英文深色下的编辑页与词典管理页，320px 下无横向溢出。浏览器面板只有部分画面刷新，320px 截图没有反映已切换的页面；液态玻璃和层叠玻璃皮肤未检查，没有用真实键鼠。
- Liquid Glass Lab 选择产品外观时，等级切到产品实际使用的一档：导航、抽屉、工具栏胶囊和紧凑控件为 Q2，内容外壳、浮层、弹窗等纯 CSS 表面为 Q1，之后仍可手动切到 Q3。删除“动态光学”图层开关（它在三个等级下作用不同，与等级按钮重叠），图层开关剩 tint、边框、阴影三个。背景滤镜从等级里拆出：外观里新增“背景模糊”和“背景饱和度”，Q1 和 Q2 都用，Q3 改用折射组的光学内模糊和饱和度，与产品一致（原先 Q1 借用光学内模糊、Q2 没有背景滤镜）；选产品外观时读取该表面计算后的产品滤镜，例如移动抽屉 3px、浮层 5.5px、弹窗 7px，桌面导航（产品以 `none !important` 去掉了它的模糊）、内容外壳、工具栏和紧凑控件为无。工具栏和紧凑控件引擎角色的光学内模糊默认值从 3px 和 1px 改为 0，与它们没有背景滤镜一致，Q2 与 Q3 只差折射；Q3 目前只在 Lab 使用，产品画面不变。验收：测试实例中各外观的等级、滤镜与状态行均符合预期，手动切到 Q3 改用折射滤镜，回到 Neutral Lab 恢复原值，无控制台错误；浏览器面板没有绘制，未目视。
- 液态玻璃词条卡片与排序卡片的 Q1 锐利亮边从 0.5 调弱到 0.35（`--liquid-glass-edge-card`，浅色与暗色各一处），大面板保持 0.5。未在真实窗口目视。
- 轻量语料库计划第 1 阶段：Gloss 改由 `lib/gloss-model.js` 中的同一个解析器读取，词条例句、语料单元渲染和质量检查共用，取代原先前后端两份规则不同的解析。层标记可写作 `\a`、`\b`、`\c`、`\glft`；`//` 不再必需，但可以把多层写在同一行；`\ex`、`\begingl` 等 ExPex 外壳会被忽略；花括号把多个词组成一个对齐项，`{}` 是空项；`%` 开头的行是注释。新增行内格式 `\textbf`、`\textit`、`\textsc`、`\textnormal`（也认 `{\sc …}`），对所有层有效，`\textnormal` 可清除整行的粗体和斜体。原先遇到非 Gloss 行，语料单元显示“渲染错误”、词条例句忽略该行；现在两处都按原文显示，并说明原因（未识别的命令、重复的层、无层标记的行），内容不会丢失。删除 `\glb` 的 small caps 设置：它会把整行所有小写字母都变成小型大写，改为用 `\textsc{}` 手动标记；开过的词典失去该效果，不自动转换。字面 `\n` 仍会转成换行，但后面紧跟字母时（如 `\nogloss`）保持原样。对齐的长 Gloss 改为按列自动折行，原先超宽时只能在卡片内横向滚动：每个对齐项是一列，列内叠放各层，宽度不够时整列换到下一行，同一个词的几层不会拆开；各层行高固定，行内小型大写和空项不会让相邻列错位；屏幕阅读器读到的是按层逐行的隐藏文字。新增 `scripts/check-gloss-model.js`。验收：完整检查通过；临时实例中用脚本点击检查了经典皮肤的中英文、浅色与深色和 320px 设置页，并在 320、480、768、1024、1440px 下测量长 Gloss 的折行、同层对齐和页面溢出，未用真实键鼠，液态玻璃和层叠玻璃皮肤未检查。
- 液态玻璃中语料库搜索框接入工具栏角色（Q2），结构与标签管理页搜索框相同：输入框透明，下面垫一层装饰表面；语料详情面板改为内容外壳（Q1），与词条详情一致。语料页不存在的 `#corpusModeControl` 从关系角色选择器和皮肤规则中删除。
- 删除被释义连接的语料时，先读取连接再确认，确认后直接带 `unlink=true` 删除。原先先发一次普通删除，服务端返回 409 后才确认，浏览器控制台因此总会留下一条 409 错误；服务端的 409 仍保留，只用来拦截确认期间新加的连接。
- 词条搜索框的默认文案从列出可搜字段改为“搜索词条”（Search entries），因为可搜索的字段可以在设置里配置。
- 语料列表中“连接的释义数”改为带链接图标的强调色小胶囊，与分组标题右侧灰色的语料数区分（原先两者都是同样的灰色数字）。
- 语料搜索框旁的“新建语料”文字按钮改为 40×40 的加号图标按钮，与词条列表的新建按钮同一写法，名称改由应用内 tooltip 显示；英文名称从“New Item”改为“New corpus item”。验收：临时实例中按钮与搜索框同高对齐，tooltip 与中英文名称正确，液态玻璃深色下为强调色描边，320px 下无横向溢出；未用真实键鼠。
- 验收：完整检查通过；语料链接胶囊在经典、层叠玻璃、液态玻璃的浅色与深色下读取了计算颜色，均为强调色字配浅强调底、分组数仍为灰色，并放大截图目视了经典浅色与深色；临时实例中液态玻璃浅色 1440px 下用计算样式确认语料搜索表面为 toolbar 角色、底色与标签页搜索表面相同、输入框透明，详情面板的底色和阴影与词条详情相同，并截图目视；带连接删除只发出一次 `DELETE …?unlink=true` 并返回 200。未检查深色、层叠玻璃、窄屏和英文界面；未用真实键鼠。
- Gloss 改按 ExPex 的方式分层：只用层标记和 `//` 分层，换行等同空格。原先换行总是结束一层，从 LaTeX 贴来的折行 Gloss（ExPex 的正规写法）会被判为“无层标记的行”，整条按原文显示；现在一层可以跨行，续行接在当前层后。`\gla`、`\glb`、`\glc`、`\glft`、`\ft` 在行中也能识别，`\a`、`\b`、`\c` 只在行首或 `//` 之后识别，以免与 LaTeX 重音 `\b o`、`\c c` 混淆。第一个层标记之前的文字和 `\glpreamble`（原先报“无法识别的命令”）作为前言显示在 Gloss 上方，用 `\gla` 的字体和字号；有前言时语料列表的标题用前言。`\gla` 新增 ExPex 的三种特殊项：`+` 另起一行，`@` 让两项之间不留间距（两列合成一组，折行时一起移动），`\nogloss{…}` 下方留空；三者都不占下层的位置，对齐计数也不算 `\nogloss` 项。原先它们是普通项，粘贴现成的 ExPex 代码会让后面的注释静默错位。层外以命令开头的段落（如 `\lingset{…}`、`\pex`）改为跳过，不再让整条按原文显示，改由质量检查新增的低级别“未识别的命令”（`gloss_unknown_command`）报告；仍按原文显示的只剩 `//` 结束一层后多出的文字和重复的层，提示中带行号。语料 issue 新增 `severity` 字段，语料问题列表按它显示 medium 或 low。重复的 `\glb`、`\glc` 在 ExPex 中合法，但仍按问题处理，因为当前每层只有一个位置。
- 语料库页标题旁新增 i 按钮，弹出语料格式说明：层与别名、前言、分层与换行、对齐项与特殊项、行内格式、会被忽略的内容和会被报告的问题，附示例代码。
- 验收：完整检查通过；`check-gloss-model.js` 新增跨行、同一行不写 `//`、前言、特殊项、层外命令和多余文字的用例。临时实例中经典皮肤 1440px 下截图确认前言、`+` 换行、跨行的层和 `@`、`\nogloss` 的列；格式说明在中英文、浅色与深色和 320px 下检查（窄屏时示例代码在框内横向滚动，弹窗不溢出）；质量接口返回的低级别提示与中文标题正确。词条例句只用渲染函数检查了输出结构，没有在页面上连接例句目视；液态玻璃和层叠玻璃未检查；未用真实键鼠。
- 删除 Gloss 的渲染对象和对齐设置，贯彻“有什么就渲染什么”：语料页和词条例句都按同一套规则显示前言、按项对齐的 `\gla`／`\glb`／`\glc` 和自由翻译，缺的部分不显示，多层始终对齐。设置页的“语料内容”“词条例句”两组渲染对象输入框、两个对齐开关和说明文字一并删除，只保留各层的字体、字号、粗体和斜体，这一区的标题从“渲染”改为“Gloss 样式”（Gloss Styles）；随之删除“语料渲染错误”（原先渲染对象写错或必需的层缺失时显示）。原先渲染对象留空时内容按原文显示、不识别 Gloss，现在总是识别。设置模型去掉 `corpusRenderPattern`、`corpusGlossAlign`、`entryExampleRenderPattern`、`entryExampleGlossAlign`，JSON 导入时连同更早版本的同类字段一并丢弃；已有 SQLite 词典的设置里可能还留着这几个字段，不再被读取，重新导入后消失。验收：完整检查通过；临时实例中用渲染函数检查了只有 `\ft`、只有 `\gla`（含 `+`、`@`）、`\gla` 加 `\glc`、完整五部分、纯文本和词条例句的输出，设置页截图确认渲染区只剩各层样式，改一项样式保存后再改回，保存与未保存检测正常。未检查英文界面、深色、窄屏和其他皮肤下的设置页；未用真实键鼠。

### 修复

- 同一行写多层而不加 `//` 时（如 `\gla a b \glb x y`），后面的层标记被当成 `\gla` 的词，`\glb` 和 `\ft` 为空，且没有任何提示；现在按层标记分开。同日第 1 阶段条目所写的“`//` 不再必需，但可以把多层写在同一行”与当时的实现不符：当时同一行写多层必须用 `//` 分隔。

## 2026-11-05

### 改进

- Liquid Glass Lab 与控件对照页整理：控件对照页“材质角色表面”一节新增工具栏胶囊和七种紧凑控件的尺寸夹具，按钮统一写“示例文字”，七种配方因此宽高相同（液态玻璃下均为 86×38px）；Lab 外观新增 Toolbar capsule。选择工具栏胶囊或紧凑控件时，共享几何取夹具的宽高和圆角并锁定（超椭圆指数回到 2），光学参数仍可调；其他产品表面换成按产品宽度估计的典型尺寸（超出舞台时缩小）和产品圆角，之后仍可调整。选择产品外观时，光学预设只在当前不是 Custom 时自动切换。删除“完整合成”等四个快捷对照按钮和“恢复预设参数”按钮（重新选择预设即恢复），预设说明改为如实列出它填写的参数（含 Neutral Lab 的中性 tint，不含光源角度和强度）。Lab 舞台的示例文字统一为中文“示例文字”（原先混用 Preview text、Sample 和示例按钮），按表面尺寸分为面板大字、单行、按钮和不显示四档，面板字号改按表面而非视口计算，单行和按钮档使用产品夹具的字体；舞台工具栏新增“示例文字”开关。窗口宽度 ≥ 1360px 或 681–980px 时参数栏分两列。外观里的 tint 滑条改为“tint 不透明度”，选产品外观时也能用：显示产品底色的不透明度，拖动只改不透明度、保留产品颜色，换外观时回到产品值。动态光学、tint、边框、阴影四个图层开关从小复选框改为 2×2 的整块切换块，整块可点，开启时强调色描边并打勾。光学质量的 Q3／Q2／Q1 从下拉框改为三段按钮，结构仿照产品的分段控件，颜色沿用 Lab 风格，支持方向键。舞台工具栏还新增放大镜（2×／4×／8×，点击或拖动舞台空白处移动，镜片停留原处便于边调边看），镜片内是背景和玻璃表面的放大副本，CSS 边缘保持锐利，烘焙高光图插值放大。验收：测试实例中七种紧凑控件和工具栏胶囊的联动、锁定、Custom 保留、典型尺寸收缩、四档文字切换和文字开关均符合预期，320／480／768／1024／1440px 下无横向溢出，1440 与 768px 为两列；对照页夹具在液态玻璃下烘焙高光就绪；无控制台错误。浏览器面板没有绘制，未截图目视。

## 2026-11-02

### 改进

- 删除全局超椭圆外形：几何模块、引擎和 Lab 都不再支持整张表面的 Lamé 轮廓。它是法线图 PNG 的唯一用途，所以 Q3 也不再编码法线图，只保留法线原始字节供改光源时重新烘焙；`createFilter` 改为只接收位移图。Liquid Glass Lab 面板重排为共享表面几何（默认展开）、光学质量、外观、光学参数预设、光源、烘焙高光、折射；预设和“恢复预设参数”按钮移到三组光学参数上方，光源强度和贴图上限归入烘焙高光组；超椭圆指数默认改为 2，与产品一致，说明文字注明指数 4 对应 CSS 的 `corner-shape: squircle`；宽度和高度下限从 180／80px 降到 24px，按钮尺寸时隐藏示例文字并去掉内边距。选择产品外观会联动：导航和抽屉切到 Continuous 预设，紧凑控件切到 Relationship 预设并取夹具的宽高和圆角，纯 CSS 表面关闭“动态光学”层。删除几乎看不出差别的“正式前景色”图层开关，卡片小字不再写 Neutral，并重写外观说明（补上 Q2、去掉做不到的调整建议）。验收：测试实例中 Lab 面板顺序正确，选 Navigation 切到 Continuous 并保留动态光学，选 Focus display 关闭动态光学，选 accent／outline 切到 Relationship，舞台变为 86×38px、圆角 8px；无控制台错误。

- 液态玻璃引擎只保留真正会注册的角色：删除只登记不注册的 focus、floating、modal、micro 四个角色及其光学默认值，Lab 舞台的诊断默认值单独保留；表面清单去掉恒为真的 `sampleBackdrop` 和 `registration` 字段。continuous 拆出 `toolbar` 角色，覆盖词条列表搜索框、工具栏和标签页搜索框的背景，参数暂与 continuous 相同，可以单独调整。就绪规则只列 continuous、toolbar、relationship。原来借用移动顶栏变量的胶囊底色和阴影改为 `--liquid-glass-toolbar-surface-tint` 与 `--liquid-glass-toolbar-shadow`；液态玻璃的 `--material-mobile-bar-*` 改为直接表达顶栏没有外壳（透明、无阴影、无模糊），辅助模式和不支持模糊时只把胶囊改成实色，顶栏保持透明。Lab：预设只剩 Continuous（默认）、Toolbar、Relationship，Continuous 的中性 tint 改为导航的 0.38／0.48；滑杆分为“光源”“烘焙高光（Q2 及以上）”和“折射（仅 Q3）”三组，光源角度注明同时影响 Q1 边缘，中性 tint 移到外观对照下；探针不再给内容层夹具写光学角色和状态，直接读取产品样式。样式契约改为检查这些表面不会成为引擎表面，不再检查已删除的登记字段；浮层与弹窗的 CSS 模糊不再和引擎参数对照，只保留导航抽屉与 continuous 的对照。

- Liquid Glass Lab 的“外观来源”和“正式外观角色”合并为一个“外观”下拉框：Neutral Lab 是第一项（默认），其余为产品表面角色和紧凑控件配方；以 `file://` 打开时产品选项整组停用。Lab 的光源滑杆现在同时改写产品探针里的 `--liquid-glass-light-x/y`，产品角色的 CSS 边缘会和烘焙高光一起转向，拖动时就地重读样式，不会闪回中性外观。验收：测试实例中选 Focus display 时边缘偏移为 (0.65px, 1.01px)，光源转到 0° 后变为 (−1.2px, 0)，探针变量为 (1, 0)；切回 Neutral Lab 正常。

- 液态玻璃新增 Q1 CSS 伪玻璃边缘，并统一光源来源。亮边（第一层锐利内阴影）的不透明度按用户要求定为 0.50，大面板和卡片相同。皮肤定义 `--liquid-glass-light-x`／`--liquid-glass-light-y`（左上方），内容外壳、浮层、弹窗、富 tooltip 的外阴影前加三层内阴影边缘，词条卡片和排序卡片加两层较弱的边缘，偏移都按光源变量计算；紧凑控件的阴影不变，不和烘焙高光叠加。引擎启动时从同两个变量读取光源，不再只用代码常量。强制高对比下边缘随阴影一起关闭。引擎表面在 Q1 时暂不加边缘，原因见交接文档。验收：测试实例计算样式确认暗色、浅色下详情外壳与词条卡片都有边缘，紧凑控件没有，经典皮肤不受影响，引擎光源为皮肤值；`check-liquid-glass-geometry.js` 新增读取光源变量的检查，样式契约检查边缘与引擎共用同两个变量。画面效果还没在真实窗口目视。

- 液态玻璃旧等级名称统一改为新的 Q0–Q3：Lab 的产品质量下拉框改为 Q3 折射、Q2 烘焙高光、Q1 无高光三档，并修正 Q2 下的状态显示；控件对照页的“Q1 外壳／Q3 外壳”改名为“内容外壳／玻璃工具栏”；几何模块的 `q3Eligible` 改名为 `rimEligible`（安全 bezel 是否够 4px，同时决定能否烘焙高光）；液态玻璃规范的现行段落按新等级改写，旧实施记录加注说明，样式皮肤计划里指代光学表面的“Q3”改为“光学表面”。另修复一处缺口：浏览器不支持背景模糊时，窄屏导航抽屉此前仍用半透明底色、没有模糊，现在改为实色。验收：测试实例中 Lab 三档分别为 `q3`（1 个 SVG 滤镜）、`q2`（无滤镜）、`q1`（无高光），控件对照页分区与夹具正常、无控制台错误；不支持背景模糊的路径没有实测。

- 液态玻璃的画质等级重新定义为 Q0 辅助实色、Q1 无高光、Q2 烘焙高光、Q3 烘焙高光加折射（可选色散）；产品停在 Q2，Lab 默认 Q3。模糊不再属于等级，由各表面自己的 `--liquid-glass-surface-filter` 决定（原 `--liquid-glass-surface-q1-filter` 和三个 `--liquid-glass-q1-*-filter` 同步更名）。能力检测不再要求 `blur()` 背景滤镜和 canvas：辅助模式为 Q0，关闭折射为 Q2，开启折射时支持 URL 背景滤镜才是 Q3、否则 Q2；单个表面贴图失败仍落到 Q1。画高光的样式规则移出 URL `@supports`，只有折射滤镜规则留在里面，所以不支持 URL 背景滤镜的浏览器（如 Firefox）现在也会显示烘焙高光，但这一点没有在 Firefox 中验证。Q2 的 Worker 只生成并编码高光图，跳过折射查找表和位移图，法线/边缘图停用但代码保留给 Q3。测量：Node 中逐像素生成加烘焙快约 17–25%（导航 3.29→2.74 ms，工具栏 3.10→2.52 ms，按钮 0.68→0.56 ms）；测试实例中 Worker 往返（含 PNG 编码）导航约 7.6–10.2 ms 降到 3.7–5.4 ms，面板计时仅供参考。测试实例确认 Q2 下 7 个可见表面都有高光、没有 SVG 滤镜，缓存资源都不含位移图和法线数据；`check-liquid-glass-geometry.js` 新增等级、只生成高光的贴图与资源检查。

- 液态玻璃产品界面不再使用折射，只保留边缘高光。引擎新增 `refraction: false` 选项，应用和控件对照页都这样创建引擎：Q3 表面仍会烘焙高光，但不再生成 SVG 位移滤镜，背景滤镜改用各自的 Q1 值。词条列表搜索栏与工具栏、标签页搜索框、窄屏顶栏按钮和全部紧凑控件不再使用 `backdrop-filter`，它们背后只有页面渐变或静态面板。两个窄屏抽屉改为同样的 `blur(3px) saturate(1.06)`：导航抽屉去掉折射，词条列表抽屉新增模糊（辅助模式下关闭）。Lab 仍使用完整折射。验收：`check-liquid-glass-geometry.js` 新增只烘焙高光的资源检查；测试实例 11 个页面的 79 个 Q3 表面都已就绪、有高光、没有 `url()` 滤镜，滤镜宿主中没有 SVG 滤镜；375px 下两个抽屉为 `blur(3px)`，抽屉内的两条胶囊和顶栏按钮为 `none`，排序菜单仍挂在 `body` 下。帧耗时没有测量，未检查项见交接文档。

- 液态玻璃的内容外壳（词条详情、完整编辑和工具页卡片）去掉背景模糊，只留半透明底色、边框和阴影。这些面板背后只有页面渐变，模糊看不出效果，反而让渐变出现色带；用户在真实窗口对比后确认去掉更好。弹窗和浮层的模糊不变，经典和层叠玻璃不变。验收：测试实例 11 个页面的 19 个外壳滤镜都为 `none`。
- 液态玻璃窄屏顶栏去掉胶囊外壳：改为通栏，没有底色、阴影和模糊，只留一条底部细分隔线。顶栏背后本来就没有内容经过，外壳和按钮的边框叠成了框中框。顶栏不再是光学表面，栏内三个按钮改按紧凑控件注册，获得自己的折射和高光。Lab 删除对应的 Mobile bar 预设。验收：测试实例中液态玻璃明暗 375px 截图目视，三个按钮都进入 Q3，320／480／768px 无横向溢出，经典皮肤的顶栏不变。未检查项见交接文档。

### 修复

- 信息弹窗和快速录入打开时，滚轮仍会滚动背后的页面；关闭后焦点回到打开前的按钮，按钮不在视野内时页面会被拉回去，比如在 IPA 页点第一个 info 键后滚动，关闭时跳回页顶。恢复焦点时不再滚动页面。验收：真实点击、滚轮和按键下，信息弹窗用 `Esc` 和关闭按钮关闭后滚动位置都保持不变，焦点回到 info 键；快速录入的 `Esc` 路径同样正常，因测试词典的词条页不够长，验证时临时撑高了页面。
- 液态玻璃下悬浮词条分区等普通局部重绘时，桌面导航上又出现方框边缘（2026-10-18 只处理了弹窗遮罩打开的情况）。退回普通模糊、去掉折射保留高光都不能消除，现在宽度 800px 及以上时导航不再使用 `backdrop-filter`：桌面导航背后只有页面渐变，滤镜本来几乎不起作用。半透明底色和高光保留，导航会少 1.06 倍饱和度，窄屏抽屉和移动顶栏不变。用户在真实窗口确认方框不再出现；未检查项见交接文档。用户另做了对照：导航只保留折射（模糊设为 0）时方框不出现，加回模糊后又出现，所以触发条件是模糊，不是折射。

### 文档

- 新增 `docs/CORPUS_LIGHTWEIGHT_PLAN.md`：田野调查需求已不存在，语料库改为缩成一句一条的轻量结构，释义可以直接连接语料 ID。计划取代并删除 `docs/EXAMPLE_CORPUS_LINK_PLAN.md`、`docs/CORPUS_WORKSPACE_PLAN.md`，交接和各专题文档的引用同步更新。功能尚未实施。
- 液态玻璃 tint 方向定案（规范 13.19）：继续用静态中性叠色，放弃明暗压缩；大面板定位为磨砂面板；tint 在视觉定稿时按表面调整数值，视觉定稿和去框化 U4 不再等它。不提供照片背景选项，从搁置清单删除，交接文档里依赖照片背景的未验收项一并清理。Apple 材质的观察记录移入 `docs/archive/LIQUID_GLASS_RESEARCH.md`。

## 2026-11-01

### 新增

- 新增快捷键：
  - `Ctrl`/`Cmd` + `K` 聚焦词条搜索框并全选，在文本框里也能用。在其他页面时先走未保存检查再回到词条页，词条列表收起时自动展开，窄屏打开列表抽屉。
  - `Ctrl`/`Cmd` + `E` 编辑当前词条，只在词条页、焦点不在文本框时生效。
  - 完整编辑中按 `Esc` 取消：没有改动时直接退出，有未保存改动时总是弹出“保存 / 放弃更改 / 取消”，不跟随词典的页面切换设置，和局部编辑一致。焦点在搜索框等表单以外的控件时，`Esc` 保持原有行为。
  - 焦点在完整编辑或局部编辑表单内时，`Ctrl`/`Cmd` + `Enter` 保存，和快速录入的提交一致。这个键在文本框里原本没有动作；焦点在表单内的按钮上时，也从打开快速录入改为保存。
  - 文本框以外按 `?` 打开快捷键一览，内容与界面语言一致。
- 这些快捷键在确认弹窗、信息弹窗、快速录入和词汇网络打开时都不触发。
- 词条列表、列表收起时和移动顶栏的“+”支持 `Shift` + 点击：默认点击打开快速录入，`Shift` + 点击在完整编辑器中新建，键盘的 `Shift` + `Enter` 同样有效。
- 其他设置的“编辑词条”新增词典级设置“新建按钮默认打开”（`settings.newEntryButtonAction`，`quick` 或 `full`，默认 `quick`）：选“完整编辑”后交换普通点击和 `Shift` + 点击的行为，提示文字和无障碍名称随之交换。`Ctrl`/`Cmd` + `Enter` 和 `Ctrl`/`Cmd` + `Shift` + `Enter` 不受影响。

### 改进

- 信息弹窗关闭后，焦点回到打开之前的位置。
- README 的快捷键一节改为只列常用项，完整列表以应用内一览为准。
- 验收：`node scripts/check-all.js` 通过，`check-editor-saves.js` 新增完整编辑 `Esc` 的五条路径（无改动、取消、放弃、保存、保存失败）。真实按键验证了桌面宽度下的各快捷键；窄屏的 `Ctrl`/`Cmd` + `K` 只用了模拟事件。新建按钮设置的默认值、保留和非法值回退由 `check-dictionary-data-model.js` 覆盖，保存后刷新仍然生效已在浏览器确认。未验证项见交接文档。
- 键盘焦点环由正文墨色改为文本框聚焦用的强调色（规范见 [Style Skin Plan](docs/STYLE_SKIN_PLAN.md) 第 2 节“焦点”）。宽度和偏移不变；三套皮肤的 `--ui-focus` 改为 `var(--ui-field-focus)`，危险和警告控件用同一种颜色；对比度由约 15:1 降到纯色背景下的 4.4–11:1。浅色主题的 `--ui-field-focus` 由强调色悬浮色改为强调色，因为悬浮色的 2px 细线看起来接近黑色，文本框的聚焦边框和光晕随之变亮；暗色不变。样式契约新增：`--ui-focus` 在三套皮肤的明暗主题下都必须指向 `--ui-field-focus`。验收：对照页自检三套皮肤 × 明暗没有焦点项不达标，焦点环最低 4.37；真实按键在经典暗色下确认搜索框、按钮和词条卡片；对照页目视了经典与液态玻璃浅色、液态玻璃暗色的按钮，以及层叠玻璃明暗的文本框。未检查项见交接文档。
- 导航内的焦点环也改用强调色：新增 `--material-navigation-focus`，经典和层叠玻璃的导航在两种主题下都是深色，取 `#65c7b8`；液态玻璃的导航跟随主题，引用 `--ui-focus`。原先取导航文字色，液态玻璃浅色下接近黑色。

## 2026-10-31

### 改进

- 标签页的显示面板把分组标题做成明显的分区：标题加深加粗，分组之间加分隔线，“筛选菜单”和“显示原始标签”这类标题与选项不再看起来像断开的一句话。“输入”组改名为“标签输入”，其中的选项简化为“分隔符”。
- 工作页页头的“当前词典”改为显示词典名称，切换和改名时同步更新；没有词典时不显示。
- IPA 页去掉分区上的灰色小标题，分区只保留映射规则、音节规则、重音规则、IPA 虚拟键盘和 IPA 沙盒的标题；“默认重音位置”改为输入框标题，说明移到框下；虚拟键盘去掉“键盘符号”标签和新词典默认值的说明。
- “自动 IPA 标注”页改名为“IPA”，英文同样写作 IPA，和导航里其他以对象命名的页面一致；提示句里写作“IPA 设置”，编辑器的“自动 IPA”按钮不变。
- IPA 虚拟键盘的设置从“其他设置”移到 IPA 页，和重音规则并排，宽屏一行两列，窄屏自动换行。`PUT /settings/ipa` 新增可选的 `ipaKeyboard`，键盘和 IPA 规则在同一事务里保存，字段位置不变，不用迁移数据。
- 自动 IPA 的映射改为最左最长匹配：从词形左侧开始优先使用输入最长的规则；输入相同时，带前后条件的规则优先；都带条件时才按列表顺序。`c` 排在 `ch` 前面、上下文规则排在无条件规则后面这类顺序错误不再让规则失效。短规则靠排序压过长规则的写法不再成立，要改写成更长的输入。用新旧算法对比 3 本有规则的词典共 201 条词条（只读），结果没有变化。
- Charis SIL 不再设在单行文本框的通用类上，改为直接设在编辑器的发音框、自动 IPA 页的输入框和沙盒输出、键盘符号设置上，这样复用同一个类的其他输入框不会被牵连。
- 映射规则的说明从页面移进标题旁的 info 弹窗，并写明前后条件支持正则表达式，以及 `ˈ` 在输出末尾、输出没有元音和输出只有 `ˈ` 时的落点。
- 映射规则按输入建查找表，每份设置只规范化和建表一次，批量生成不再逐条扫描规则：合成数据下 200 条规则、4 万个词从约 174ms 降到约 40ms。
- 词形和 IPA 的主要显示位置改用随项目附带的 Charis SIL：详情、编辑框、IPA 输入框、沙盒输出和虚拟键盘都读同一个 `--font-phonetic` 变量，Gloss 的衬线选项也一起更换。原来的 Georgia 没有 `ə` 和大部分音标，一个词里会混入 Times New Roman，默认的旧式数字也让 `tze5` 这类标调词高低不齐。
- 界面字体改用随项目附带的 Noto Sans，去掉 Inter。Inter 从未随项目提供，一旦系统装了它就会优先生效，却缺 `ɕ`、`ʑ` 和多个附加符，也不连写调字母；Noto Sans 对 119 个常用音标、调字母和组合符全覆盖，两段和三段调都能连写，词条列表、悬浮卡片、词汇网络和分析页不用单独设字体。中文继续走微软雅黑等系统字体。
- 新增 `--font-ui` 变量统一界面字体，IPA 输入框的占位符继续用界面字体，中文提示不会跟着变成衬线体。Noto Sans 的两个字形预加载，减少首次显示时的字体替换。
- 验收：`node scripts/check-all.js` 通过；Charis SIL 和 Noto Sans 都能加载，词形、发音、IPA 输入框、沙盒和键盘的计算字体都是 Charis SIL，Gloss 衬线选项的计算字体也是；带叠加附加符的词形在编辑框内没有被裁切。11 个页面在液态玻璃英文暗色 320／768px、经典中文浅色 1024px、层叠玻璃英文暗色 480px 下无横向溢出；Charis 还查过液态玻璃和层叠玻璃的 320／480／768／1024／1440px。未做全部皮肤、语言和宽度的组合，未看真实 Gloss 渲染和真实悬停的悬浮卡片，也没有用大词典滚动验证虚拟列表。
- 拖动排序统一显示方式（[Style Skin Plan](docs/STYLE_SKIN_PLAN.md)）：工具导航、词条分区、IPA 规则、形态表格和表格组不再在拖动时实时移动卡片，改用和标签、来源相同的插入线，放下时才移动；被拖的卡片统一变为半透明，去掉虚线框，来源的插入线也改为 2px。五处合用一个函数，拖动中不再重复读取位置和改动页面。
- 验收：`node scripts/check-all.js` 通过；用模拟拖动事件走真实处理函数，确认五处的排序、放下与保存状态，表格不能跨组，IPA 沙盒在放下后才刷新；三套皮肤明暗主题下的插入线颜色和半透明按计算样式核对，320／480／768／1024／1440px 无横向溢出。浏览器面板未绘制，没有看过画面，未做真实鼠标拖动。
- 其他设置的"词条栏目排序"和"工具导航排序"下方各加"恢复默认顺序"按钮。点击只改表单，按"保存并应用"后生效；已是默认顺序时按钮禁用。验收：模拟点击和拖动确认保存路径、未保存检测和按钮状态，中英文标签、三套皮肤明暗主题的禁用样式已核对，320／480／768／1024／1440px 无横向溢出；未看过实际画面。
- 工具导航、词条栏目、IPA 规则、形态表格和表格组可用 `Alt`+`↑`／`↓` 排序：聚焦排序卡片或拖动把手后按键，每次移动一位，焦点留在原处。排序卡片因此成为 Tab 停靠点，形态表的把手新增 tooltip，把手提示和两处设置的说明文字写明了快捷键。验收：`node scripts/check-all.js` 通过；工具导航、IPA 规则、形态表格和表格组用真实按键确认移动、焦点保留、未保存检测和 IPA 沙盒刷新，表格到组尾不跨组，文本框内按键不触发排序，真实 Tab 能显示形态表把手的 tooltip；词条栏目与工具导航同一路径，未单独按键。480px 下连续移动不被顶部栏遮挡。浏览器面板未绘制，未看过焦点环画面，未用读屏验证。

### 修复

- 撤回同日对映射输出末尾 `ˈ` 的元音锚定。按元音、无元音和只有 `ˈ` 分情况处理太复杂，现在 `ˈ` 永远标它后面那个字符所在的音节，这个字符可以不属于这条规则；后面没有字符时标最后一个音节。
- 自动 IPA 的前后条件里，`a|b` 的每个分支都紧贴规则位置；以前只有一个分支受约束，另一个分支会在词里任意位置命中（审计 A10 第 1 点）。现有 3 本有规则的词典没有带条件的规则，结果不变。
- 快速录入的输入框恢复界面字体。它们复用单行文本框的类，上一次换字体时被一起改成了衬线体。
- 映射输出末尾的 `ˈ` 不再跟着下一个字符跑到后一音节：`taˈ` 在 `kaXka` 和 `kaXkka` 里都标在这条规则自己的元音所在音节，不受后面辅音数量和音节簇配置影响。`ˈ` 在输出其他位置的写法不变。
- 上述五处取消拖动（按 `Esc` 或拖到列表外松手）时，顺序不再停留在拖动经过的位置。
- 导入字符串形式的元音音位时，有空格、逗号或顿号就按分隔符拆开，`"a e ai"` 里的 `ai` 不再被拆成两个元音。没有重新保存过 IPA 设置的词典导出后仍是字符串，以前导出再导入会丢掉多字符元音；没有分隔符的 `"aeiou"` 仍逐字符拆开。

### 安全与兼容性

- 旧 JSON 的元音字段如果写了分隔符，导入结果会和旧版运行时不同：旧版逐字符读取，分隔符没有含义，所以 `"a e ai"` 在旧版是 `a`、`e`、`i`，现在是 `a`、`e`、`ai`；`"aeiou y"` 现在是 `aeiou` 和 `y` 两项。
- 新增四个 Charis SIL 6.101 字形文件和许可文本，放在 `assets/fonts/charis-sil/`。文件保持官方 TTF 原样：OFL 把格式转换也算作修改版，而 Charis 和 SIL 是保留字体名，所以不转 WOFF2、不裁剪字符集。
- 新增 Noto Sans Regular 和 Bold 的官方未 hinting TTF 及许可文本，放在 `assets/fonts/noto-sans/`。静态服务新增 `.ttf` 类型和这些路径，更新后要重启服务。Gloss 无衬线选项的斜体没有专用字形，由浏览器合成。两款字体的版权和许可记录在 `THIRD_PARTY_NOTICES.md`。

## 2026-10-30

### 新增

- 标签管理（[Tag Manager Specification](docs/TAG_MANAGER_SPEC.md)）：导航新增"标签 / Tags"，用一张有序的登记表管理词典的全部标签，每次改动立即保存，不进入未保存检查。
  - 登记表分词性区和普通区，词性区永远在前，放进词性区的标签就是词性。可拖动或用 `Alt` + `↑`／`↓` 调整顺序，跨区即改变是否为词性；更多菜单提供移到顶部、移到底部、设为词性／移出词性和删除，触屏用它移动。
  - 每行可改显示名、切换红色强调，并显示使用数；点击使用数跳到按该标签筛选的词条列表。未被词条使用的标签显示为灰色，有词条使用的标签不能删除。与其他标签显示相同时行内提示，点击定位到对方行。
  - 词条里出现的新标签保存时自动登记到普通区末尾，登记后除手动删除外不会消失。
  - "其他设置"的"词条标签"小节整节移到本页的"显示"面板（1024px 以下收进"显示选项"），改动立即保存。
  - 分析页的标签与词性行、质量检查的"近似标签""标签过长""标签显示相同"都可跳到本页并高亮相关行。
- 标签管理新增压缩视图（[规范第 6 节](docs/TAG_MANAGER_SPEC.md)）：顶栏的图标切换在列表和压缩之间，标签多时只看原始值，一行多个，随宽度换行，拖动排序。单击或右键打开更多菜单，键盘用方向键走标签、`Alt` + 方向键移动、`Enter` 打开菜单。视图选择不保存，刷新后回到列表。
- 标签管理的列表视图也可在行上右键打开更多菜单，⋯ 按钮保留；显示名输入框仍是浏览器自己的菜单。菜单按 `Esc` 关闭后焦点回到打开它的控件，菜单里移动后焦点落在该标签上。
- 验收：`node scripts/check-all.js` 通过。浏览器面板未绘制，键盘、拖放、右键和菜单用模拟事件在临时数据实例（4174，74 个标签）上走查，布局用计算样式量过液态玻璃中文浅色 320／480／768／1024／1440px 和三套皮肤英文暗色 1024px，无横向溢出。未目视，未用真实鼠标和键盘，未验证项见交接文档。
- 质量检查新增"标签显示相同"（`display_label_conflict`，低）：登记表中显示文本相同的每组标签报一条全局问题，含未使用的标签。
- 分析页词性分布列出已登记但没有词条使用的词性。
- 验收：新增 `scripts/check-tag-registry.js`（写入路径的登记、四种操作及错误码、外键与主键、搜索记录局部更新、失效范围、导出再导入、旧格式转换、移动请求），`node scripts/check-all.js` 通过。临时数据实例（4174）中用真实键盘、输入和模拟拖放事件走查了增删改、移动、搜索、跳转和显示面板；检查了中英文、明暗、三套皮肤和 320／480／768／1024／1440px 无横向溢出；2000 个标签时页面重建约 43ms、搜索约 26ms、一次移动往返约 180ms。未验证项见交接文档。

### 改进

- 标签顺序只由登记表决定：词条列表、详情、悬浮卡片、编辑框、筛选菜单的词性、分析页的组合和 JSON 导出统一按登记表排序，不再有未列出标签按存储顺序显示的情况。词性永远排在其他标签之前；有效标签不再按"词条标签在前"排列。
- 标签在词条和释义中改为集合，不存储顺序；调整登记表顺序不改写任何词条。取消"整理标签顺序"批处理和设置保存后的整理询问。
- 词性判断、显示名、红色强调和排序都改读登记表，不再分散在四项设置里各按各的规则匹配：旧排序忽略大小写，而词性和红色强调区分大小写；现在一律按字符比较。筛选菜单的词性按登记表顺序排列，不再按字母排序。
- `tag_too_long` 从每个词条每次出现各报一条，改为每个标签报一条全局问题。
- 修改显示名只更新该标签的搜索记录，不再重建整个词条搜索投影。
- 液态玻璃（实验）：新增语义角色"内容外壳"（`data-surface="content-shell"`，`--material-content-shell-*`）。词条详情、完整编辑，以及标签管理、其他设置、自动 IPA、形态函数、形态表格、数据分析和质量检查的卡片都用它，统一为 Q1 磨砂材质；经典和层叠玻璃外观不变，词条详情在三套皮肤的浅色和深色下与改动前一致。标签管理页的搜索框像词条搜索一样接入 Q3 折射。
- 拖动标签时只在开始时读取一次行位置，之后只在放置位置变化时更新标记，不再每次 `dragover` 都读取全部行的布局。
- 分析响应的标签行只带原始标签和计数，前端查登记表显示；"词性种类"只计有词条使用的词性，使用数为 0 的词性行不再可点击筛选。
- 删除前端的摘要 DTO 与保存后的列表就地更新，摘要只由服务端生成；保存后被改动的卡片会在重新查询返回前短暂显示旧内容，详情不受影响。
- 筛选菜单和标签管理页共用同一份 `/tag-registry` 结果，进入标签页不再重复请求，登记表修改后也不再为筛选菜单重新读取。
- 词典管理、标签管理和质量检查在宽屏下不再铺满：词典管理和标签管理整页上限 1200px，质量检查上限 900px，都居中显示，顶栏随内容收窄。其他设置的宽度上限从表单移到整页，标题同样对齐面板左缘，不再留在工作区左边。形态函数同样居中，上限 900px，leftV 和 rightV 的识别对象改为各占一行，输入框更长。标签行的显示名输入框限制在 120–220px，空间留给标签列；质量检查的"在标签管理中查看"按钮紧跟文字，不再贴在行尾。
- 自动 IPA 的元音音位、音节首／尾辅音簇和多字符音位统一为分隔列表：空格、逗号、顿号都可输入，离开输入框时统一成空格；新词典的默认元音为 `a e i o u`，去掉了不是 IPA 元音的大写字母。IPA 虚拟键盘的默认符号加入连接符 U+0361；已有词典保留各自的键盘。“复杂音位”在界面上改称“多字符音位”，英文为 Multi-character Phonemes；存储字段 `complexPhonemes` 不变。
- 自动 IPA 的音节划分说明写明了分隔写法、多字符音位和调字母范围，并更正了首／尾辅音簇的实际优先级（先尾后首）。
- 验收：`node scripts/check-all.js` 通过；用新旧模型对比 3 本真实词典共 197 条词条（只读），只有 4 条含空格的词形结果变化。经典皮肤下用面板键入和点击检查了失焦规范化、沙盒输出、保存并重载；中文浅色和英文暗色的文案已看过，说明弹窗看了中文和英文暗色，320×568 下可滚动；英文暗色 320／480／768／1024／1440px 无横向溢出。未检查层叠与液态玻璃皮肤、真实输入法和键盘 `Tab` 离开输入框。

### 修复

- 自动 IPA 把空格当作词的边界：含空格的词形逐词划分音节，空格处不再多出音节分隔符（`ka ca35` → `/ka t͡ɕa˧˥/`）；整个词条仍只算一个默认重音。
- 自动 IPA 不再把调字母当成辅音：两个元音之间最后一个调字母及其之前的内容都留给前一个音节（`niz53ka` → `/niz˥˧.ka/`）。连续的调字母自动算一个单位，不用登记，IPA 分布里 `˥˧` 不再被拆开。覆盖 ˥ ˦ ˧ ˨ ˩、左竖线形式和带点形式；数字和上标数字不算调字母。
- 自动 IPA 的元音音位支持多字符元音：`ə̃`、`ai` 写进元音音位后始终算一个单位，音节切分和 IPA 分布都按一个单位处理，不用再写进多字符音位。
- 用空格分隔的音节首／尾辅音簇和多字符音位不再被存成一整项而失效，已存成一整项的会在读取时拆开。
- 开关的轨道固定为 36px，不再随父容器变窄而收缩：共享的 `input { max-width: 100% }` 曾把轨道压到几乎看不见。
- 液态玻璃：语言文档编辑区获得焦点时不再整片发白。字段焦点样式的白色填充和内发光是按小输入框设计的，铺在整页编辑区上过于刺眼；现在编辑区只把外框换成强调色。

### 安全与兼容性

- **IPA 设置形状变更**：`settings.ipa.syllable.vowels` 从字符串改为数组，新写法必须分隔。旧 JSON 导入时按字符拆开，基字保留其组合附加符。已有 SQLite 词典不会自动升级：无分隔的旧值读出来是一整项，要在自动 IPA 页重新输入一次元音。
- **SQLite schema 变更**：新增 `tag_registry`，`entry_tags` 与 `definition_tags` 去掉 `position`、主键改为按标签值，并加外键。已有词典须先用旧版本（提交 `1f5cb11`）导出 JSON，更新后再导入；新代码写入旧库的标签会失败。
- JSON 导入把 `partOfSpeechTags`、`tagSortOrder`、`tagDisplayMap`、`redHighlightTags` 转换为 `tagRegistry`，规则见 [导入导出规范](docs/IMPORT_EXPORT_SPEC.md) 5.1 节；导出顶层新增 `tagRegistry`。
- API：新增 `GET /tag-registry` 与 `POST /tag-registry/changes`；删除 `GET /facets` 与批处理 `applyTagOrder`；摘要 DTO 去掉 `partOfSpeech`；词条写入响应在登记新标签时带 `tagRegistry`。

### 文档

- 标签管理通过用户验收，删除已完成的 `docs/TAG_MANAGEMENT_PLAN.md`。仍有效的内容已迁入 Tag Manager Specification、API Contract、SQLite Backend Spec 和导入导出规范，后续候选留在交接文档。

## 2026-10-25

### 新增

- 其他设置新增"词条悬浮卡片中显示原始标签 / Show raw tags in entry hover cards"（`settings.entryHoverCardRawTagDisplay`，默认关闭），放在"筛选菜单中显示原始标签"之后。开启后，词条悬浮卡片（词汇网络节点、来源链接、来源卡片和衍生词卡片共用）中标题下的词性和每条释义前的词性显示原始标签，不套用显示替换；与词条列表、筛选菜单的同类设置互相独立。设置随词典保存，纳入设置页的未保存检查。
  - 验收：`repository-contract.js` 新增默认值与布尔规范化断言，`node scripts/check-all.js` 通过。临时数据实例（4174，液态玻璃暗色）中用真实点击打开开关并保存：来源链接与衍生词卡片的悬浮卡片 HTML 中，标题下词性由"动词"变为 `v`、释义前词性由"形容词"变为 `adj`，真实鼠标悬浮衍生词卡片截图目视确认；英文界面下用真实点击关闭开关后离开设置页，弹出"保存 / 放弃更改 / 取消"，选"保存"后恢复显示替换。中英文文案在 320px 下无横向溢出。未检查：浅色主题、经典与层叠玻璃皮肤、480／768／1024／1440px 的设置页（沿用既有设置行样式，本次只新增一行）；词汇网络节点的悬浮卡片只按代码路径确认（测试词典的网络面板未渲染节点）。
- 释义标签的层级标注与质量检查（[Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md) 第 6 节"标签层级的标注与质量检查"）。约定明确为"词性要么只挂在词条上，要么挂在每条释义上"。
  - 详情头部改为显示全部有效标签（原先普通标签只显示词条标签），按标签顺序设置排列。只在释义上的标签标为"来自释义"；词条和释义都有的标为"与释义重复"；词条另有词性时，只在释义上的词性标为"词性层级混用"。释义卡片里，词条也有的标签标为"与词条重复"，词条有词性时、词条没有的释义词性标为"词性层级混用"。每种状态都有应用内 tooltip，无障碍名称也带上状态。
  - 临时样式改为芯片外侧 2px 处的虚线轮廓：灰色表示来自释义，红色表示重复或混用。轮廓不改芯片自己的边框，所以红色强调的标签上也看得出。取代同日阶段 2 的虚线／点线边框，仍待视觉定稿。
  - 质量检查新增三条规则，模块都是"标签"，逐条释义报告：`duplicate_definition_tag`（低，释义标签与词条重复，词性和非词性都算）、`mixed_part_of_speech_levels`（中，词条有词性而释义有词条没有的词性）、`missing_definition_part_of_speech`（中，词条和这条释义都没有词性）。词条和释义上有同一个词性时只报重复；没有配置词性时后两条不检查。显示与质量检查共用新函数 `tagModel.definitionTagLayerStates()`；质量规则通过 `qualityInputSettings()` 读取 `partOfSpeechTags`。`docs/API_CONTRACT.md` 同步。
  - 编辑器中的释义标签框保持在释义文字之前（U1 不变）。
  - 验收：`check-quality-model.js` 与 `check-definition-tags.js` 新增三条规则的契约（含"重复不再报混用"、未配置词性时不检查、repository 读取的设置），`node scripts/check-all.js` 通过。临时数据实例（4174）中导入覆盖各种情况的词典，用真实点击打开词条：经典暗色中文、经典浅色英文、液态玻璃浅色英文和液态玻璃暗色中文下截图目视，四种状态的轮廓在红色强调标签上也可见，悬浮显示 tooltip；aria-label 与状态一致；质量检查页中英文问题标题与详情正确；320／768／1440px 下详情无横向溢出，轮廓不超出详情区（计算测量）。列表卡片释义前的词性在该实例中正常显示。未检查项见交接文档。
- 释义标签阶段 2：界面（[Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md) 第 6 节，U1–U16）。快速录入开关的快捷键为 `Ctrl`/`Cmd` + `/`（U3）。
  - 编辑：完整编辑和局部编辑的释义卡片新增"添加释义标签 / Add Definition Tags"，与例句、释义备注一样按需出现，已有标签时常显；标签框放在释义文字之前，逗号分隔，支持三种分隔符。阶段 1 中按释义 ID 保留标签的临时逻辑已删除。
  - 详情：释义标签显示在释义文字之前，词性用词性徽章、其他用描边芯片；只有标签的释义也会显示。头部词性改取有效标签，并按来源区分：只来自释义的用虚线、词条和释义都有的用点线，释义里词条也有的标签同样用点线；三种状态都有 tooltip 和带来源的无障碍名称。线型是待视觉定稿的临时样式。搜索命中的释义标签按搜索高亮显示。
  - 词条列表、悬浮卡片、词汇网络节点和衍生词卡片按层级显示词性：副标题（标题旁的词性）只显示挂在词条上的词性；每条释义文字前固定显示这条释义自己的词性，单条释义也显示，如"形容词 红色的"或"1. v 跑  2. n 跑步"，多个词性用 `/` 连接；标签行是有效标签的总结。摘要 DTO 的 `definitionPreviews[]` 为此新增 `parts`。来源补全和来源卡片区分同形词时仍用有效标签中的词性。列表标签显示上限按有效标签计数。
  - 取消"多义项显示"的两个设置（词条列表、词条悬浮卡片）：两处始终列出全部释义，有多条时编号。
  - "词条列表中词性显示位置"（副标题／标签区／两者）改为开关"词条列表的标签行包含词性 / Include parts of speech in entry list tags"（`settings.entryListTagsIncludeParts`，默认开启）。导入旧 JSON 时，原"副标题"转为关闭，"标签区"和"两者"转为开启，旧的三个设置字段在导入时删除。
  - 新增设置"词条列表的词性文本（副标题和释义前）显示原始标签"（`settings.entryListRawPartDisplay`，默认关闭），只作用于词条列表的副标题和释义前的词性文字；悬浮卡片等其他位置仍用显示替换。为区分词性文字和标签行里的词性标签，原"词条列表中显示原始标签"改称"词条列表的标签行显示原始标签"，"标签行包含词性"改称"词条列表的标签行包含词性标签"。4174 实例中用真实点击与键盘打开该设置并保存：列表副标题与释义前显示原始值（v、adj），标签行和悬浮卡片仍为显示名；中英文设置文案在 320px 下无横向溢出。
  - 快速录入：底栏左侧新增"释义标签"开关（首个使用开关控件的界面）。开启后每条释义前多一行"释义 N 标签"，新释义自动带一行；`Enter` 依次经过标签行与释义；标签行为空时按 `Tab` 填入上方最近一行的标签；空的多余释义连同空标签行用 `Backspace` 删除。有任何标签行有内容时开关不能关闭，并以 tooltip 说明；开关状态只保存在本次页面会话。快捷键 `Ctrl`/`Cmd` + `/` 切换开关，锁定时不切换并在消息行说明，切换后焦点回到原字段；4174 实例中用真实按键验证了开启、锁定和清空后关闭，但未在真实中文输入法下按过。提交与"完整编辑"都会带上释义标签。
  - 分析与筛选："词汇 > 标签"页的词性分布新增"多词性词条"计数，点击进入 `partCount ≥ 2` 筛选；新增"词性组合"卡片，每行点击进入 `partSet` 筛选，标题如"词性组合: n + 形容词 + pron"；两种筛选都没有循环变体。总览不显示多词性计数。
  - 质量检查：释义标签过长的问题详情写成"释义 2: 标签文字 / Definition 2: tag"。
  - 验收：`node scripts/check-all.js` 通过，`check-definition-tags.js` 新增 `definitionPreviews[].parts` 断言。临时数据实例（4174）浏览器中，以真实键盘、点击和输入完成：完整编辑添加释义标签并保存（按标签顺序写入）、局部编辑用顿号追加标签并保存、详情来源状态与 tooltip、设置中切换"标签行包含词性"、快速录入开关（开启、`Enter` 流程、`Tab` 填充、`Backspace` 删除、锁定时点击无效并显示 tooltip、提交、转入完整编辑、清空后关闭）、搜索高亮、多词性与词性组合筛选的结果与标题；未保存检测覆盖释义标签。液态玻璃浅色英文、经典暗色中文截图目视；三套皮肤（暗色）下来源线型一致；320／480／768／1024／1440px 下详情、完整编辑、快速录入和分析标签页均无横向溢出（经典暗色中文，计算测量）。层级显示与设置调整另行检查：`repository-contract.js` 覆盖"标签行包含词性"的默认值与旧值转换；4174 实例中导入带旧设置的 JSON 后，旧字段转换正确，列表副标题只显示词条级词性，单条与多条释义前的词性、悬浮卡片和衍生词卡片符合预期，用真实点击与键盘在设置页打开"标签行包含词性"并保存后标签行按有效标签显示，320px 下列表与设置页无横向溢出；词汇网络节点的副标题只按代码路径确认。未检查项见交接文档。
- 保存词条时自动按"标签顺序"设置排列标签。服务端在每次运行期写入时，把词条标签和每条释义的标签分别按 `settings.tagSortOrder` 排列，规则与"整理标签顺序"相同；覆盖完整编辑、局部编辑、快速录入、`PATCH /entries`、创建与绑定来源和整词典批处理，`PATCH` 同时保存设置时按新设置排列。JSON 导入保持原有顺序，`tagSortOrder` 为空时不改变顺序；不设开关。"整理标签顺序"批处理保留，用于存量数据。在设置页保存时若标签顺序有变化，前端先试运行批处理，有顺序不一致的词条时用应用内确认框询问"现在整理 / 稍后"；离开页面时经"保存 / 放弃更改 / 取消"保存设置不弹出这一确认。设置页的说明与提示文案同步更新。
  - 验收：`repository-contract.js` 新增保存顺序契约（新建、更新、PATCH、PATCH 附带设置、导入不排序、空顺序不排序），原批处理契约改为先测整理再测 IPA，因为 IPA 批处理本身也是一次保存，会顺带排好标签；`node scripts/check-all.js` 通过。临时数据实例（4174）浏览器中用真实键盘操作：完整编辑追加标签后保存，词条与释义标签都按顺序写入，详情头部随之更新；设置页改顺序后按 Enter 保存，没有不一致词条时不弹框，有时弹出确认框（中英文文案、按钮与焦点正确），Esc 选"稍后"不改数据，Enter 选"现在整理"运行批处理并提示；离开设置页时选"保存"不弹出该确认。确认框在 320px 下中英文均无溢出（直接调用函数打开测得）。未检查：暗色主题与其他皮肤（确认框为既有组件，本次只改文案）、480／768／1024／1440px、读屏。整理完成提示沿用既有文案，英文为"1 entries"，单复数问题早于本次改动。
- 释义标签阶段 1：存储、API 与查询（[Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md) 第 8 节）。界面还没有释义标签的输入和显示，留待阶段 2。
  - 释义可以带标签，存入新表 `definition_tags`。详情 DTO 的 `definitions[]` 带 `tags`；`POST` / `PUT /entries` 与 JSON 导入在边界规范化，缺省为 `[]`；`PATCH /entries` 仍只接受词条级字段。
  - 词条整体按**有效标签**（词条标签 ∪ 释义标签）处理，标签放在哪一层结果都一样：EntryFilter 的词性、无词性、标签 `any / all / exact`、标签有无与数量，facets，分析页的词性、标签频率和标签组合统计，`missing_tags` 质量规则，以及前端的 `allowEmptyTags` 保存校验。`near_duplicate_tags`、`tag_too_long` 同时检查两层，释义标签的 `tag_too_long` 带 `definitionId`、`definitionPosition`。
  - 摘要 DTO 的 `tags` 仍是词条标签，新增 `effectiveTags`：先按首次出现拼出并集，再按 `tagSortOrder` 排序；`parts` 与 `partOfSpeech` 改为从它计算。共享函数 `tagModel.effectiveEntryTags()` 前后端共用。
  - 多词性分析：EntryFilter 新增 `partCount`（词性集合大小）和 `partSet`（词性集合恰好等于，至少两个词性）；`partDistribution` 新增 `multiPartEntryCount` 与 `multiPartAction`；新增 widget `partSetDistribution`，统计至少两个词性的组合，行 action 使用 `partSet`。新错误码 `invalid_entry_filter_part_count`、`invalid_entry_filter_part_set`。
  - 搜索的 `tags` 字段也投影释义标签，命中为 `sourceType: "definitionTag"`，`sourceId` 是释义 ID，`sourcePosition` 是释义内位置；`entry_search_values` 主键因此加入 `source_id`。
  - 自动形态按有效标签匹配模板组，规则不变；这是形态分配计划 D6 决定匹配上下文之前的暂定行为（S1）。
  - "整理标签顺序"批处理同时整理每条释义内的标签，通过内部写入路径完成，`PATCH` 白名单不变。
  - 前端只做了与数据模型对齐的最小改动：保存后重算摘要时同样计算 `effectiveTags`；完整编辑与局部编辑的释义表单还没有标签字段，保存时按释义 ID 保留原有释义标签，只有标签的释义不再被当作空释义丢弃。
  - 验收：新增 `scripts/check-definition-tags.js`，用"全部挂在词条上"和"分散在释义上"两种布局比较 17 种筛选、facets 与三个分析 widget 的结果，并覆盖 DTO、导出、增量与全量搜索投影一致、形态输入与模板变更后的重算、质量规则、批处理排序、级联删除和 JSON 导入；`check-sqlite-schema.js` 改为检查 repository 实际生成的词性筛选 SQL 同时用到两张标签表的 `(tag, entry_id)` 索引。`node scripts/check-all.js` 通过。改动前从提交 `dbee923` 记录了基线：形态验收词典与 10k／30k 压力词典导出为 JSON 后，改动前后各导入一次比较，筛选结果、facets、标签频率与标签组合、质量问题、形态分配、形态分析输入、静态与形态搜索投影全部相同，`partDistribution` 只多出两个新字段。临时数据实例（4174）中经 HTTP 导入带释义标签的词典，再在浏览器里用真实输入和 `Ctrl` + `S` 完整编辑保存两个词条：改动的释义写入，两条释义的标签（含只有标签的释义）保留，前端重算的摘要与服务端一致；在 `allowEmptyTags` 关闭的词典里，只有释义标签的词条可以保存。局部编辑的释义分区与完整编辑共用同一函数，未单独在浏览器中操作。
  - 性能（30k 压力词典，冷查询中位数，旧代码 → 新代码，没有释义标签）：词性与标签筛选、facets、标签组合与标签搜索变化在 0–4 ms 内（facets 49.8 → 50.4 ms，标签组合 143 → 150 ms）；`tagCount` 筛选 45 → 51 ms；`partDistribution` 49 → 63 ms，多出的是新增的多词性计数。另造一个约 20% 词条把词性移到释义上的变体：`tagCount` 筛选约 82 ms、`partDistribution` 约 94 ms、标签组合约 183 ms，其余筛选在 60 ms 内；查询计划中 `definition_tags` 都走索引，没有全表扫描。实现上，有效标签用"词条标签 + 只在释义上有的标签"两段不相交的行表示，避免 `UNION` 去重；初版用 `UNION` 时 facets 与标签组合慢了 2–3 倍。
- 开关（switch）控件，用于表示立即生效的开／关状态；目前还没有接入任何产品界面，第一个使用者是快速录入的释义标签开关。契约见 [Style Skin Plan](docs/STYLE_SKIN_PLAN.md) 第 2 节"开关"。
  - 结构：带 `role="switch"` 的原生复选框（`input.switch`），输入框本身就是轨道，滑块是 `::before`，用输入框的文字色绘制。
  - 状态：只来自 `:checked`、`:disabled` 和 `aria-disabled`；禁用时仍能看出是否开启。`aria-disabled` 只改外观，供需要 tooltip 说明原因的场景使用。
  - 标签：行内用 `.switch-label`，设置行用 `.toggle-row`。标签的悬浮与按下会转发给开关，触屏下标签行高至少 44px。
  - 配方：使用局部变量 `--switch-*`，默认值全部取自皮肤 token，不新增标准 token；另有轨道内阴影、滑块光泽和滑块投影三项材质输入。经典与层叠玻璃使用默认配方，样式扁平。另有强制高对比与减少动态效果的路径。
  - 液态玻璃的开关是玻璃质感：
    - 关闭时轨道是半透明的嵌入式玻璃槽；开启时填入与 solid 按钮同类的强调色玻璃墨，滑块为白色。
    - 滑块带光泽和轻投影，没有 backdrop 模糊。
    - 减少透明度时轨道改为不透明；强制高对比时使用共享的系统色配方。
  - 控件对照页新增开与关两行状态矩阵（页面底、Q1、Q3），以及"开关的标签"样本；自检新增滑块对比度和轨道边界对比度两项；样式契约检查同步覆盖开关。
  - 验收：对照页自检中，三套皮肤 × 明暗下开关全部达标。用真实点击与按键确认了标签点击、禁用不切换、Space 切换和焦点环；320px 下无溢出。未检查的项目列在交接文档中。

### 安全与兼容性

- 删除质量规则集版本 `QUALITY_RULESET_VERSION` 与实现版本 `QUALITY_IMPLEMENTATION_VERSION`：质量会话只在进程内缓存，cursor 带进程纪元，规则改动随代码重启生效，两个版本号从未区分过任何结果，前端也不读取。质量查询响应（summary、issue／entry 窗口、location）不再带 `rulesetVersion`；会话身份改为 `{ dictionaryId, generation, source }`；issue `id` 改由 `code`、`entryId` 和参数派生，同一问题的 `id` 因此与改动前不同（`id` 本来就不持久化）。以后要把质量结果保存到进程之外时，再另行设计版本或指纹。`docs/API_CONTRACT.md` 同步。只有测试在用、运行时无人调用的 `qualityIssueIdentity()`（issue `id` 由服务自己计算）一并删除。
- 释义标签改动了 SQLite schema（新表 `definition_tags`，`entry_search_values` 主键加入 `source_id`）。按当前开发期规则不做旧库检测或升级：已有数据库须先用旧版本导出 JSON，更新后再导入。实测旧库在新代码下照常读取和保存，但给两条以上释义保存标签时会因旧主键冲突而失败，事务整体回滚。README 的数据存储一节已补充这一步骤。
- 旧 JSON 迁移判断空释义时也看释义标签，当前格式中只有标签的释义导入时不再被丢弃；旧 JSON 没有释义标签，迁移结果不变。

### 文档

- 新增 `docs/TAG_MANAGEMENT_PLAN.md`（2026-10-30 验收后删除）：用一张有序的标签登记表（词性区在前、普通区在后）取代词性、排序、显示替换和红色强调四项设置，存入关系表 `tag_registry`；词条中的新标签写入时自动登记到普通区末尾，只增不减，无人使用的显示为灰色；独立的标签管理页每次改动立即保存；列表、详情、有效标签、筛选菜单和分析组合行统一按登记表排序；旧格式转换。文档包含独立复评（推翻此前"独立 blob"的存储提议）、6 个待用户确认的决定点（D1–D6）和代理拟定的设计选择（T-a–T-k）。仅为设计草案，未实施。文档索引同步，并把释义标签计划的状态更正为两个阶段都已实施。
- [Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md) 记录阶段 2 界面清单（U1–U17）的确认结果：
  - 释义标签框像例句、释义备注一样按需出现（"添加释义标签"），放在释义文字之前；标题为"释义标签 / Definition Tags"；
  - 详情中标签放在释义文字之前；只有标签的释义不加占位；命中的释义标签按搜索高亮；新芯片沿用 `span`；
  - 列表芯片不区分来源；"词性组合"卡片、筛选标题与无循环变体；质量问题写"释义 2：标签文字"。
  - 快速录入的释义标签开关改用开关（switch）控件，由另一个对话先行实现；来源区分先用临时视觉，标为待视觉定稿；新增设置选项控制多义项显示是否附带各条释义的词性：一个设置同时作用于列表和悬浮卡片，只显示释义自己的词性，默认关闭，摘要 DTO 的 `definitionPreviews[]` 需新增 `parts`；总览卡片不显示多词性计数。
  - 只剩快速录入开关的快捷键待用户实测选定。仅为设计记录，阶段 2 未实施。
- [Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md) 按用户逐项确认修订：
  - 新增释义不再自动预填，快速录入的释义标签行改为与词条标签、读音一样，为空时按 `Tab` 填入建议；
  - 快速录入用快捷键加按钮切换释义标签行，有内容时不能关闭，开关状态只存在内存中；
  - 详情头部按"只在词条 / 只在释义 / 两层都有"区分词性来源，释义卡片标出词条也有的标签；
  - S5–S14 按原方案确认。
  - 随后确认的细节：完整编辑不加 `Tab` 填充；`Tab` 建议取上方最近的释义标签；开关用底栏左侧的切换按钮；快捷键在阶段 2 实测后定；标签行放在释义之前；来源样式纳入视觉定稿；编辑器不显示来源标记。
  - D2 确认：有效标签对所有词条都按 `tagSortOrder` 排序；S1 暂定，等形态分配计划的 D6。仅为设计草案，未实施。
- 交接文档记录用户提出的"保存时自动应用标签顺序"想法：保存时按 `tagSortOrder` 排列标签，保留手动批处理；列出设计前要确认的问题，尚未设计。
- 形态匹配上下文的决定从 [Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md) 移到 [Morphology Assignment Plan](docs/MORPHOLOGY_ASSIGNMENT_PLAN.md)：后者新增 3.7，比较"只用有效标签一个上下文"和"每条释义一个上下文"两种方案，列为待确认的 D6。释义标签计划第 5 节改为只让形态解析读得到释义标签，并默认按有效标签并集匹配，这一默认列为待确认的 S1。仅为设计草案，未实施。
- 按 `AGENTS.md` 的文档规则清理 `docs/`：删除已完成的 `QUERY_SESSION_CACHE_PLAN.md`、`ADVANCED_FILTER_QUERY_PLAN.md`、`FEATURE_RESULT_SESSION_PLAN.md` 与 `SOURCE_AUTOCOMPLETE_PLAN.md`，仍有效的契约对照当前代码后迁移。查询会话三层职责、查询身份、物化策略、失效（查询 generation 与词根 relation generation）、cursor 重建、容量参数和必测不变量迁入 SQLite 后端规范；前端页面缓存与两段式 stale-while-revalidate、高级筛选入口归属、查询边界与前端筛选状态、音系引擎 adapter（按 `lib/phonology-engine.js` 的实际接口改写，计划中的草图已过时）、后台执行的复评门槛与不做事项、来源补全 controller 与候选显示规则迁入 `docs/API_CONTRACT.md`。实施记录、分阶段验收与历史基准留在 Git 历史与本文件。
- `docs/SQLITE_BACKEND_PLAN.md` 改名为 [SQLite 后端规范](docs/SQLITE_BACKEND_SPEC.md)，`docs/SQLITE_MIGRATION_PLAN.md` 改名为 [导入导出规范](docs/IMPORT_EXPORT_SPEC.md)，两者改写为现行规范：删去状态审计中的阶段流水、S3/S4 记录、默认切换清单、M0–M5 阶段和“反推 API 契约”愿望清单（其中 `/api/app`、`/summary` 等端点并不存在；现行接口见 API 契约，设想见 API Drafts），并更正过时描述：形态分析的前端旧表投影改指向审计 C11，§10.2 中“分析和质量检查仍由前端计算”，索引清单按当前 schema（`idx_entry_tags_tag_entry`），API 契约中 `entry_sources` 索引误写为 `(target_entry_id, entry_id)`。
- 未完成项移入交接文档：筛选统一化（筛选面板目前只编辑词性）、同形词完全重复的质量规则想法，以及原生 SQLite／XLSX 导入导出与产品内迁移入口（记入“明确搁置”）。文档索引、交接、审计清单与 API 契约中的链接同步更新。

## 2026-10-24

### 文档

- 新增 [Morphology Assignment Plan](docs/MORPHOLOGY_ASSIGNMENT_PLAN.md)：去掉形态组，表格以析取范式规则（行内"且"、行间"或"、可排除）直接匹配词条；每张表属于一个槽位（新建表时自动建独立槽位），不同槽位叠加生效，同一槽位内按 elsewhere condition 由更具体的规则胜出；槽位顺序就是显示顺序，槽位内顺序只决定平局时的先后；覆写改按"词条 + 表"记录。旧数据转换时每张表各成一个槽位，并为规则生成排除条件，每个词条的结果和显示顺序保持不变。模板页重做为槽位面板（竞争与具体程度关系）、试算面板（逐槽位解释选中原因）和影响范围（当前词条数、保存前的分配预览端点）。文档包含独立复评（否决了保留组的三种做法、无槽位的全局 elsewhere、可选槽位加全局顺序、自由文本槽位、手工指定覆盖关系和文本表达式）和三个待用户确认的决定点。仅为设计草案，未实施。
- [Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md) 的模板组匹配规则移入上述计划，义项标签计划只保留"每个义项一个匹配上下文（词条标签 ∪ 该义项标签）、结果合并去重"的契约，这一上下文设计本身改列为待确认的 D3。
- 两份计划的决定点改为区分"用户已确定"和"代理拟定、待确认"，后者逐项列出（义项标签计划 S2–S14，形态分配计划 M1–M13），不再写成已定范围。义项标签计划的快速录入由"不改"改为用户选定的方案：释义行附带可选的义项标签输入。

## 2026-10-23

### 文档

- 新增 [Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md)：义项可以带标签，义项不继承词条标签，词条整体取两层的并集；多词性词条原则上把词性放到义项上，单词性词条保持现状。计划同时让自动形态按义项分别匹配（每个义项的上下文是词条标签加该义项标签，匹配规则不变），所以现有数据的形态结果不变；有效标签在首次出现顺序之上按 `tagSortOrder` 排序；schema 变更后旧数据库须经 JSON 重新导入；分析页新增"多词性词条"计数和"词性组合"卡片，并配套新增 `partCount`、`partSet` 词条筛选。文档包含独立复评和两个待用户确认的决定点。仅为设计草案，未实施。
- [Definition Tag Plan](docs/DEFINITION_TAG_PLAN.md) 补充模板组匹配规则：把现行的"任一标签相同即匹配"改为结构化的 `matchRules`。行内"且"、行间"或"、每行可以排除标签，多个组都匹配时仍只取最前。旧 `matchTags` 逐项转换为单标签行，结果不变。新增校验错误码 `invalid_morphology_match_rule`，存储列改为 `match_rules_json`。复评否决了子集或超集判断、"任一 / 全部"开关和文本表达式。仅为设计草案，未实施。

## 2026-10-22

### 文档

- 审计清单补充 A20：词条局部提交仍重建全部子记录和两类搜索投影，记录已确认的调用路径、影响边界与后续验收要求；C13 补充形态模板时间戳原样回传、不能可靠追踪对象修改的代码依据。仅更新问题记录，未实施修复或进行性能压测。
- 新增 [Entry Incremental Save Plan](docs/ENTRY_INCREMENTAL_SAVE_PLAN.md)，合并设计审计 A20 与 A05：词条写入改为只写变化的主表列、子表和投影字段；`PUT` 强制携带 `expectedUpdatedAt`，版本冲突时返回 409，并由"覆盖保存 / 取消"确认框处理。仅为设计草案，未实施。

## 2026-10-21

### 文档

- 审计清单记录 SQLite schema 字段与索引复查：新增 C13（只写不读或无消费者的列）、C14（被主键前缀覆盖或无查询使用的索引）、R09（默认排序缺少复合索引）、R10（约束与空值约定收紧）、R11（义项拆行与阶段 C 例句链接的写入冲突），并在“已评估、不处理”中说明保留 `entries.position` 与模板表行列数的理由。结论来自代码阅读，未做查询计划分析或压测。

## 2026-10-19

### 新增

- 数据分析与筛选新增孤立词根（既没有来源、也没有词条从它衍生的词条）。总览“词汇构成”卡片在词根下新增“其中孤立词根”行，显示数量和占词根的比例，点击进入词条列表的“孤立词根”筛选。按严格口径计算：只要有来源记录（包括未绑定的纯文本来源）就算衍生词，与卡片上的词根数一致，孤立词根是其子集；这与词根模式按拓扑把只有纯文本来源的词条单独成组有意不同。EntryFilter 新增字段存在性条件 `presence.derivedEntries`（有其他词条以已绑定来源引用它），孤立词根筛选即“无来源 + 无衍生词”，编译为 `NOT EXISTS`，沿用普通词条窗口、计数与定位；`lexiconSummary` 新增 `isolatedRootEntryCount` 与 `isolatedRootAction`。该功能 2026-07 起按高级筛选计划暂缓到来源 ID 化之后，来源已于 2026-09-18 改为 ID 引用。repository contract 覆盖计数、筛选结果与“有衍生词”条件；`node scripts/check-all.js` 通过。临时数据实例（4174）中浏览器检查：60 词条测试词典显示孤立词根 44（占词根 80%），点击后筛选标题为“孤立词根”、列表共 44 条；中英文文案与 320px 宽度无溢出，已截图目视液态玻璃浅色 320px；其他皮肤与暗色未看（沿用已有行样式）。

### 性能

- 前端不再保存整本词条（审计 A13、A14）。改动前用 10k／30k 压测词典实测：每次加载或切换词典，服务端组装完整快照约 100／315 ms（同步，期间阻塞服务），传输 5.0／15.0 MiB，前端解析约 11／41 ms、整本规范化约 17／46 ms，解析结果与规范化副本约占 15／43 MiB 堆；此外每次词条保存和每次文档、语料（含输入时的自动保存）或设置保存都会复制整份词条数组并整本重新规范化一次（30k 约 46 ms）。改动后：
  - `GET /api/dictionaries/:id` 改为返回不含词条的工作区（元数据、设置、文档、语料、形态与 summary），30k 时约 1.3 ms、8.6 KiB；完整快照只经 `/api/export` 导出。仓库新增 `getDictionaryWorkspace()`，`getDictionarySnapshot()` 保留给导出与测试。
  - 保存响应只规范化响应携带的模块，词条保存、删除和批处理只更新词典的 `updatedAt` 与 summary，并照旧使查询、详情与 facets 缓存失效。删除 `upsertEntryInDictionary`、`removeEntryFromDictionary`、`applyEntryPatchPayload`、`replaceLoadedDictionarySource` 和前端的 `normalizeEntry`。
  - 原先在前端遍历整本词条的批量生成 IPA 与整理标签顺序，改由新端点 `POST /api/dictionaries/:id/entries/batch` 按已保存的设置在服务端执行；试运行返回目标数，保留“无事可做时直接提示、不弹确认”的行为。IPA 生成与原来同用 `ipa-model`，30k 词条在服务端约 172 ms；标签排序函数移入共享的 `tag-model`，比较仍忽略大小写。
  - 浏览态词源在关系数据到达前的回退文本直接用来源的 `text`（服务端在保存与目标改名时保持它等于目标词形），不再在整本词条中查找；`source-reference-model` 的 `sourceReferenceText` 随之删除。
  - repository contract 新增工作区不含词条、批处理试运行不写入、两种 IPA 模式、空词形跳过、标签排序与重复执行无改动、非法请求体等用例。`node scripts/check-all.js` 通过。临时数据实例（4174）中以浏览器自动化检查：加载与切换词典后状态中没有词条、列表与计数正常；新建、完整编辑保存与删除词条后词典计数与 `updatedAt` 更新、详情显示新内容；“为缺失发音生成”先确认、生成结果与前端算法一致，再次点击直接提示无缺失；整理标签顺序经“先保存设置”与确认两步后服务端标签按新顺序重排；文档自动保存正常。控制台与服务端日志无新错误。未覆盖液态玻璃以外的皮肤，本次不改界面。

### 修复

- 搜索自定义规则改在服务端边界检查：`PUT /settings`、带 settings 的批量 patch 和 JSON 导入遇到无效规则（规则列表不是数组、标准形式或变体为空、同一变体对应不同标准形式）时整次拒绝，返回 400 `invalid_search_normalization_rule`，`details.errors` 使用与设置表单本地检查相同的代码。此前只有设置表单在保存前检查，绕过界面的 API 调用或导入的 JSON 可以存入无效规则，而运行期遇到任何一条无效规则就会静默忽略全部自定义规则，前后端都不提示。导入在规范化之前检查原始设置，否则非数组的规则列表会先被规范化成空列表。前端收到该错误时复用表单的提示文案。repository contract 覆盖三个入口的拒绝、拒绝后不写入，以及合法规则照常保存；临时数据实例（4174）中确认导入带冲突变体的 JSON 时提示“同一个等价变体不能对应多个标准形式”、词典未被导入，英文文案同样复用表单提示。

### 改进

- 控件对照页的主题切换由下拉菜单改为产品的分段控件（浅色／暗色两个单选按钮，方向键与 Home／End 切换），两个状态并排可见。控件保留原下拉框的 `value` 属性与用户选择时派发 `change` 的接口，Lab 外观探针与内嵌移动视口的同步无需改动。临时数据实例（4174）中验证：真实鼠标点击切换明暗、方向键切回、内嵌移动视口同步，Lab 切换明暗后探针读取的外观随之改变。背景下拉框保留，以便以后加入更多照片。
- 数据分析的 8 个加载函数合并（审计 C06）：总览、标签、正写法、词根家族、编辑日期、形态、IPA 分布和 IPA 自动检查原先各有一份几乎相同的加载函数、状态变量、“取状态”函数和重试处理。现在由 `ANALYSIS_QUERIES` 表描述每个查询的端点、请求体和缓存键，`analysisQueryView(page, subpage)` 决定每个页面用哪个查询和渲染函数，派发与“加载完成时是否仍在显示”都读这一张映射；`loadAnalysisQuery` 统一加载，每个查询仍有独立的状态与过期响应检查。八个重试按钮改为 `data-analysis-retry="<查询名>"`，由一个处理器分发。IPA 自动检查的缓存键改用 `dictionarySettings()`，与其他读取一致。临时数据实例（4174）中走查数据分析全部 11 个子页，各自使用正确的查询且显示正常；拦截请求让总览、词根家族、IPA 自动检查和形态失败后，各页显示错误与对应名称的重试按钮，重试后恢复正常。
- 清理死代码（审计 C07）：删除 28 个只在中英文字典里定义、从未使用的界面文案键（已排除动态拼接和 `data-i18n` 引用）；删除没有调用方的 `DEFAULT_CONFIGURED_SEARCH_NORMALIZATION`、`createSearchNormalizer`、`entryListDisplayTag`；只有测试调用的 `normalizeConfiguredSearchText`、`resolveDisplayIdentity`、`fieldFuzzyEnabled` 删除，前两者覆盖的行为改由生产路径验证（`createConfiguredSearchNormalizer().normalize`、facets 使用的 `buildDisplayIdentityIndex` 加 `displayIdentity`）。另发现 `lib/entry-relations-model.js` 由 `index.html` 加载却从未被 `app.js` 使用，服务端也不引用，只有 repository contract 拿它的 `rootModeGroups` 作为 `/root-groups` 的期望值：改为测试专用的 `scripts/root-groups-reference.js`，只保留 `rootModeGroups`，页面和静态公开清单不再包含它；随之删除只为它存在的 `findDerivedEntries`、`resolveSourceEntry` 及其测试。
- 清理审计 C09 与 C10 中的读取兜底，按“边界校验一次、边界内信任契约”统一：
  - 前端不再把服务端响应当作不可信输入：词根组、词条窗口、facets、应用状态与词典元数据、数据分析与功能结果各页、搜索命中等处删除逐字段的 `Array.isArray`、`Number(x || 0)`、`Math.max(0, …)`、`String()` 强转和按 `id` 过滤，约 60 处；删除词根组计数对接口早已不返回的 `derived`／`matchedDerived` 数组的回退。保留契约中本就可选的字段（`windowMetrics`、无查询时的 `searchSummary`、只在功能结果和质量视图出现的 `summary`／`source`／`feature`／`issues`、已删除的分布桶或模板组计为 0）、`api()` 对纯文本错误体的处理，以及 `compact*` 中的投影与重塑。新版质量页和来源补全原本就直接使用契约字段，这次让旧路径与之一致。
  - 前端删除对静态 DOM 节点的存在性检查与可选链：14 处 `if (!elements.x) return` 和 19 处 `elements.x?.`。这些节点都写在 `index.html` 中，而只有它加载 `app.js`，兜底只会掩盖改名错误。
  - 后端读取 `NOT NULL` 列、主键和 `COUNT` 结果时不再补默认值（`lemma`、标签、来源文本、形态模板名称与标题、单元格与覆写值等 27 处，包括 `rowCount || 1`）；形态写入计划和 `analysis-query-model` 中对已规范化输入的同类兜底一并删除。可空列保留 `NULL` → `""`。原审计担心删除 `|| 1` 会让 0 进入渲染：行列数在写入前已由形态规范化保证不小于 1，保存和导入都经过它，因此由写入边界负责，规则写入 SQLite 后端规范。
  - `node scripts/check-all.js` 通过。临时数据实例（4174）中以浏览器自动化走查：词条列表与搜索命中摘要、facets 与筛选和搜索设置菜单、词根模式分页与展开组、数据分析全部 5 页 12 个子页（无 NaN、undefined 或错误状态）、质量页、词典管理的计数、设置页的工具顺序与区域顺序编辑器及搜索规则增删、形态表格、IPA 试验区、语料编辑器、词汇网络和皮肤菜单；控制台无新错误。未覆盖液态玻璃以外的皮肤和窄屏，本次不改界面。
- 数据规范化阶段 3（计划全部完成，解决审计 C01）：前端新增 `dictionarySettings(dictionary = activeDictionary())`，直接返回已加载词典在进入状态时规范化好的 settings；没有活动词典或词典只是未加载的 metadata 占位时返回一份深度冻结的默认设置。原先 36 处 `normalizeDictionarySettings(...)` 逐处判断后替换 34 处，包括标签是否词性、标签显示替换、红色高亮等逐标签调用的热路径；保留的是 `normalizeDictionary` 状态入口和默认设置本身。另有 10 处对单个字段的重复规范化（工具导航与词条区域顺序、搜索设置、IPA 设置与键盘、标签排序）一并改为读访问函数。`renderExampleHtml` 唯一的调用方传的就是状态中的 settings，改为默认读访问函数、不再自行规范化。替换前核对了所有写入前端状态的路径都经过 `normalizeDictionary`，以及被替换的读取点都不原地修改返回的数组或对象（`savedSettingsSnapshot` 只用于序列化比较）。主要收益是代码清晰，未做性能测量。`check-editor-saves.js` 的 VM 桩随之改为 `dictionarySettings`。`node scripts/check-all.js` 通过；临时数据实例（4174）中以浏览器自动化经设置表单修改词性、标签显示替换、显示空分区、搜索高亮、文档与语料自动保存和两种顺序，保存后各读取点立即使用新值（词条详情首个分区、导航首项、标签显示、facets 请求键），关闭文档自动保存后输入不会自动保存、离开时计为手动更改，随后还原原设置；控制台与服务端日志无错误。
- 清理 ID 防撞的残余代码。2026-08 删除“撞上已有 ID 就重新生成”的循环后，用来记录已用 ID 的集合只写不读：服务端规范化词典时先遍历全部实体 ID 填充它，再把它传给词条、释义、语料和形态模板的规范化。现在共享模块的 `reserveEntityId(value, prefix, usedIds)` 改为 `ensureEntityId(value, prefix)`，只补齐缺失 ID；形态模型的 `usedIds` 选项和接受 `Set` 的旧参数形式一并删除，导入时少一次全量遍历。repository 的 `prefillEntryEntityIds` 删除：它原本在保存词条前查出数据库全部 ID 再生成不冲突的新 ID，查询早已删除，剩下的生成步骤与随后的规范化重复。新建词条和创建来源的 ID 一直由路由生成，不受影响。前端语料完整性面板不再检查语料内部重复 ID（ID 由程序生成，服务端保存与导入已检查），只报告单元父级关系问题。API 契约“实体 ID 校验约定”一节按现行规则重写：原文仍写着词条保存检查释义 ID、保存时用 `WHERE id IN` 查已有 ID，均与代码不符；`docs/SQLITE_MIGRATION_PLAN.md` 中“词条保存须把语料 ID 纳入防撞”同步改正。`node scripts/check-all.js` 通过；临时数据实例（4174）中以浏览器脚本确认新建词条与释义仍得到不同的服务端 ID、新建语料单元正常保存、前端形态模板组与子表仍补齐 ID，语料完整性面板仍报告重复链接、缺失单元和多父级。
- 数据规范化阶段 2：前后端相同的纯数据规范化（settings、gloss 样式、工具导航与词条区域顺序、docs、语料各级实体、释义、词条字段整形、界面偏好、ID 生成）合并到新的共享模块 `lib/dictionary-data-model.js`，`app.js` 删除约 240 行复制的函数，`dictionary-model.js` 只保留服务端的错误包装、来源严格校验、实体 ID 唯一性检查与导入。两边原先唯一的差异随之消除：服务端现在也规范化 `settings.toolNavOrder`（保留合法项顺序，去掉重复和未知视图，补齐缺项），以前只原样透传；旧 JSON 中的 `morphology` 视图拆分后，导航顺序会补齐其余视图。来源的前后端语义保持不同：服务端拒绝重复目标和自引用，前端仍能读取早期数据库中的重复引用。新增 `scripts/check-dictionary-data-model.js`（导航顺序、未知字段与显式 `false`／空值保留、重复规范化稳定、默认数组不被改写，并按 `index.html` 顺序在 VM 中加载前端脚本），已登记到 `check-all`。`node scripts/check-all.js` 通过；临时数据实例（4174）中以浏览器自动化检查了初次加载、切换词典、完整编辑保存词条、设置保存与还原、语料新建块自动保存和 JSON 导入，控制台与服务端日志无错误。

### 文档

- 代码冗余、过度防御与计算复杂度专项复查：在 `docs/AUDIT_OPEN_ISSUES.md` 新增 A15–A19、C11–C12，记录形态组备注空值被旧值兜底覆盖、逐格整套规范化的平方级成本、功能结果视图未计入缓存字节预算、语料关联编辑器重复成员查找与全量候选、关系读取逐词条重建完整详情，以及未被消费的旧形态投影和 19 个本地死函数。包含隔离复现、临时 SQLite 测量、证据边界与处理建议；`node scripts/check-all.js` 全部通过。本轮仅更新审计文档，问题尚未修复。
- F5 文档收尾：删除已完成的 `docs/QUALITY_RESULT_PLAN.md` 与 `docs/ETYMOLOGY_GRAPH_PLAN.md`。仍有效的契约迁入 `docs/API_CONTRACT.md`：质量检查补齐规则集 v1、issue 身份与本地化、Gloss／来源循环见证／近似标签的边界行为、summary 计数语义、构建边界与性能复评门槛；词根拓扑补上循环成组决策的理由和 `etymology-graph-model` 的模块边界。实施记录、复现表和逐阶段验收留在 Git 历史与本文件。`docs/SQLITE_BACKEND_PLAN.md` 中“质量检查仍用前端完整报告”“返回匹配词条 ID”等 F5 之前的过时描述，以及高级筛选、功能结果会话计划中仍指向混合执行 planner 的说法，同步改为现状。
- API 契约去除阶段记录与草案（1191 行减到约 1040 行，契约内容不变）：删除标题和正文里的 F4a／F4b／F5／Q1–Q4／S3／S4 阶段标签与实施经过、来源编辑的验收清单与实施顺序、“最小落地顺序”一节和质量检查的基准数字（2026-10-18 本机：10k 冷构建 p95 约 114 ms、最大阻塞约 68 ms；30k 约 630 ms、约 380 ms），复评门槛保留。未实装的启动索引拆分端点、`DictionaryQueryContext` 与功能服务分层、共享关系任务、诊断修复模块、语料细粒度 changeset 与对象级乐观锁移入新的 `docs/API_DRAFTS.md`，标明非现行契约；其中仍约束现有代码的边界（repository 不反向调用分析与质量模块、不恢复完整快照兜底、未解析来源与循环归质量检查）留在契约。同时改正与代码不符的旧描述：关系端点“同名 lemma 按第一条匹配”（实际只按精确目标 ID）、“旧本地固定 ID 筛选”（F5 已删除）、“质量 query 仍是后续设计”和“F5 质量结果仍需迁移”。质量查询的锚点改为 `#quality-result-query`。

## 2026-10-18

### 新增

- 快速录入浮层：词条列表工具栏、列表收起时和移动顶栏的“+”以及 `Ctrl`/`Cmd` + `Enter` 改为打开快速录入，原来的完整编辑器新建改为 `Ctrl`/`Cmd` + `Shift` + `Enter`。浮层逐行录入词形、发音、标签和可增加的释义，四个字段始终显示，可随时回去修改；词性按现有模型作为标签输入，来源、例句、备注和形态学不进入浮层。按键见 README 快捷键一节；发音空着按 `Enter` 即留空，`Tab` 才填入自动 IPA，标签的 `Tab` 沿用本次浮层上一条成功新建词条的标签（只存内存，换词典即不沿用）。必填项沿用词典的“允许为空”设置：必填字段以占位文字“必填”标出，`Enter` 照常前进不拦截（初版空着按 `Enter` 不前进，同日按使用反馈改为只在提交时拦截）；提交时与完整编辑器同一检查，未通过则提示并把光标移到第一个漏填的必填字段。提交复用 `POST /entries`，不改当前选中词条和编辑状态，后台有完整或局部编辑时不重绘其表单；提交后浮层显示“已创建”记录（最多 3 条，可打开对应词条）并开始新草稿。浮层为模态，焦点限制在浮层内（`trapFocusWithin`，可供其他弹窗复用）；关闭或打开已建词条时草稿非空走应用内“保存 / 放弃更改 / 取消”，确认弹窗叠在浮层之上；关闭页面的提示计入浮层草稿。“完整编辑”把草稿带入完整编辑器，后台未保存编辑按原有设置处理，取消时浮层与草稿保留。字段使用与 IPA 字段相同的单行文本区域 `textarea.ipa-single-line`（初版用原生单行输入框，会裁掉 `ɣ̟̃` 下方等叠加附加符号，即 2026 年 6 月已修过的旧问题，同日改回），换行由既有的单行处理拦截或替换为空格。外框复用 `.modal-panel`，三套皮肤的弹窗材质自动适用；字段为无框行，聚焦沿用共享文本框焦点；640px 以下标签移到输入框上方，640px 以下或触屏隐藏按键提示。保存成功后的本地状态更新从 `saveEntry` 抽出为 `applySavedEntryResponse`，两处共用。临时数据实例（4174）中以真实键盘验证：逐行录入、`Tab` 填入 IPA 与沿用标签、`↑`/`↓` 往回移动不丢内容、空释义 `Backspace` 删除、`Ctrl` + `Enter` 提交（服务端写入、列表计数更新、选中词条不变）、`Tab`／`Shift` + `Tab` 在浮层内循环、`Esc` 弹出确认且确认弹窗在最上层、取消后草稿保留、`Ctrl` + `Shift` + `Enter` 转入完整编辑器、后台完整编辑草稿在浮层提交后保持、空词形按 `Enter` 前进、必填占位文字、提交时必填词形与发音和必填释义的拦截、“打开”跳转。截图目视经典中文浅色与英文暗色、液态玻璃英文暗色、层叠玻璃英文浅色 320px；320／480／768／1440px 无横向溢出。未验证项见交接文档。
- 质量检查服务端查询（F5-1）：新增 `POST /api/dictionaries/:id/quality/query` 与 `/quality/location`，返回质量摘要、按问题分页的 issue 窗口和按受影响词条分页的 entry 窗口（可按严重度或模块筛选，entry 窗口支持搜索、排序与定位）。规则只读取词条、标签、义项和来源这几项最小事实，不读取完整词典快照；同一次保存之间的所有视图共用一次规则构建。

### 改进

- 质量检查页改为从服务端读取（F5-2／F5-3）：打开页面时才请求，各分组计数与问题列表来自 `/quality/query`，问题列表每次显示 200 条并可“再显示”，加载失败时显示重试按钮；问题标题与详情在前端按问题类型本地化，切换界面语言不再重新计算。“在词条列表查看”改为直接查询服务端的受影响词条窗口，“近似标签可能不一致”的关联词条现在也会出现在列表中并带问题标记（以前该类别显示 0 个词条）。前端不再为质量检查读取或序列化整本词典。

### 修复

- 完整编辑和局部编辑的词形输入框改为与发音相同的单行文本区域 `textarea.ipa-single-line`：原生单行输入框会裁掉叠加附加符号（如 `ɣ̟̃` 下方的 `̟`），2026 年 6 月只修了 IPA 相关字段，词形一直沿用原生输入框。字号、字体与高度不变（54px，切换编辑不重排），回车照常保存，粘贴的换行由既有单行处理替换为空格。临时数据实例（4174）中以放大截图对比确认文本区域显示完整、同样式原生输入框缺失下方符号；真实键盘在完整编辑中回车保存成功（同时覆盖了抽出 `applySavedEntryResponse` 后的完整编辑保存路径）、局部编辑回车提交；三套皮肤计算样式与发音框一致。局部编辑打开时光标在词形开头，与改动前原生输入框相同。
- 液态玻璃下打开任意弹窗（确认框、信息框、快速录入，以及同样带全屏遮罩的词汇网络）时，左侧导航上会出现一个方框边缘，切换窗口或鼠标移到浏览器工具栏时短暂消失又恢复。用户在真实窗口中逐项排除：关闭折射改用普通模糊、去掉遮罩底色、给导航单独合成层都不能消除，去掉导航的 `backdrop-filter` 后消失，判断为 Chrome 在全屏遮罩下对固定定位导航背景滤镜的局部重绘残留。现在遮罩打开期间导航不使用背景滤镜（遮罩下模糊本就看不出），关闭后恢复原滤镜，液态玻璃贴图不重建。浏览器面板（DPR 1）无法复现该残影，只以计算样式确认确认框与快速录入打开时导航滤镜为 `none`、关闭后恢复为同一 Q3 滤镜；用户刷新后在真实窗口确认方框不再出现。
- 质量检查的词源循环检测不再在共享祖先的无环词源网络上指数级重复展开（此前的合成测试中，49 个词条就要约 14 秒）。来源循环改为一次强连通分量计算；每个循环固定报告一条规范见证（从循环中 ID 最小的词条出发），所以部分“词源循环引用”详情显示的环路起点会与以前不同。

## 2026-10-11

### 新增

- 控件对照页 `control-gallery.html`（[样式皮肤规范](docs/STYLE_SKIN_PLAN.md)第 5 节第 2 批的第一步）：直接加载四张生产样式表，以七种语义配方及 neutral 选中、展开配方 × 默认／悬浮／按下／焦点／禁用等状态 × 页面底、Q1 外壳（`.entry-display`）、Q3 外壳（液态玻璃的 Mail 工具栏）并排展示，可切换三套皮肤、明暗和照片背景；另列词条卡片、三种菜单项和详情标签等未接入配方的特例，供视觉定稿时并排决定。悬浮、按下和焦点由页面复制含对应伪类的生产规则、换成同等特异度的属性选择器来强制，不复制配方；液态玻璃下启用生产光学引擎，控件得到与产品相同的注册。页内“运行全部自检”遍历三套皮肤 × 明暗，报告文字对比度、焦点环对比度和各状态之间是否可区分（色差按 CIE76 ΔE），对比度按纯色叠合估算，不计渐变、照片、模糊与折射。页面不调用 API、不读写浏览器存储，样式契约检查其样式表顺序与隔离。临时数据实例（4174）中验证：自检复现了此前手工测得的暗色实色按钮白字 2.86:1 与浅色焦点环约 1.7–2.1:1；以固定宽度 iframe 检查 320／480／768／1024／1440px 三套皮肤均无横向溢出。页面须通过本地服务打开：以 `file://` 打开时浏览器不允许读取样式表规则，悬浮、按下、焦点三列无法强制显示，页面顶部会提示原因与正确地址，皮肤、明暗与背景切换照常可用（首版在这种情况下脚本中断，切换也一并失效，同日修正）。固定状态的样本设为 `inert`，不响应鼠标与键盘，避免鼠标经过时改变某一列或污染自检；每行与每组特例末尾保留一个“实时”样本，可正常悬浮、按下、聚焦，选中、展开与菜单已选项点击可切换，自检跳过它。真实鼠标悬浮在实时样本上的底色、边框与阴影与强制悬浮列一致（经典浅色 accent/solid），悬浮在固定样本上不改变外观。特例区的排序菜单原按外层宽度收缩、溢出压到右键菜单上，现在菜单样本固定 240px 宽。Q3 外壳原为每行一条 Mail 工具栏胶囊，样本连同标签换行后溢出胶囊；现在与 Q1 一样用一个大的生产 `.entry-mail-tools` 外壳包住同一矩阵，对照页只把它的工具栏布局（横排、胶囊圆角、4px 内边距）换成块级、面板圆角与 16px 内边距，绘制与光学仍由生产规则和引擎负责。液态玻璃下该外壳 Q3 贴图就绪，内部控件不单独注册、无阴影，与产品一致；320／768／1440px 下样本全部在外壳内，窄屏时矩阵在外壳内横向滚动。改后未能截图目视。截图目视了经典浅色与液态玻璃暗色的页面底与 Q1 部分，三列强制状态与焦点环直接显示，表单切换皮肤与明暗即时生效；其余组合、Q3 外壳与特例区未目视。

### 修复

- 修复 Tab 在词条列表当前窗口内无限循环：滚动触发的虚拟列表窗口重渲染会重建焦点所在的卡片（普通模式没有行复用、整窗 `replaceChildren`；词根模式保留行但替换卡片），焦点掉到 body 后下一次 Tab 回到列表开头，聚焦又引起滚动，于是循环。现在词条列表两种模式与语料列表在窗口重渲染时复用内容未变的卡片（以不含选中状态的渲染 HTML 作签名，选中状态就地同步，复用的词条卡片监听器读取当前数据）；卡片内容确实变化而被替换，或保留的行被移动导致失焦时，焦点恢复到同一行同一位置。临时数据实例（4174）中以每次 Tab 后手动执行窗口重渲染复现并验证（面板不绘制时滚动事件与动画帧都不触发）：修复前第三张卡片后回到第一张，修复后连续经过 13 张卡片无回绕、重渲染后仍是原节点；数据变化时卡片被替换、显示新数据且焦点恢复并保持键盘焦点样式；词根模式的根卡片、折叠按钮与衍生词卡片及语料卡片重渲染后焦点不变；点击导航、右键菜单与选中高亮正常。窗口渲染耗时不增加（12 行窗口：窗口移动约 7.9–8.4ms，改前 8.4–8.9ms；窗口不变约 5–6ms，改前 9–10ms）。未在真实可见窗口中做连续 Tab 与读屏验证。

- 修复液态玻璃大量 Q3 光学表面降级为普通模糊：2026-10-10 静态服务改为白名单时漏掉了贴图 worker `lib/liquid-glass-map-worker.js`，worker 加载 404 后一次性拒绝所有在途贴图请求；降级渲染器在第一个失败时已把 worker 置空，其余并发请求再调用 `dispose()` 抛出 TypeError，于是没有转交主线程分块渲染，而是直接永久降级（切换到液态玻璃和在液态玻璃下刷新都会触发）。现在白名单包含 worker，降级渲染器只由第一个失败退役 worker，所有并发请求都转交分块渲染。HTTP 检查新增“worker 及其 `importScripts` 必须公开”，几何检查新增 worker 并发失败全部回退的回归测试；两项在去掉修复后均失败。临时数据实例（4174）中从经典和层叠玻璃切换、在液态玻璃下刷新，以及管理、分析、设置、形态表格视图的可见光学表面全部就绪，无降级与警告；刷新路径因浏览器面板不绘制、启动遮罩依赖下一帧移除，以手动移除启动遮罩并触发重新协调代替。

### 改进

- 焦点改为中性墨色并加全局兜底（规范见 [Style Skin Plan](docs/STYLE_SKIN_PLAN.md) 第 2 节“焦点”）：键盘焦点环由金色改为各皮肤正文色（`--ui-focus` 改为 `var(--ui-text)`），不再与强调色选中、危险控件冲突，浅色主题对比度由约 1.7–2.2:1 提高到 14:1 以上；新增零特异度 `:where(:focus-visible)` 兜底，原先退回浏览器默认焦点环的词条卡片、经典导航目的地、拖动把手、分析页按钮等现在都有项目焦点环，并删除与兜底相同的 6 条组件或皮肤焦点规则，另有 3 条（排序与皮肤菜单项、来源移除按钮）只保留各自的偏移量；仍完整画环的只剩复选框（输入框共用的 `outline: none` 特异度高于兜底）和两条在外层容器上显示内部输入焦点的规则。导航内焦点环取导航文字色并内偏移（经典与层叠玻璃的深色导航上为浅色环），词条与语料列表内焦点环内偏移以免被列表边缘裁掉。文本框聚焦改用强调色边框（`--ui-field-focus`）与 `--ui-field-focus-ring`：经典与层叠玻璃为淡外光晕，液态玻璃为边缘提亮，不再出现胶囊搜索框上的金边。原先借用焦点金色的搜索命中高亮、质量“中等”标记底和分析图衍生词配色改用新 token `--ui-highlight`，外观不变。删除 `--ui-focus-ring`；对照页删除临时焦点方案切换。样式契约新增：兜底必须是不带前缀的 `:where(:focus-visible)`，`--ui-focus` 只能用于 outline，皮肤不得各写导航焦点规则（三项均以变异验证会失败）。临时数据实例（4174，60 词条测试词典）中以复制焦点规则、强制状态扫描经典与液态玻璃 10 个视图、完整编辑与词汇网络面板，全部可聚焦元素均有焦点表现；对照页自检三套皮肤 × 明暗无焦点项不达标。未做真实键盘 Tab 与截图目视，层叠玻璃未单独扫描。对照页“待决定的非语义特例”补上焦点格：词条卡片（焦点、当前 + 焦点）、排序与皮肤菜单项（焦点、已选 + 焦点）、右键菜单项（焦点、删除 + 焦点）；卡片放进产品的 `.entry-list` 类，焦点环与产品一样内偏移；静态菜单取消最大高度以免出现滚动条。详情标签在产品中不可键盘聚焦（无 `tabindex` 的 `span`），不加焦点格以免显示不会出现的焦点环，改在标题注明。自检对没有焦点环的焦点格改为与同一状态未聚焦时比较（右键菜单项以底色表示焦点），有可见变化即通过；截图目视经典浅色下各特例焦点格。
- Liquid Glass Lab 与控件对照页合并、补齐落后项（液态玻璃规范 13.17）：产品外观探针不再手写产品结构，改为以探针模式加载 `control-gallery.html?probe`（不运行光学引擎、关闭动画），由 Lab 写入光学角色与 Q3／Q1 状态后读取计算样式；对照页新增“材质角色表面”一节，放入导航、抽屉、移动顶栏、详情、编辑、浮层、两种 tooltip、toast、弹窗与网络面板的产品外壳，三套皮肤下也可直接对照。Lab 新增 Relationship 预设（紧凑控件参数，贴图上限选项补上 192px）、七种紧凑配方的产品外观（读取对照页“页面底 · 默认”样本）和 RGB 色散开关（预设装载角色默认值，均为关闭）；“共享表面几何”与贴图预览默认折叠。临时数据实例（4174）中验证：18 个外观角色均能读取；按原手写结构重建探针对比，11 个表面角色在明暗 × Q3／Q1 下的底色、边框、阴影、文字色与滤镜 264 项全部一致；打开色散后滤镜由单路位移改为 RGB 三路；对照页角色区在 320／768／1440px 三套皮肤下无溢出、无重叠，正常模式下导航与移动顶栏由真实引擎注册为 Q3。截图目视了 Lab 暗色默认布局与对照页液态玻璃浅色的角色区；紧凑配方与色散在舞台上的效果未目视。同日修正角色区的三处显示问题：质量 tooltip 在产品中只在外层问题标记悬浮时显示（默认透明），现按产品结构补上外层标记并强制悬浮，标记本身以 `display: contents` 不绘制；富 tooltip 的入场淡入在面板不绘制时停在透明，角色外壳关闭入场动画；抽屉与移动顶栏的几何与材质只在视口窄于 800px 时生效（与横竖比例无关），宽窗口下改为在 480px 内嵌视口（`control-gallery.html?mobile`，跟随外层皮肤、明暗与背景）中显示，窗口本身窄于 800px 时原位显示。截图目视液态玻璃与层叠玻璃浅色下全部 11 个外壳可见；切换三套皮肤 × 明暗时内嵌视口同步且高度稳定；Lab 读取的值不变。Lab 以 `file://` 打开时，顶部提示须从本地服务打开，并停用“Product role”外观来源（浏览器不允许读取内嵌的对照页）；外观探针失败时状态行附带具体原因。

- 控件对照页新增文本框样本（单行、下拉、多行，页面底与 Q1 外壳）和产品列表搜索框（液态玻璃下为 Mail 胶囊），强制状态补上文本框使用的 `:focus`；新增临时“焦点方案”切换，用于选定焦点样式（见交接文档焦点审查条目）。修正自检读数方法：页面在切换皮肤或状态后立即读取计算样式，带 `transition` 的元素会读到上一皮肤或状态的颜色（输入框在面板不绘制时一直停在经典浅色的金色），现在固定样本与容器关闭过渡，只有“实时”列保留；按钮与特例的自检计数修正前后相同（154 项未达标、50 项难以察觉），新增的文本框聚焦样式在当前金色下 21 项不达标。neutral 选中与展开两行补上漏掉的状态：未选中按下／焦点／禁用、选中焦点，收起按下／焦点、展开焦点／禁用，自检相应比较两侧的按下相对悬浮与选中禁用相对未选中禁用；新发现经典与层叠玻璃暗色下选中按下与选中悬浮仅差 ΔE 约 4.7–5.0（难以察觉），展开禁用与收起禁用相同，符合“禁用时不显示展开反馈”。随后两行各拆为未选中／选中、收起／展开两行，按动作行的列（默认、悬浮、按下、焦点、禁用、实时）对齐，同组两行共用样本组以保留跨行比较；矩阵列宽略收窄、文本框样本定宽，1024px 及以上窗口不再出现区域内横向滚动（此前补完状态后有 11 列，超出 1280px 限宽），768px 及以下仍在区域内滚动；自检结果不变。“禁用 + 悬浮”列原只出现在动作按钮行，现从页面移除：每个禁用样本（按钮、选中／收起两侧、文本框共 40 个）在检查时临时生成悬浮副本比较，读完即删。同时修正自检盲点：语义控件原读配方变量 `--control-current-background` 而非实际绘制的底色，绕过配方直接改 `background` 的规则不会被发现；现改为读实际底色，透明时再取液态玻璃光学层的 tint。以注入违规样式验证：下拉框与危险按钮的禁用悬浮变色分别被抓到 12 与 42 处，移除后归零；正常自检计数不变（203／54）。选中与展开两组各只保留一个实时样本（放在未选中／收起一行）；展开组改用产品真实的展开组件 `.content-disclosure-button`（箭头随 `aria-expanded` 转动），原先写着“展开 ▾”的普通按钮箭头是静态文字，展开与收起的底色又只差 ΔE 约 1.6，实时点击后几乎看不出变化（指针仍在按钮上时悬浮样式也会盖过展开底色）。自检相应改进：只有图标的控件按 WCAG 1.4.11 的 3:1 检查图标对比度，状态比较计入内部图标的转动；展开组的非焦点发现随之清零，计数为 203 项未达标、42 项难以察觉。真实鼠标点击实时展开样本后切换为展开、箭头转到展开方向（截图未能绘制，以计算样式确认）。焦点方案再加“中性墨色”与“双层中性墨色”两个候选：按钮焦点取正文色 `--ui-text`，文本框聚焦保持强调色边框与淡光晕；自检读文本框焦点时改读实际边框色。两方案在三套皮肤 × 明暗下按钮焦点环约 14.5–17:1、文本框边框约 6.1–8.1:1，无焦点项不达标；未能截图目视。随后新增导航样本（产品导航外壳中的目的地按钮：默认、悬浮、当前、焦点、当前 + 焦点、实时）和第七个方案“双层中性墨色 + 液态玻璃文本框边缘提亮”（液态玻璃中文本框激活不加外光晕，改为内侧上沿高光、强调色细边和淡内辉光，其他皮肤同双层中性墨色）；双层方案在导航行改为内侧双层，避免被可滚动的导航列裁掉。导航样本显示：经典导航按钮没有项目焦点规则，强制焦点格无焦点环（真实键盘聚焦时为浏览器默认样式）；单层中性墨色在经典与层叠玻璃浅色的深色导航上仅约 1.22:1。自检对双层方案改为取焦点带与画布带中对比更强的一层，修正后三个双层方案在三套皮肤 × 明暗（含深色导航）均无焦点项不达标；截图目视了经典浅色导航上的双层墨色与液态玻璃浅色下两种文本框激活样式。第八个方案“中性墨色 + 导航上下文 + 全局兜底”按计划中的生产形态实现：零特异度 `:where(:focus-visible)` 兜底给所有可聚焦元素单层墨色焦点环，导航内焦点改取各皮肤的 `--material-navigation-text` 并内偏移；三套皮肤 × 明暗下无焦点项不达标（深色导航为浅色环，液态玻璃浅色玻璃导航为深色环），经典导航按钮在该方案下也有焦点环；该方案同时包含液态玻璃文本框边缘提亮（首版漏掉，同日补上），其他皮肤的文本框为强调色边框加淡外光晕。修正两处问题：边缘提亮原来只有不可见的白色上沿高光和 16% 内辉光，实际只剩一道强调色细边，读不出“提亮”，现改为聚焦时玻璃叠一层白（浅色 42%、暗色 10%）、内辉光 30%、外沿一道亮色细线；全局兜底在对照页里带了方案前缀，`:where()` 之外的前缀计入特异度，使兜底压过文本框的 `outline: none`，文本框外多出一圈 2px 墨色描边，现把整条选择器放进 `:where()`。修正后文本框无外描边，自带焦点规则的元素（如右键菜单项）不受兜底影响，无规则的元素（如词条卡片）由兜底提供焦点环；截图目视液态玻璃浅色下搜索框聚焦效果与导航焦点环。HTTP 下已确认提示隐藏、外观对照正常；`file://` 路径因浏览器面板只能渲染静态快照而未实测，提示样式以临时显示的方式目视确认。
- 编辑态来源卡片与浏览态对齐：卡片改用 accent/tinted 配色（原为 6% 强调色混入的浅底、淡强调色边框与普通文字色），词形字重与浏览态一致；液态玻璃引擎新增 `.source-reference-card` 显式定义，卡片与浏览态的已建来源链接一样注册为紧凑玻璃。卡片保持 `span`，补上 `role="list"`／`role="listitem"`（原先无角色的 `span` 上的 `aria-label` 可能被读屏忽略）和 `aria-keyshortcuts`。点击卡片时焦点留在卡片上（原先会被字段的点击处理转给输入框，鼠标用户无法接着用 Alt+方向键排序），焦点环由强调色改为统一的 `--ui-focus`。移除按钮作为卡片的一部分，不套语义配方、不单独注册玻璃；图标改为常驻危险色（原先静止为灰色、悬浮才变红），悬浮或聚焦时局部底色为不透明的浅危险色（皮肤的 `--ui-danger-soft` 叠在画布色上，不透出卡片绿底）。常驻说明缩短为一句并对读屏隐藏，完整说明仍在输入框的 `aria-description`。样式契约把卡片登记为不含语义控件的叶子玻璃表面，并断言移除按钮不声明配方。临时数据实例（4174）中验证：三套皮肤 × 明暗下卡片配色与移除按钮颜色，液态玻璃下完整编辑与局部编辑的卡片均注册且 Q3 就绪；真实鼠标点击卡片后焦点留在卡片，Alt+→／Alt+← 排序且键盘路径保留金色焦点环，Tab 到移除按钮显示金色焦点环与不透明浅危险色底，真实点击移除按钮删除卡片并聚焦输入框，液态玻璃下真实拖动排序成功；英文文案；320px 无横向溢出。未目视：拖动过程中的拖动快照外观、触屏、读屏实际朗读。
- 行内小按钮接入语义配方：词源里已建来源的链接改为 accent/tinted（外观基本不变，边框由中性细线变为透明，新增悬浮、按下与统一焦点环），待建来源改为 accent/outline（静止时由灰字 inset 底改为强调色描边，表示可新建）；来源仍在解析时的占位 `span` 保留灰色样式。分析卡片的“详情 ›”改为 neutral 普通命令（文字由强调色改为普通文字色）。质量问题列表行悬浮时不再显示焦点环阴影，只保留强调色边框。形态组／形态表与 IPA 规则的拖动把手不套用配方（它们不是命令，套用会给每行加边框和光学表面），只把两份相同的规则合并。共享 tinted 配方的文字改用 tone 的 hover 色：已建来源是第一个 accent/tinted 使用者，原配方的 `--ui-accent` 在浅强调底上只有约 4.1:1，低于 4.5:1；改后经典与层叠玻璃明暗均约 6.0–6.25:1，danger/tinted 不变，液态玻璃使用自身的 tinted 文字色不受影响。临时数据实例（4174）中以计算样式确认三套皮肤 × 明暗下两种来源的配方、颜色和液态玻璃注册，经典浅色截图目视来源一行；悬浮效果、液态玻璃浅色的实际对比度（背景为渐变，未能计算）和其余组合未目视。
- 静态公开清单的检查改为通用扫描：不再分别检查 HTML 脚本、样式表、Lab 图片和 worker，而是扫描所有公开的 HTML、JS、CSS 中形如静态文件的路径（worker 内按自身位置解析），要求它们都在清单中，并反向要求清单中除入口页外的文件都有人引用。三组变异验证均失败于预期位置：清单漏掉 worker、清单多出无人引用的文件、worker 导入未公开脚本。
- 移动应用栏的“打开工具导航”和“打开词条列表”按钮改回标准 neutral 状态：悬浮、按下和展开不再染浅强调底、强调色边框与文字（2026-09-23 迁移时为保留旧绿色悬浮而在本地覆盖了 neutral 变量，规范未记录）；顶栏底色、边框与阴影保留。信息说明按钮保持 neutral，“i”的强调色自 2026-09-21 迁移起已被配方覆盖，本次只删除不生效的声明。
- 清理 8 处被语义配方覆盖、不再生效的组件直接绘制：移动应用栏按钮、筛选状态条图标按钮、导航收起、信息说明、内容折叠、IPA 键、B/I/SC 开关和语料图标按钮的 `background`、`color`、边框颜色、阴影与滤镜声明，只保留几何与边框宽度。临时数据实例（4174）中对比三套皮肤 × 明暗、9 个视图及词根模式、完整编辑（含语料块、层与属性）下全部语义控件的计算样式与状态变量：除上述两个移动按钮的 hover／pressed／open 变量外无变化；另有液态玻璃光学表面的 Q3 贴图就绪时机差异与一处词根模式序号错位，均与本次改动无关。

## 2026-10-10

### 改进

- 词条标题区（词形、发音、标签）的局部编辑标题与其他分区统一：不再显示“局部编辑 / 词条”两行标题，改为与其他分区相同的标题行“基本信息 · 编辑中”（英文 “Basics · Editing”），表单的可访问名称同样取自标题与状态；不再使用的“局部编辑”文案随之删除。
- 修正局部编辑“基本信息”中的词形输入框遗漏标题样式：现在与完整编辑一样使用衬线标题字体并保留“词形”小标签（草案 3.6 要求两种编辑共用字段结构，U2 实装时只改了完整编辑）。
- 词条标题区恢复原位置：上一版为了悬浮反馈不移动内容，让标题区套用分区盒几何，使经典与层叠玻璃中的词形右移 16／14px；现改为内容保持在外壳内容边缘，悬浮框向外透明外扩 12px（640px 及以下 10px）并以负外边距抵消，悬浮时文字不动，分隔线仍为内容宽度。局部编辑时框改为与下方分区左右对齐、使用分区内边距，内容整块换成表单，因此不存在跳动。经典与层叠玻璃的悬浮框会比下方分区卡片每侧宽约 13px。
- 普通控件材质职责收尾（[样式皮肤规范](docs/STYLE_SKIN_PLAN.md)第 5 节第 1 批，外观不变）：删除 `.secondary-button` 与语义配方并存的直接绘制，以及只服务于无 `data-control-tone` 按钮的后备 hover／active／disabled／焦点规则（全仓确认标准按钮均已声明 tone）。阴影改由 emphasis 选择：标准按钮的 neutral／outline 用控件阴影、solid 用动作阴影，不再按 primary／secondary 类名区分；确认弹窗只切换 tone／emphasis，不再增删 `primary-button`／`danger-button` 类。液态玻璃的控件阴影改由配方统一提供，不再由光学注册改写 `--material-control-*-shadow`：此前同一控件在引擎未注册时会失去轻外投影，现在只由所在父级决定，导航、移动应用栏、Mail 工具区和文档／语料分段控件内保持无阴影。样式契约改为校验标准按钮都声明 tone、emphasis 对应的阴影族、液态阴影不来自注册，以及 CSS 扁平父级与引擎背景父级一致。临时数据实例（4174）中对比改动前后三套皮肤 × 明暗下全部语义控件的计算阴影、底色、边框、文字色与滤镜：加载时的 960 项（含危险确认弹窗）与 11 个视图（含完整编辑）中可见的 642 项均无差异；另确认液态玻璃中去掉注册属性后阴影不变。
- 释义条目与形态组去框（[设计草案](docs/ENTRY_EDITOR_UNBOXING_PLAN.md) U3）：完整编辑和局部编辑中的释义条目不再各自加框，改用详情视图的编号列，只显示数字（读屏仍读作“释义 N”）；“删除释义”改为条目右侧的垃圾桶图标按钮，名称放入 tooltip 和可访问名称。形态组同样去掉边框和底色。条目之间用新增的皮肤 token `--material-entry-editor-item-divider`／`-gap` 分隔：经典 14px 间距加细线，层叠玻璃与液态玻璃 12px 间距加各自的细线。

### 修复

- 完成数据规范化计划阶段 1（C02、A12 只读部分）：SQLite 模块与形态标签 JSON 读取直接抛出解析错误，沿用 `system_json_parse`，中英文提示改为“本地数据损坏或无法解析”。已存在记录的损坏内容（包括空字符串）会使依赖它的读取和保存显式失败，不再静默采用默认值；缺失模块仍保留默认行为。词条关系、facets 和标签统计改为只读 settings，避免解析无关的大模块，corpus 损坏时仍可返回这些结果，导出则报错。删除前端词条无消费者的扁平形态派生字段与保存前剥离代码，保留当前形态模型和旧 JSON 迁移。新增临时 SQLite 损坏数据契约，覆盖失败保存保留原值、空配置／缺失记录、损坏模块下只读结果与导出错误；语法检查、SQLite contract 和完整 `check-all` 通过。长期契约迁入 SQLite 后端规范，计划与交接只保留后续阶段。
- 修复 A02／A03 索引丢更新与失败后库／登记不一致：索引的读取、默认创建、新建／导入、删除、激活、偏好更新与剪除统一进入同一队列，避免 Windows 上本进程的读取句柄导致原子替换失败。锁内使用不再取锁的文件读取与词典存在性判断，`readState()` 整体在锁内完成；索引通过同目录临时文件、文件同步与原子替换发布。新建／导入先登记再写库，写库失败恢复原索引，仅删除本次新库；补偿失败聚合报告原始与补偿错误。数据库初始化失败关闭尚未缓存的连接，避免 Windows 文件占用阻碍新库清理。离线迁移脚本规范化三项偏好后使用串行写入入口。临时目录回归覆盖 20 个并发新建、200 次偏好写入与仓储读取／新建／删除交错且全部成功、同 ID 冲突、剪除、原子发布前失败、覆盖事务回滚、补偿失败、删除后自愈，以及迁移偏好写入规范值；定向检查和完整 `check-all` 通过。长期契约迁入 SQLite 后端规范，删除一次性设计和已解决审计条目；同一数据目录只允许一个服务进程写入，不加入跨进程锁、索引缓存或占用重试。
- 词条标题区（词形、发音、标签）的悬浮和局部编辑反馈改用与其他分区相同的皮肤 token：此前只把下沿分隔线染成强调色，且悬浮和编辑无法区分；现在三套皮肤分别显示与分区一致的悬浮和编辑态（经典的强调色边框与焦点环、层叠玻璃的玻璃带变亮与描边、液态玻璃的浅底与描边）。标题区平时仍只有下沿分隔线，但改用与分区相同的盒几何（外扩、内边距、透明边框），反馈出现时内容不移动；分隔线改为与分区细线相同的内缩画法。经典与层叠玻璃中词形等内容因此与下方分区的文字左对齐（右移约 16／14px），液态玻璃位置不变。

### 安全与兼容性

- 修复 A06–A08 本地 HTTP 访问边界：服务默认绑定 `127.0.0.1`；所有请求校验本机 Host 与实际端口，API 写请求在路由与正文读取前检查同源 Origin 和 JSON 媒体类型，无正文的 POST／DELETE 同样检查。静态服务改为逐文件白名单，只提供主页面、Lab、应用样式脚本、前端模块和五张 Lab 图片，GET／HEAD 之外返回 405，未公开路径统一 404；删除旧路径解码、前缀与 data 片段保护。仅 `CONLEXICON_LAN_DEBUG=1` 开启 `0.0.0.0` 和本机局域网 IPv4 Host，保留原启动日志，额外打印 LAN 地址与“局域网设备均可读写数据目录”的警告。请求处理拆到可测试的 HTTP 工厂，畸形 URL 保持受控 400，畸形／缺失 Host 统一 403；Node 缺失 Host 的默认 400 交由同一应用入口处理。新增临时 SQLite／临时端口 HTTP 检查，覆盖 Host、Origin、媒体类型、beacon 等价保存、静态资源契约、LAN 开关与实际启动日志，服务关闭后验证端口拒绝连接；语法、定向与完整检查通过。API 契约和 README 已更新，删除一次性规格和已解决审计条目。
- 完成数据规范化计划阶段 4（A12 剩余部分）：普通保存不再做跨类型实体 ID 扫描，只在数据库无法拒绝的提交范围内检查重复。词条保存不再做 ID 检查，义项 ID 重复由主键约束失败并整体回滚；形态保存在生成写入计划之前拒绝提交内重复的组／表 ID，避免同 ID 表被静默合并；语料保存保留内部 ID 检查；导入的全局检查不变。保存路径只读取实际用到的模块：词条保存、批量 patch 与 settings 保存读形态配置，语料保存读 corpus，metadata、IPA、docs 保存和删除词条只读 settings，docs 或 corpus 损坏不再影响词条保存。`PUT /entries/:entryId` 改为只更新已有词条，词条不存在时返回 404 `entry_not_found`，不再按客户端 ID 新建（新建只走服务端生成 ID 的 `POST`）；另一窗口已删除该词条时，保存不再静默把它重新建出来。原先断言跨类型冲突的契约改为覆盖 PUT 不新建、createOnly 撞 ID、义项主键冲突整体回滚与形态同 ID 表拒绝；导入跨类型重复仍被拒绝。
- 删除只为 UUID 碰撞存在的错误改写：新建词条与新建／重新生成 ID 导入词典时，服务端生成的 ID 撞上已有实体不再被改报为内部错误，而是沿用普通的 409（`duplicate_entity_ids_scoped`／`dictionary_id_exists`）；非覆盖式新建与导入覆盖确认不变。API 契约同步删除“理论冲突”的说明。

### 文档

- `AGENTS.md` 新增“防御性代码”规则：不写吞掉错误的 `try/catch`；输入校验只放在 HTTP、导入与用户输入等外部边界；当前模型、数据库约束或调用方已保证的状态不加兜底，确需保留的检查应能说明具体风险。交接文档记录 Claude 与 GPT 6.1 sol 的分工：按验证方式与“加法／减法”任务性质分配，设计与实装分开，实装方与审查方不同。

## 2026-10-09

### 改进

- 局部编辑去框化（[设计草案](docs/ENTRY_EDITOR_UNBOXING_PLAN.md) U1）：局部编辑表单不再有自己的边框、底色和投影，所在分区的皮肤编辑态是唯一容器；释义、词源、形态和备注分区编辑时保留原标题，旁边显示“编辑中”，不再重复显示“局部编辑 / 分区名”标题，表单的可访问名称取自分区标题和该状态；词条标题区没有分区标题，仍在表单内显示“局部编辑 / 词条”。取消与保存合并到表单底部右侧。备注编辑框不再重复显示与分区标题相同的标签。
- 局部编辑中按 Esc 取消：没有改动时直接退出；有改动时总是弹出“保存 / 放弃更改 / 取消”，不跟随词典的离开时处理设置，选择取消则留在编辑中并恢复焦点。输入法组字、来源补全列表打开时的 Esc 不触发取消。
- 删除失去唯一使用者的 `--material-floating-soft-shadow` 皮肤 token。
- 完整编辑改用详情视图的分区骨架（[设计草案](docs/ENTRY_EDITOR_UNBOXING_PLAN.md) U2）：外壳内边距与分区间距和详情一致；词形、发音、标签归入带下沿分隔线的标题区，词形输入改为衬线标题样式并保留“词形”小标签，原表单标题改为仅供读屏的标题；释义、词源、衍生、形态学、备注五个分区不再各自加框，改为与详情相同的 `.display-section`，按皮肤显示为分区卡片、玻璃带或细线；分区标题统一为与详情相同的标题行，“添加释义”移到标题行右侧，形态分区标题由“自动形态学”改为与详情一致的“形态学”，备注分区去掉重复标签。删除按钮从表单顶部移到底部操作栏左侧并改名“删除词条”，取消与保存在右侧；640px 及以下删除单独占一行。释义条目与形态组的卡片框留待 U3。
- 局部编辑退出（取消、Esc、放弃或保存）时，焦点回到刚编辑的分区，而不是落到页面主体。

## 2026-10-02

### 修复

- 液态玻璃 Mail 工具栏窄屏换行改为按分组整体换行：搜索设置／筛选／排序、词根模式／展开／收起、新建各为一组，换行时不再把词根组拆开；新建固定靠右。浏览器已在深色中文液态玻璃下确认 1280px 一行含两条分隔线，360px 为“菜单＋词根”一行、新建靠右一行，320px 为菜单一行、词根＋新建一行。
- 液态玻璃 Mail 工具栏改为与搜索栏等宽，两侧边界对齐；按钮保持 40px，每行均匀分配余量。两条分隔线脱离排版流，置于相邻分组按钮间隙中央，分组边界跨行时隐藏该线，避免行首／行尾悬线。保留窄屏换行、词根操作常驻和 body 级菜单定位；经典与层叠玻璃布局不变。
- 修复数据分析子页签与统计卡片之间间距消失：页签关联生成的中间 tabpanel 现在复用分析容器的 grid 与 18px gap，保留嵌套页签语义、键盘操作和卡片内部布局。临时词典浏览器检查确认经典皮肤中文浅色词汇统计页、英文暗色 IPA 页的实际间距均为 18px；其余皮肤与响应式验收范围见交接文档。

### 新增

- 其他设置的“词条列表中显示原始标签”下方新增“筛选菜单中显示原始标签”：开启后，筛选菜单的词性胶囊直接显示原始标签，不套用标签显示替换；与词条列表的同类设置互相独立，默认关闭，旧词典外观不变。设置随词典保存，离开设置页时纳入未保存检查。筛选菜单的词性胶囊同时获得与词条列表标签相同的悬浮提示，列出原始标签和显示替换；“不限”和“无词性”不是标签，没有提示。浏览器已在临时词典中验证开关前后的胶囊文字、与列表设置互不影响、保存后重开设置页仍保持勾选，以及只改这一项时离开会弹出“保存 / 放弃 / 取消”。

### 改进

- 液态玻璃 Mail 布局的词条工具胶囊改为固定按钮位置，减少词根模式相关的误触：胶囊由居中改为靠左对齐；“全部展开／全部收起”常驻在词根模式按钮右侧，不在词根模式时禁用（图标降为 40% 不透明），不再在进入词根模式时插入；有筛选时词根模式按钮禁用并提示“清除筛选后可用”，不再直接消失。此前进入词根模式会让胶囊两侧各伸出约 42px、词根按钮左移，原位置变成“全部展开”。菜单触发器、词根模式组和新建之间加细分隔线，按钮间距由 2px 增至 4px。经典布局行为不变。浏览器已在液态玻璃浅色和暗色、1280／820／320px 下确认普通、词根模式、有筛选三种状态的按钮坐标一致，以及经典布局仍隐藏这些按钮；320px 时胶囊换成两行，词根组被拆在两行（位置仍稳定）。
- 词条排序和筛选里的词性不再使用浏览器原生下拉，三套皮肤共用应用自己的控件。排序菜单拆成“排序依据”（词形、编辑时间、创建时间）和“顺序”两组，各自打勾；顺序文字随依据变化（词形为 A → Z / Z → A，时间为“最新在前 / 最早在前”），不再出现含义不明的“正序 / 倒序”；从词形切到时间默认最新在前，两种时间之间切换保留当前顺序。经典布局在原下拉框的位置显示写有当前状态的文字按钮，工具栏版式不变；液态玻璃的 Mail 布局改用通用排序图标，修正原图标中“时钟 / 日历”无法区分编辑与创建、方向箭头与列表顶部内容不一致的问题。菜单支持方向键、Home、End、Esc 和 Tab，选中后立即生效并关闭；窄屏下与触发器右对齐，不超出抽屉。筛选菜单的词性改为可平铺的单选标签胶囊（方向键切换，Tab 进出），仍在点“应用”后生效。隐藏的原生 select 继续保存状态，排序值、筛选逻辑和事件不变。浏览器已检查三套皮肤、明暗主题、中英文、键盘操作，以及 320、480、768、1024、1440px 宽度下菜单位置和标签截断；悬停与点击使用自动化指针。

### 性能

- 液态玻璃的全部 floating 浮层改为固定使用 Q1 材质（`5.5px` CSS 模糊、原 tint、边框和阴影），不再生成折射贴图：搜索设置、筛选、排序、皮肤选择菜单、来源补全候选、右键菜单、各类 tooltip 和 toast。它们以文字为主，背后通常是信息密集的词条列表，折射会把卡片边框和滚动条拉成错位接缝；随内容变化尺寸的 tooltip、候选和 toast 还几乎每次出现都要重新生成贴图并从 Q1 跳到 Q3。Q3 现在只保留给导航、移动顶栏、列表搜索栏与工具栏背景和紧凑控件。浮层内的按钮随之按紧凑玻璃控件处理；删除 `app.js` 中已无作用的 toast、tooltip、右键菜单、来源候选、质量提示和词汇网络面板光学注册（后者在弹窗降级时遗漏）。
- 液态玻璃的信息/确认弹窗和词汇网络面板改为固定使用 Q1 材质（`7px` CSS 模糊、原 tint、边框和阴影），不再生成折射贴图，与词条详情外壳一致：它们面积最大、承载文字，背后是深色静止的遮罩，折射收益最低，且每次打开都会从 Q1 跳到 Q3。面板内的按钮随之按紧凑玻璃控件处理，与词条详情外壳内的按钮一致；删除 `app.js` 中三处已无作用的弹窗光学注册调用。浏览器已在液态玻璃暗色下确认词汇网络面板和确认弹窗的材质、内部按钮与焦点。
- 液态玻璃 RGB 色散改为所有角色默认关闭，只在代码中保留为可选项（`chromaticDispersion: true` 才启用）。按滤镜实际偏移推算，大表面红蓝最大错位约 1.4–2.6px，又发生在已模糊 σ 3–7px 的背景上，默认背景下基本不可见，却占大表面滤镜 12 个节点中的 8 个；导航、菜单、tooltip、toast 和弹窗现在与紧凑控件一样只做一次位移。液态玻璃规范同步删去“轻微色散”的设计目标，并更正前一天“紧凑控件红蓝约差 1px”的估算（实为约 0.5px）。Lab 的色散开关留待升级为材质工作台时接入。帧耗时和画面差异尚未实测。

## 2026-10-01

### 改进

- 词条详情去掉多层嵌套框：只保留一层详情外壳，释义条目、例句、释义备注和形态组不再各自加框；释义编号改为普通数字，例句保留唯一的浅色底块，形态组之间用细线分隔。三套皮肤共用同一套分区结构，用不同的分隔方式区分：经典保留带边框的分区卡片；层叠玻璃改为无边框的半透明玻璃带，上沿有内侧高光、下沿有暗边和轻投影，带间留缝透出玻璃外壳；液态玻璃只在一整片玻璃内用细线分隔分区。可局部编辑分区的悬浮和编辑态也按皮肤区分：经典改变边框颜色，层叠玻璃让玻璃带变亮，液态玻璃显示浅色底；编辑态比悬浮更明显。分区间距、内边距和外扩量作为例外进入皮肤 token（见 `docs/STYLE_SKIN_PLAN.md`），样式契约随之改为检查分区规则消费这些 token。浏览器验收范围和未检查项见交接文档。
- Liquid Glass Lab 只保留生产光学引擎：删除 SDF Baseline（`lib/liquid-glass-sdf-baseline.js` 及几何检查中的对应断言）和本机 Reference Baseline（`lib/liquid-glass-reference-baseline.js` 及 `.gitignore` 条目），移除渲染路径选择、两条 Baseline 的控件、滤镜宿主与样式，页面约从 2380 行减至 1820 行。此前页面强制要求被 Git 忽略的 Reference 模块，新克隆打开即报错，这一问题随之消除。README、液态玻璃规范同步更新；`THIRD_PARTY_NOTICES.md` 删除已不再分发的 `liquid-glass-web-react` MIT 声明，并补上此前漏列的 Lab 背景 `interior.jpg`（经核实为 Spacejoy 在 Unsplash 发布的“White and brown living room set”，Unsplash License），删除内容重复的 `assets/liquid-glass-lab/README.md`，五张背景图的许可、作者、原始页面以及“直接取自 `archisvaze/liquid-glass` 参考项目”的来源统一记录在 `THIRD_PARTY_NOTICES.md`。

### 修复

- 修复语言文档自动保存清掉请求期间新输入的问题（A01）：沿用语料的串行保存循环，响应只更新已保存基线，保留草稿并补存后续输入，不重绘编辑器；保存失败保留草稿，旧词典响应不清理当前词典草稿。浏览器已检查中英文、经典皮肤明暗主题下的编辑选择、焦点，以及长文档滚动和保存后撤销；请求交错、回退到旧内容、词典切换和失败重试通过隔离回归验证。
- 畸形 Host／URL 纳入请求错误边界，返回 400，避免未处理异常使服务退出（A09）；回归检查验证失败请求之后仍能读取正常 API。切换编辑的确认流程遇到异常时记录原始错误，仍阻止导航，正常取消不打印错误（C03）。

### 性能

- 液态玻璃的边缘高光移出背景滤镜：高光只取决于表面形状和光源，现由 Worker 烘焙成带透明度的高光图，作为表面背景图层画在 tint 之上，背景滚动或变化时不再重算；只有光源改变（目前只有 Lab）才重新烘焙。紧凑 relationship 表面同时关闭 RGB 色散（4px 位移下红蓝只差约 0.5px，与宽度无关），只做一次位移。浏览器中导航等大表面的背景滤镜从约 22 个节点降到 12 个，紧凑控件降到 4 个；帧耗时尚未测量。高光层序从 tint 之下改为 tint 之上，略亮，待目视确认。各页面实测注册为紧凑控件的表面高度均为 38–61px，窄屏下部分按钮拉伸到约 444px 宽，仍属薄型控件。
- 正写法筛选的 SQL 自定义函数改用已校验条件的共享 matcher，保留入口校验（C04），随后删除已无运行时调用方的旧 `orthographyMatches()` 及其吞错包装，模型检查改为先校验再匹配；关系索引删除无读取方的规范化 ID／词形映射及对应依赖，保留按原始 ID 解析来源、衍生关系和排序（C05）。语法检查、定向回归与 `node scripts/check-all.js` 通过；审计清单移除这五项。

### 文档

- 修订交接文档路线图：确立“同时最多两条线、第 2 阶段前不新开计划”的原则；第 0 阶段标记完成，依次列出数据一致性与本地安全边界、功能线（数据规范化、F5）、并行的界面线四个批次，以及第 3 阶段“音系与形态规则引擎”（合并 IPA 重写与形态 DSL v2，以造语工作流为设计重心，A10 归入该阶段）；列出待用户决定与明确搁置的事项。
- `AGENTS.md` 新增文档生命周期规则：长期契约与规范持续更新，一次性实施计划完成后迁出有效契约并删除，失效研究记录移入 `docs/archive/`。据此将已失效的 `LIQUID_GLASS_RESEARCH.md` 移入归档并标注非现行规范；`check-editor-saves.js` 注明其按函数边界截取 `app.js` 的前提。
- 新增浏览器调试片段 `scripts/liquid-glass-tint-probe.js`：在液态玻璃皮肤下粘贴到控制台，即可按比例缩放 7 个角色表面的 tint、轮换 Lab 背景照片、切换明暗主题，用于验证规范 13.19 的“低 tint／无 tint”方向；运行时读取皮肤原值，刷新或关闭即恢复，不进入应用与 `check-all`。已在临时数据目录下验证明暗主题切换、照片覆盖和关闭清理。
- 液态玻璃规范新增 13.19“tint 与玻璃感”待验证方向：对比 Apple regular 玻璃的自适应明暗压缩与本项目静态均匀叠色，记录照片背景测试中参数不变而玻璃感明显增强的观察，列出背景细节、玻璃面积、折射前模糊和静态高光等其他因素，提出以明暗压缩代替叠色、按表面类型区分 tint，并给出 Lab 对照方法。
- 液态玻璃规范补充 LQ-7 性能上限分析（折射真实 DOM 只能走 `backdrop-filter` 加 SVG 滤镜，成本随可见光学面积、滤镜节点数和背景变化频率增长）与五项待实测的优化候选；记录 SDF 已完全放弃，不再作为生产替换选项。Lab 复评：确认新克隆因强制依赖被忽略的 Reference 模块而无法打开，Lab 落后于紧凑角色与 tinted／solid；整理方向为生产材质工作台，SDF 路径待移除。
- Style Skin Plan 新增普通控件材质职责收尾与视觉定稿计划：对照代码确认语义属性和状态出口已基本就位，剩余 `.secondary-button` 直接写死材质、阴影由类名决定、无语义后备规则和光学注册改变阴影四项；分为材质收尾、控件对照页（与 Lab 外观对照合并，浏览器内自检）、视觉定稿、层叠玻璃特色设计四批。交接文档路线图增加界面轨道。
- 新增长期维护的 `docs/AUDIT_OPEN_ISSUES.md`，作为审计、安全审计与技术债复查中未解决问题的唯一清单：整理 2026-09-26 外部审计及此前审计的遗留问题，并对照当前代码校正保存、HTTP 安全、质量算法和局部保存成本的描述；合并交接文档中的代码审查、完整快照消费者和两轮过度防御复查条目，IPA 前后文条件的锚点、静默降级与执行时间问题合并为一项；剔除已修复的词根分组问题，单列待测风险并给出处理顺序。交接文档只保留入口。本次未修改应用代码。
- 修订 `AGENTS.md` 的实体 ID 不变量：全局唯一保留为数据约定，由“类型前缀加 UUID”的生成规则、导入与旧格式转换时的完整校验，以及数据库约束和事务共同保证；普通保存只对数据库无法保证的范围做局部检查（形态提交内的重复、语料模块内部），新建不得覆盖已有实体，不再为随机 UUID 碰撞扫描无关模块，也不对程序自身的当前模型反复规范化和校验。
- 数据规范化修复计划新增阶段 4：普通保存不再做跨类型 ID 扫描，改为上述局部检查，保存路径随之按需读取模块；同时记录语料父级关系目前只由前端校验的现状缺口。

## 2026-09-30

### 新增

- 新增只读端点 `POST /api/dictionaries/:id/source-candidates/query`：复用词形搜索 projection、查询规范化与共享 matcher 返回来源候选，命中集合与只启用词形字段的词条列表搜索一致；按完全相等、前缀、包含、其余 fuzzy 分层排序，每次最多 50 项并返回总数，候选项为词条摘要 DTO。

### 改进

- 来源补全改由服务端提供候选，不再扫描前端词典快照，也不再固定截断为六项。候选单行显示词性与首条释义，首条释义相同的同形词改用第一条不同的释义；超过 50 项时提示继续输入。
- 补全键盘与鼠标行为统一：打开时不预选；鼠标移动与方向键共用同一个当前项，以唯一高亮显示；Enter 只绑定明确的当前项，没有当前项时保留文本且不提交表单；Tab 只移动焦点；Esc 关闭候选并保留文本；输入法组字期间不查询、不拦截确认键；输入变化后旧候选立即失效。选中行改为浅色调高亮，各皮肤与明暗主题下文字对比度均高于 10:1。
- 来源卡片与浏览态来源链接改用词条摘要：同一处出现同形来源时以“词性 释义”区分，界面不再显示 ID。
- 词汇网络节点、来源链接、来源卡片与衍生词卡片共用同一词条悬浮卡片；原“词汇网络悬浮卡片的多义项显示”设置改为统一的“词条悬浮卡片的多义项显示”（数据字段不变）。完整编辑态的只读衍生词卡片可用 Tab 聚焦查看悬浮卡片，但不跳转。
- 移除词条编辑页右上角的“新建词条”按钮和其他九个页面的“返回编辑器”按钮：新建词条统一从词条列表工具栏的“+”开始（移动端顶栏“+”与 `Ctrl`/`Cmd` + `Enter` 不变），桌面端收起词条列表时在列表开关旁显示“+”以保留可见入口；返回词条编辑统一通过工具导航，只剩返回按钮的空操作栏一并删除。

### 修复

- 修复词根模式在共享祖先和循环引用下的错误分组：此前从两条路径追溯到同一词根的词条会把其中一个中间词误作词根并单独成组，且误判对象随来源填写顺序变化；循环成员会出现在以自己为根的组内并多计一个衍生词，已有外部词根的循环成员也会各自成组。现在分组由新的共享模块 `lib/etymology-graph-model.js` 按来源图的强连通分量计算，只取决于来源关系本身：中间词不再成组，无外部词根的循环中每个成员各自为根并互为衍生词，有外部词根的循环只归入该词根。词根模式、同根组、词根定位和词根家族排行随之修正；词条改名不再使词根拓扑失效。`entry-relations-model` 中旧的求根函数及其他无调用方的函数一并删除。30k 压测词典（无菱形）分组结果与修复前一致，拓扑构建约 108ms（修复前约 116ms）。
- 从词条列表右键“新建衍生条目”时，预填的来源卡片直接使用发起词条的摘要，与手动选择的卡片一样显示词条悬浮卡片和同形区分。
- 来源补全请求生命周期与契约对齐：输入法组字开始时取消待发和进行中的查询，组字结束后按最终文本重新查询；Esc 关闭、焦点离开和完整／局部编辑退出时取消进行中的请求，未返回的查询在重新聚焦时自动重发；控制器重置同时清除组字状态。

### 性能

- 30k 词条下来源候选查询中位数约 50ms（3 个字符以上），单字母约 86ms，均低于 100ms 输入防抖；候选排序改用共享 `Intl.Collator`，消除大量同分候选时逐次解析区域设置的开销。

### 文档

- 复评 GPT 编写的 `docs/DATA_NORMALIZATION_REPAIR_PLAN.md` 并就地改写：SQLite JSON 读取改为不吞错并沿用现有 `system_json_parse`，删除新错误码、顶层类型校验和过重验收；只读接口按需读取模块；前后端共享纯数据规则；settings 读取逐处收敛；复评取舍记录在文档内。初稿配套的一次性重构脚本未运行即删除。
- 交接文档记录两轮过度防御与重复代码复查（经 GPT 复核修正）及处理顺序，包括新发现的 IPA 前后文条件锚点缺陷；记录导航栏在矮窗口出现原生滚动条的三层方案，待视觉审查决定。
- 整理 `README.md`：功能列表收回到面向用户的层级并中英逐条对齐，移除已过期的“进行中”说明和液态玻璃光学参数、紧凑 Q3 实验、控件配方等实施细节（均已记录于 CHANGELOG 与皮肤规范文档）；运行、检查、实验页许可署名和数据存储说明合并精简，仓库内容补全 `lib/`、`scripts/`、`docs/` 与皮肤样式。
- 新增 `docs/ETYMOLOGY_GRAPH_PLAN.md`：确认词根拓扑在共享祖先（菱形）和循环引用下产生错误分组且结果依赖来源顺序，计划以来源图强连通分量分解的共享模块取代现有求根算法，并作为 F5-1 `source_cycle` 的前置；仅为计划，待确认决策后实施。
- 精简 `NEXT_IMPLEMENTATION_HANDOFF.md`：只保留接手入口、当前状态、进行中与待验收事项、待视觉审查、已知技术债和路线图。阶段 A 设计迁至 `docs/APP_SHELL_SPEC.md`，阶段 A+、C、D 计划分别迁至 `docs/TOUCH_FOCUS_A11Y_PLAN.md`、`docs/EXAMPLE_CORPUS_LINK_PLAN.md` 和 `docs/CORPUS_WORKSPACE_PLAN.md`（原文照录）；其余原内容含阶段 B 实施流水原样归档至 `docs/archive/HANDOFF_HISTORY.md` 并标注为非现行规范，拆分后逐行核对无遗漏。
- `AGENTS.md` 移除已不再使用的 FastCtx 与特定工具命令约定，改为与工具无关的文件、Shell 规则；明确提交不添加 AI 署名、默认在当前分支提交、测试端口仅复用确认使用临时数据与当前代码的实例、无法完成的 UI 检查须逐项列出，并规定交接文档不累积实施流水。

## 2026-09-29

### 文档

- 完成后端来源自动补全设计与方案复评：候选改为复用既有 lemma 搜索 projection、查询规范化与共享 matcher，使补全与列表搜索语义一致；固定上限加总数提示，不引入 cursor、翻页或会话缓存；同形词以发音、词性和简短释义区分，界面不展示 ID；明确异步 controller、Enter／Tab 与输入法修正及卡片同形区分。已关联 API 契约与交接文档。仅完成设计，端点、消歧 UI 和键盘行为调整尚未实装。

## 2026-09-27

### 修复

- 压力词典与形态验收词典生成器改为直接生成当前 `{ entryId, text }` 来源引用，已知来源绑定精确目标 ID，未收录来源保留纯文本；修复压力生成器因旧字符串来源触发 `invalid_source_reference` 的问题。新增生成器回归检查并接入完整检查，覆盖确定性、来源目标与去重、JSON 输出和 SQLite 往返，不依赖旧格式导入自动修复。默认 10,000 词条压力生成和完整检查通过，未修改 schema 或真实数据。

## 2026-09-24

### 修复

- 液态 tinted／solid 的默认、悬浮和按下阴影统一接入中性 control 材质，不再仅对独立 Q3 生效；父玻璃内按钮不再回退到 action 的固定 inset 高光与内凹阴影。独立 compact 保留轻微外投影，其他皮肤与光学参数不变。样式契约和完整检查通过，视觉待手动验收。

### 实验

- solid 玻璃通透度试调：浅色默认覆盖率改为 82%，暗色改为 75% 并减少混黑；hover／pressed 逐级提高覆盖率，边框改为弱透射同色边。分段选中态同步复用，tinted 与 compact 光学参数不变；减少透明度和无 blur 的交互底保持不透明。样式契约、完整检查通过，实际玻璃感和复杂背景文字对比待手动验收。

- 液态玻璃新增 tinted 浅染色与 solid 高密度有色材质，通过统一语义入口一次性接入符合条件的按钮／label，包括当前词典状态展示；Q3 父表面内仍只使用材质、不重复折射。compact 光学参数与几何缓存键不变，动态语义属性纳入资格监听。文档／语料分段选中复用 solid 材质，保留单光学外壳与中性分隔线。语法、样式契约及完整检查通过，未进行浏览器视觉验收，明暗与辅助模式效果待用户确认。

## 2026-09-23

### 修复

- 文档／语料分段控件的分隔线改为独立中性装饰线，不再被选中按钮边框染色；未选中项恢复透明底，露出整组材质。保留原有尺寸、选中配方、交互与 Q3 范围。样式契约和完整检查通过，未运行浏览器视觉验收。

### 改进

- 内容折叠、整个词条列表展开／收起、移动导航／列表、导航收起与皮肤菜单接入 neutral 和共享展开状态出口，保留箭头、布局与原有 Q3 范围。词根模式复用 selected 配方，统一固定名称和跨布局 aria-pressed；主题保留 toggle 语义，以太阳／月亮表达状态，不使用常驻选中亮底；语言切换仍是普通命令。导航控件保留各皮肤专属材质与按压行为，清理被替代的独立状态配色和阴影。语法、样式契约及完整检查通过；未运行浏览器验收，视觉效果待用户检查。

## 2026-09-22

### 改进

- B/I/SC、文档／语料分段控件及分析／质量页签接入统一 selected/checked 组合配方，复用 current 颜色／阴影出口，移除被替代的选中配色；保留原生 checkbox，分段选择补齐单选组语义，页签补齐面板关联、方向键移焦、手动激活、禁用跳过及重绘焦点恢复。未扩展 Q3 或改动业务查询逻辑；语法、键盘逻辑、样式契约及完整检查通过，未进行浏览器视觉与辅助技术验收。

- 补齐普通 neutral 的独立展开与按下底色、outline 的按下染色；保留 Mail 与 Q3 既有交互层次。按钮阴影接入共享 current 状态出口，复用各皮肤 action/control 阴影 token，禁用统一解析为无阴影；清理已迁移主／次操作的独立阴影状态写法，未迁移次级控件补齐 disabled/aria-disabled 排除。未改动光学算法、注册范围或选中态；语法、完整检查及 diff 检查通过，浏览器视觉待用户验收。

## 2026-09-21

### 修复

- 词条右键菜单的危险项分隔线改为独立 separator，与按钮悬浮／键盘焦点底色分离；删除项恢复完整圆角，三套皮肤共用，删除行为和 Q3 范围不变。语法、完整检查及 diff 检查通过，视觉待用户验收。

- 修复语义接口迁移后 Mail 新建词条快捷按钮出现厚重独立底色：内部控件消费共享玻璃外壳，默认透明并保留语义边框及轻染色交互。修复词典“当前”的灰字，保留选中状态前景/底色配对；其他禁用 solid 操作统一使用中性底与清晰文字，而非只灰化文字。未改变 Q3 注册、布局或业务；配色矩阵、样式契约、完整检查及 diff 检查通过，浏览器视觉待用户验收。

### 改进

- 第二类普通命令接入统一 neutral 状态：搜索清除、搜索设置／排序／筛选触发器、全部展开／收起、手动／自动形态切换及完整／局部 IPA 键盘。保留 Mail 共享外壳和键帽几何；搜索清除默认透明，配置生效用强调色文字／边框、弹层展开用持续底色区分，hover／按下继续增强。未扩大 Q3 范围；语法、完整检查和 diff 检查通过，浏览器视觉及键盘验收待用户完成。

- 完成第一类普通按钮的 neutral 迁移，覆盖词条操作、返回、词典管理、分析重试／质量、信息说明、形态排序／尺寸、标签排序及弹窗和搜索／筛选面板内普通操作；复用统一状态出口，移除信息按钮旧绿色 hover。导入 JSON 保留原生文件输入并补齐可聚焦隐藏方式及外层焦点环。未扩大 Q3 范围，不迁移第 2 类特殊控件；语法、完整检查及 diff 检查通过，明暗／中英文及浏览器视觉键盘验收待用户完成。

- 移除完整编辑的“清空”入口、专用草稿重置函数、事件绑定及中英文翻译，避免绕过未保存检查直接丢弃草稿并退出当前词条。保留取消编辑与受保护的新建词条流程，其他清除操作不变；语法、完整检查及 diff 检查通过。

- 语义按钮统一解析 default/hover/pressed/disabled 当前配色，液态 neutral/outline 复用解析结果，删除独立的 outline 状态切换；玻璃 hover/pressed 染色调整为 18%/28%，中性控件不染绿。语料层／单元上下移动按钮首批迁移 neutral，移除重复图标交互规则，保留禁用、布局和 Q3 范围。未迁移 selected/checked 与 tinted/solid 光学配方；语法、完整检查及 diff 检查通过，浏览器视觉由用户验收。

- 控件语义接口按有效配方收束：neutral 使用不带 emphasis 的单一中性底配方，accent/danger 明确选择 outline、tinted 或 solid；移除 plain，恢复 accent/tinted，不再将消费者数量作为配方有效性的唯一依据。契约校验合法组合、三套皮肤明暗配色、动态声明及确认弹窗；未批量迁移控件或改变 Q3 资格，不包含语料 hover 强度调整。语法、完整检查及 diff 检查通过，新增配方视觉待迁移后验收。

- 液态玻璃为完整／局部添加释义、释义可选字段、搜索标准化添加规则及语料解除关联放开紧凑 Q3 资格：仅允许旧 additive/danger 类中匹配 accent/outline 或 danger/outline 的控件，继续排除 Q3 父表面内部及其他强调档。复用既有 outline 配色、注册和缓存；语法、完整检查及 diff 检查通过，视觉待用户验收。

- 语料删除属性与放弃更改统一使用 danger/tinted，清除筛选使用 danger/outline；移除被语义接口替代的清除筛选实色悬浮、阴影及危险弱底兜底规则，保留业务、布局与既有 Q3 范围。语法、样式契约、完整检查及 diff 检查通过，浏览器视觉待用户验收。

- 添加 IPA 映射、语料属性／层、关联单元统一接入 accent/outline；移动与列表新建、筛选刷新／切换图标按钮改用标准 outline，移除悬浮实绿底与反差文字特例。液态皮肤仅为已注册的语义 outline 补齐中性透视材质及语义边框／交互 tint，保留现有 Q3 范围，红色清除筛选及其他强调档不动。语法、完整检查和 diff 检查通过，浏览器视觉待用户验收。

- 删除未被界面或运行期引用的“添加重音映射 / Add Stress Mapping”旧翻译项；现有 IPA 映射功能不变。

## 2026-09-20

### 改进

- 控件语义接口完成第一批迁移：危险弱底的删除／移除、强调描边的添加、主要实色操作及危险实色操作，覆盖静态入口、完整／局部编辑和动态模板；确认按钮在危险确认、普通确认与保存提示之间同步重置语义色。清理已迁移主操作的重复颜色规则；添加按钮统一使用标准 outline 中性底，IPA 批量按钮统一使用标准 solid，删除透明底及同色边框特例。布局、业务和 Q3 接入范围不变；语法、完整检查及 diff 检查通过，浏览器视觉待用户验收。

- 建立跨皮肤的控件 tone × emphasis 颜色语义接口，复用现有皮肤 token，在控件本身解析局部配色别名；删除层与解除关联首批消费，清理对应专用配色规则，保留尺寸、外观配方及原有 Q3 排除状态。其余组件与 Q3 覆盖边框／交互色的问题不在本批迁移；新增三套皮肤明暗配色矩阵检查。语法、完整检查和 diff 检查通过，未进行浏览器视觉验收。

- 三套皮肤的语料删除层使用垃圾桶轮廓图标及危险浅红底；解除单元关联使用解链图标、红边中性底，悬浮时浅红底，中文提示明确为“解除关联”。保留原 34px 按钮尺寸及删除确认／仅解除关联的行为，两者均不启用 Q3；不调整 Q3 对边框与交互色的覆盖规则。语法及样式契约检查通过，视觉由用户验收。

- 词根与形态表的内容级折叠按钮统一为 30px 圆角方形、18px SVG 箭头及 160ms 旋转，共用皮肤圆角和中性材质 token；统一 hover、pressed、focus 和禁用反馈，保留业务位置与缩进，布局级按钮外观不变。

### 修复

- 补齐三套皮肤移动顶栏导航／词条列表按钮的悬浮底色、边框和键盘焦点反馈，以及经典工具导航展开／收起按钮的可见反馈；增强液态暗色导航交互底色，保留原尺寸、按压规则和 Q3 排除边界。样式契约与 diff 检查通过，浏览器视觉由用户验收。

- 词根展开／收起时按虚拟行 key 原位更新仍在窗口内的词根行，保留折叠按钮、焦点及 Q3 资源，使箭头旋转不再因 DOM 重建被跳过；卡片数据继续刷新，移出窗口或切换查询上下文后正常回收，不延迟内容展开。语法及完整检查通过，实际动画由用户验收。

- 词根折叠补齐 aria-expanded，箭头方向直接消费该状态；减少动态规则正确覆盖导航内部箭头及两类内容折叠箭头。

### 实验

- 液态皮肤紧凑 Q3 改为组件类别统一接入，替换逐按钮 ID/action 白名单及重复 CSS；动态新增、移除和移动控件统一同步注册，清理词典管理、形态配置及局部编辑的专用接线。按父表面定义排除 Q3 嵌套（含 Mail 装饰外壳），不因 pending/fallback 临时开启子折射；Q1 详情外壳允许内部 Q3。普通控件兜底移除渐变与浮雕阴影，保留主操作、危险及 additive 专属设计。语法、完整检查通过，浏览器视觉由用户验收。

- 液态皮肤为完整／局部编辑取消、清空、词典配置／导出／设为当前／导入 JSON、完整／局部自动 IPA、手动／自动形态切换、查看质量结果和四类信息说明入口接入紧凑 Q3。导入保留文件输入触发结构；显式排除 Q3 弹窗、网络、导航及菜单容器内的按钮，动态重绘后同步表面。语法、完整检查和 diff 检查通过，视觉验收由用户完成。

- 液态皮肤内容级折叠按钮接入紧凑 Q3，复用已有参数和缓存；补齐词根虚拟列表窗口重建、清空，以及形态表增删重绘时的注册与释放，辅助模式关闭折射。浏览器视觉验收由用户完成。

## 2026-09-19

### 修复

- 修正液态玻璃 Q3 的 RGB 重组合成：三路颜色先在不透明域合并，再单次恢复绿色基准位移通道的 Alpha，避免半透明背景被 screen 重复累加覆盖率后发灰。保持贴图、位移、tint 和镜面参数不变；新增针对实际滤镜节点的透明／半透明／不透明与错位采样像素回归检查，语法及完整检查通过。Q1 外壳内的浏览器视觉复验由用户完成。

### 改进

- 液态玻璃普通输入框、select 和 textarea 改用中性高不透明度底色与细边框，移除控件渐变、内阴影和 backdrop 模糊；保留焦点反馈及 Mail 搜索栏的透明覆盖。工具排序卡片复用词条卡片的透明薄片底色、边框和轻外阴影，不增加 Q1/Q3 表面。经典与层叠玻璃不变；样式契约与 diff 检查通过，视觉验收由用户完成。
- 清理无消费者的 `.active-filter-exit-button` 旧样式，保留当前清除筛选按钮的类、ID、交互反馈及事件绑定。

### 实验

- 液态玻璃详情页编辑／词汇网络／定位按钮、词条列表开关和各页返回编辑器按钮接入紧凑 Q3；文档与语料模式控件按整个分段外壳接入，保留内部选中态。复用现有参数、缓存和辅助模式降级，来源引用与其他皮肤不变；浏览器视觉验收由用户完成。

- 液态玻璃完整编辑态的只读衍生卡片接入紧凑 Q3，复用查看态参数、全局缓存与辅助模式降级；异步关系重绘后同步表面注册与释放，不改变只读交互。语法、完整检查与 diff 检查通过，浏览器已确认中文暗色编辑态使用 Q3 动态滤镜；其余语言、主题及响应式组合未逐项验收。
- 液态玻璃将数据分析主／子页签及质量检查分类按钮纳入紧凑 Q3，复用衍生卡片参数和全局缓存；选中态只改变 tint、文字和边界，不改变光学几何。保留原有换行、计数和禁用行为，异步结果与页签重绘后统一同步表面，辅助模式使用实色。语法、完整检查与 diff 检查通过；浏览器最终验收因本地服务停止尚未完成。

### 文档

- Changelog 改为按实际完成日期即时记录，同日合并、不再保留 New 或按提交编号；提交时不改日期，历史记录保持原样。同步更新 AGENTS.md，明确实验、验收受限及撤回记录规则。

## 2026-09-18

### 实验

- 液态玻璃查看态衍生卡片试验紧凑 Q3：8px bezel、4px 最大位移、1px 光学模糊，移除控件渐变，复用全局精确几何缓存和在途去重；异步关系更新时同步注册与释放。完整编辑态、来源和词条列表不变，失败回退 Q1、辅助模式使用实色。

- 液态玻璃词条列表卡片试用透明薄片材质：明暗底色不透明度降为 62%/64%，增加低对比细边界并改用短浅外阴影；普通、词根和派生卡片统一覆盖，hover 略微增实、选中态保留强调色边界与淡色底。文字透明度不变，不新增模糊、折射或光学缓存，减少透明度与强制高对比继续使用实色材质。

### 修复

- 来源卡片删除按钮改用固定尺寸 SVG 叉号，通过网格双轴居中，消除字体基线引起的视觉偏移；保留按钮的无障碍名称和原有删除行为。
- 禁止词条将自己作为来源：完整/局部编辑补全排除自身，添加及保存层阻止自引用；JSON 导入（含旧字段转换后）同样校验，返回 `self_source_reference` 且不写入。同形不同 ID 和纯文本不受影响，多词条循环仍由质量检查报告。
- 从未绑定来源创建词条时，创建与原来源 ID 回填在同一事务内完成；支持同文本项精确定位，过期上下文报冲突并完整回滚。前端同步刷新原词条与新来源，取消不产生关联。回归新建衍生词的精确 ID 预填与反向链接，覆盖同形来源。
- 来源引用按目标 ID 防重：完整/局部编辑补全排除已选目标，添加时再次检查，保存层以 `duplicate_source_target` 拒绝重复且不写入。JSON 导入保留首次引用并报告修复；同形不同 ID 与纯文本不合并，已有重复数据仍可打开并手动移除。
- 修复完整编辑与词源局部编辑中点击来源区域空白、标题或引用卡片正文误删除来源：复合区域改用普通容器，标题显式关联输入框，非交互区域只聚焦输入；保留删除按钮和自动补全的正常操作。

### 文档

- 补充来源编辑与操作契约：上方引用卡片排序、输入框内纯文本、引用优先的统一顺序、重复目标约束、创建来源回填与衍生词流程，以及具体交互验收；区分已实装功能和仍待改进的补全消歧。

### 改进

- 来源引用卡片改为紧凑弱边框标签，降低底色和文字的视觉重量；删除按钮平时只显示灰色 ×，悬停或键盘聚焦时显示淡红底与红色 ×，不再常驻嵌套方框。拖动行为和落点提示不变。
- 来源编辑器移除“词条引用”字样；纯文本始终留在输入框，引用卡片保留在上方。支持除删除按钮外整卡拖动与 Alt+方向键排序，以卡片间隙/边缘插入线提示落点。保存、浏览、关系响应和导出统一为引用在前、文本在后，各组内部保序。
- 来源改为显式词条 ID 引用或未绑定纯文本；同名词条可精确选择，改名保持绑定，删除目标保留来源文本，不再运行期按同名自动关联。词根、词汇网络、搜索和质量检查统一消费来源引用。
- 完整编辑和词源局部编辑将已选词条显示为不可逐字编辑的引用卡片，只能整项移除；未绑定纯文本使用普通输入框编辑。

### 安全与兼容性

- 旧 JSON 来源在导入边界转换：精确 ID 或唯一词形匹配才绑定，歧义/缺失保留文本并报告。仅更新当前 SQLite 结构，不增加迁移链、不更新 schema 版本号；旧数据库需通过 JSON 在新结构数据库中重新导入。

## 2026-09-11

### 修复

- 修复液态玻璃启动解除隐藏后永久停在 pending/Q1：引擎按帧合并已注册表面及祖先的可见性/样式变化检查，无尺寸变化也能恢复。几何过渡结束或取消后核对最终参数并取消多余 resize 等待，覆盖宽高、圆角、padding 和网格；纯位移/透明度不触发光学更新，换肤清理观察器与待处理帧。
- Q3 引擎统一注册、重显、参数更新与 resize 的资源解析：精确缓存命中同步替换滤镜，不经过 Q1/pending 或 80ms 等待；先领取新资源再释放旧引用。未命中的连续 resize 保留合并，在途任务直接共享，旧几何不继续挂载；保留精确缓存键、异步提交校验及会话清理。
- 液态 Mail 工具胶囊水平居中，内容宽度变化时保持中心位置不变，向左右两侧伸缩；搜索框仍撑满列表。

### 改进

- 液态 Mail 布局保持搜索框撑满列表，工具胶囊改为按内容宽度伸缩且不超过列表；词根模式的全部展开/收起紧邻模式按钮，新建始终排在末尾，显示和键盘顺序一致。其他两套皮肤保持原布局。
- 液态玻璃右侧词条详情与完整编辑外壳固定使用 Q1：保留原 tint、边框、阴影及 `4px` blur / `1.09×` 饱和度，不再注册 Q3 光学表面或生成贴图；辅助模式继续使用实色降级。其他 Q3 表面和 Lab 光学预设保持不变。

## 2026-09-07

### 修复

- 修复液态 Mail 工具栏弹层被词条详情遮挡：搜索设置、筛选和排序菜单直接挂载到 body，菜单自身使用全局浮层层级，不抬高列表或工具栏，也不添加全屏浮层容器。滚动仅重新定位，失焦及 Tab 不关闭；外部点击和 Escape 可关闭，执行操作、切换菜单/皮肤及隐藏所属工作区时正常清理。退出 Mail 后恢复原节点位置与定位规则，经典和层叠玻璃保留原布局。

### 改进

- 仅液态玻璃启用 Mail 式词条工作区：摘要列表搭配宽详情区，搜索框与下方工具胶囊撑满列表宽度并分别使用 continuous Q3。搜索设置移入胶囊；排序使用一个六态图标按钮，菜单采用无独立按钮边框/阴影的文字行及选中勾选，支持键盘选择。词根模式临时扩充同一工具栏，容纳全部展开/收起，窄屏允许在同一玻璃内换行；筛选状态仍保留独立文字行。搜索设置/筛选面板独立定宽并按视口定位，不随胶囊内容收缩。Q1/Q0 降级及弹层独立采样保持不变。
- 布局变体与材质分离：复用原控件、事件、排序状态和虚拟列表，经典与层叠玻璃仍使用原布局；换肤时恢复原位置与原生排序 select，并重新测量列表。后续皮肤可独立选择 Mail 布局，不必同时采用液态玻璃材质；不新增持久化布局偏好。

## 2026-09-05

### 修复

- 修复 Q3 尺寸、缓存身份与异步提交：注册、ResizeObserver 与贴图生成统一使用不受 transform 入场动画影响的布局 border-box，保留真实小数尺寸；资源键改用规范化后的精确光学参数，避免相邻尺寸复用首次请求的不同输出。隐藏、注销及参数失效统一取消表面领取资格，资源提交前复核当前注册、可见性与参数，旧任务不能重新激活隐藏面或覆盖新几何；相同参数继续共享在途任务与会话 LRU，真实 resize 保留 80ms 合并。

## 2026-08-22

### 改进

- 收束液态玻璃 Q1/Q3 表面语义：将此前误以 `q3` 命名、实际已由两级共享的 navigation、drawer、mobile-bar、focus、floating、tooltip 与 modal tint 改为质量无关的 surface tint；全部正式表面统一映射 `--liquid-glass-surface-tint` 与 `--liquid-glass-surface-q1-filter`，运行期 `pending/fallback` 由单一 Q1 规则消费，Q3 ready 只替换动态光学 filter。边框和阴影继续作为两级共用组件材质常驻，不新增 DOM、表面覆盖或搜索栏特例。

### 修复

- Liquid Glass Lab 的 Product 全局超椭圆现在由 normal/rim 贴图 Alpha 携带真实 Lamé 外轮廓，并在 SVG filter 内对 RGB 折射与 specular 的最终合成结果执行 `in` 裁切；矩形 `feGaussianBlur` 输入不再向四角输出额外模糊，也不增加 CSS mask 合成层。局部超椭圆继续使用原生边框轮廓，bezel 与主体默认圆角路径不受影响。

### 性能

- 修复 Q3 临时表面的缓存生命周期：引擎记录注册时的真实 border-box 尺寸并忽略 ResizeObserver 首次同尺寸回报，避免右键菜单等显式浮层发生“立即生成后又失效、80ms 后再次领取”的重复路径；长期隐藏的筛选与搜索范围菜单从 `0×0` 恢复时立即查询会话 LRU，缓存命中不再等待 resize 防抖。只有两个非零尺寸之间的真实变化继续使用 80ms 合并，隐藏表面仍释放引用并作为 LRU 淘汰候选；资源键改为只描述最终光学输出，参数等价的不同角色不再重复占用贴图与滤镜。

## 2026-08-21 (5)

### 改进

- 重做液态玻璃 Q1 基线：continuous、focus、floating 与 modal 现在分别复用同角色 Q3 的 tint、`3/4/5.5/7px` 模糊、饱和度、边框和阴影参数，仅省略几何位移、RGB 色散与环境镜面；等待、尺寸变化和能力不足时不再跳到一套明显更厚、更浑浊的旧材质。Liquid Glass Lab 同步加入真实 Q3/Q1 质量切换，保留当前几何、预设和外观角色，Q1 停止贴图生成并可从隔离探针读取正式 Q1 外观。
- 液态玻璃浅色主题的全部正式 backdrop 表面统一采用与 Neutral Lab 相同的低对比深青边界 `rgba(9, 48, 57, 0.18)`，替代各角色原有的高透明白边；规则同时覆盖 Q1 等待与 Q3 ready 状态，但不改变暗色边界、micro 控件或导航内部按钮，避免光学资源就绪时出现边框跳变。
- Liquid Glass Lab 的 Product 外观对照新增与光学预设独立的 `Neutral Lab / Product Q3` 来源轴：正式模式通过隔离的桌面与移动样式探针加载当前 `theme-liquid-glass.css` 和 `styles.css`，直接镜像 Navigation、drawer、mobile bar、查看/编辑 Focus、floating、rich/quality tooltip、toast、modal 与 network 的真实计算 tint、边框、完整阴影和前景色，不在 Lab 复制主题数值。共享几何、padding、背景场景及 modal/network 遮罩保持不变；正式来源下 tint 滑杆锁定，外观切换不重建贴图或改变缓存键，探针失败则明确退回 Neutral Lab。

## 2026-08-21 (4)

### 改进

- Liquid Glass Lab 默认打开 Product Engine 及其 Focus 参数，不再先进入本机可选的 Reference Baseline；初始预览表面、控制面板和重置按钮状态同步，Reference 与 SDF 仍可从渲染路径下拉框切换。
- 删除已被独立 Liquid Glass Lab 取代的主体 `?liquid-glass-diagnostics=1` 旧诊断表面及其引擎生命周期和皮肤样式；Lab 的 Product 路径新增“完整合成、仅光学、光学＋tint、仅外观层”快捷对照，并可独立旁路动态光学、中性 tint、1px 边框和外部阴影。外观切换不重建贴图或清空缓存，后续可以在相同几何与背景下定位正式角色包装对光学观感的影响。

## 2026-08-21 (3)

### 改进

- 删除已经失去主体消费者的单边光学模式：Product 几何、缓存、正式表面注册和 Lab 不再提供“仅右边/仅下边”，所有液态玻璃表面统一按完整外轮廓生成四边折射与法线贴图。
- 清理 Liquid Glass Lab 重复的“引擎角色”字段：continuous/focus/floating/modal 仅作为参数预设，Product 实验表面统一注册为独立 `diagnostic` 角色；Custom 状态恢复默认值时回到最近一次预设，不再让角色和展开后的参数产生两套互相覆盖的控制入口。
- Liquid Glass Lab 新增共享外轮廓模型选择：Product 与 SDF 可比较“直边＋超椭圆角”和由整张表面 Lamé 方程定义的全局超椭圆，Reference 继续保持来源传统圆角；角部模型在指数 `2` 时复用 Round 快速路径，全局模型在指数 `2` 时为椭圆。圆角半径滑杆同时删除 `120px` 人为封顶，改为随共享宽高收束到短边一半；Product/SDF 全局模型不消费 radius，但会保留其值供切回角部模型。

### 修复

- 重写 Product Engine 的宽边带方向场：精确 rounded-rect/superellipse 外轮廓继续决定边界和 rim，位移图与 normal/rim 图改为共享从真实边界法线平滑过渡到四边全支撑有理势场的连续方向，光学带外写入中性法线，不再由硬截断 edge influence 形成斜向分区；贴图生成同时复用 256 点折射 LUT，避免逐像素重复执行 Snell 幂运算。

## 2026-08-21 (2)

### 改进

- Liquid Glass Lab 新增三条路径共享保留的外轮廓选择：Product 与 SDF 可在传统圆角和指数 `2–8` 的 superellipse 之间比较，并让 CSS 裁切与贴图几何保持一致；本机 Reference Baseline 继续使用来源传统圆角并明确提示不支持。该实验不接入主体皮肤，Reference 与 SDF 也不再作为主体光学后端。

## 2026-08-21

### 改进

- Liquid Glass Lab 的默认背景参照改为室内照片，打开实验页即可直接观察真实明暗边界和细节经过玻璃表面的折射。
- Liquid Glass Lab 将宽度、高度和圆角提升为三条渲染路径共用的表面几何参数；切换 Product Engine、Reference Baseline 与 SDF Baseline，以及恢复任一模型默认值时均保持当前几何，SDF 圆角比较快捷方式同步操作共享圆角。
- Liquid Glass Lab 的 SDF Controlled Comparisons 新增“Ref 趋近 · 光学”和“Ref 趋近 · +外观”临时快捷方式：两者共享同一组趋近 Reference 的高质量、宽边带、强位移 SDF 参数，并仅为对齐单路 Reference 关闭 RGB 色散；后者只额外复用当前 Reference tint 与内外阴影，便于直接分辨算法和外观包装各自造成的视觉差距。

### 修复

- Liquid Glass Lab 的诊断贴图预览不再被强制拉伸为固定 `2.2:1` 或使用像素化缩放；Product/Reference 贴图现在按实际表面比例显示，SDF 方形贴图保持方形，极端纵横比只限制最大展示尺寸而不改变比例。

## 2026-08-20

### 改进

- 将液态玻璃导航从贴边整高侧栏重构为一张悬浮于全宽应用画布上的内嵌连续光学卡片：桌面展开与 rail、移动顶栏和抽屉均保留视口间距、完整圆角与四边几何折射，浅色导航改用与当前主题一致的明亮 regular glass；目的地保持平面行，active 保持非光学胶囊，底部命令改为分隔线分组而非嵌套卡片。尺寸变化时会立即释放旧几何并暂回普通玻璃，稳定后再生成精确贴图，避免宽度动效拉伸过期边缘；经典与层叠玻璃不受影响。
- 将无再分发许可的 Liquid Glass 逐行 Reference Baseline 从全部可达 Git 历史中移除，并以精确 `.gitignore` 路径保留为开发者本机研究材料。此前一并清理的四张参考背景已通过 Google Lens 找到独立原始来源，确认三张适用 Unsplash License、一张适用 Pexels License；图片按内容语义改名并从当前版本重新纳入跟踪，逐张作者、原始页面和许可记录同步补齐。
- Liquid Glass Lab 的场景选择器新增五张本地背景图：室内、Diamond Valley Lake 花丛、Whangarei Falls 栈桥、浅水岩石和草地人物。图片按选择加载，可在相同拖动位置和参数下观察大块明暗面、细密纹理、强色彩边界及人物轮廓的折射；素材保持 Lab 研究专用，逐张记录 Unsplash/Pexels 来源与许可，不进入产品皮肤。

## 2026-08-18

### 改进

- 收束皮肤选择器预览的文件职责：共享组件样式只保留菜单、选项和缩略图框架，经典窗口、层叠玻璃叠片和液态玻璃色场分别迁入对应皮肤文件；三套目标规则保持无当前皮肤作用域，因此任意皮肤下仍会同时显示全部候选预览，计算样式和交互不变。样式契约同步验证共享框架与目标外观的所有权边界。
- 完成皮肤样式基础拆分：`theme-classic.css` 独立承载经典明暗材质，经典、层叠玻璃和液态玻璃分别完整拥有全部标准颜色、材质与圆角 token，液态玻璃不再暗中继承经典 tooltip、toast 或词汇网络值。失去职责的 `theme-tokens.css` 及其根级启动浅色默认已删除；五种角色圆角由每套皮肤独立定义，当前数值保持不变，局部小圆角、液态导航专属层级和独立 Lab 也不受影响。四个没有消费者的历史 token 同步删除，样式契约改为验证完整皮肤所有权和角色圆角消费者，不限制各皮肤以后采用不同值。

## 2026-08-17

### 改进

- 收束液态玻璃工具导航的内部层级：桌面展开栏、rail 与移动抽屉继续共用唯一 continuous Q3 表面，普通工具行改为透明平面列表，hover 使用低透明状态底，active 使用无独立折射、无固定渐变和无外阴影的单色胶囊；底部皮肤、主题和语言命令合并为一个静态组合控件，导航行 pressed 不再位移。改动不增加滤镜、表面注册、监听器或动画帧，减少动态、减少透明度和强制颜色路径同步保留。
- Liquid Glass Lab 的 SDF 面板新增受控比较快捷方式：可一键恢复来源默认、隔离纯折射，并比较 Q128/Q1024、`depth: 30`、线性/球顶梯度和 `radius: 20/100`；每个实验预设都从相同默认值重建，纯折射系列统一关闭 glow、edge highlight 与 specular，避免要求人工逐项复原参数或把残留状态误当算法差异。

### 修复

- 清理玻璃按钮阶段泄漏到通用组件的 pressed 几何：主按钮、次按钮和危险按钮不再统一向下位移，只消费各皮肤的 pressed 阴影；导航目的地、皮肤、主题、语言和收起按钮改由皮肤 token 决定几何，经典与层叠玻璃在自身边界内缩放至 `0.985`，液态玻璃保持无缩放和位移。层叠玻璃同时修正高特异性 hover 阴影覆盖 pressed 阴影的问题，按住底部按钮不再扩大滚动范围且仍保留明确压力反馈。

## 2026-08-14

### 改进

- Liquid Glass Lab 新增隔离的 `SDF Baseline`：改编 MIT 许可 `PallavAg/liquid-glass-web-react` 的四象限圆角矩形 SDF、edge falloff、线性/球顶位移梯度、RGB 三路色散和 B 通道镜面合成，并保留来源的二值 Alpha 轮廓与方形贴图质量以供真实对照。三条路径共享背景、尺寸、圆角、拖动和读数；新基线不接入生产 Worker、角色 registry 或 LRU。新增第三方许可文本和研究记录，明确 Apple 仅公开设计/API、最初 Reference 来源未声明许可证，以及未经人工 Lab 验收的结果不得进入 Product Engine。
- Liquid Glass Lab 新增隔离的 `Reference Baseline` 渲染路径：以独立模块逐行移植 `archisvaze/liquid-glass` 当前 SVG 示例的 convex-squircle/Snell profile、全尺寸单路位移图、specular 图和原始 filter primitive 顺序，并保留其源默认参数；Lab 初始展示宽度独立设为可容纳示例文字的 `420px`。Lab 可即时切换 Baseline 与现有 Product Engine，贴图预览和状态读数随路径切换；参考实现不调用或改写生产几何、Worker、RGB 重组、角色注册与 LRU。
- 收束玻璃效果的样式与几何契约：删除 Lab 控件结构、精确 blur/bezel/tint/动画数值、旧滤镜与缓存标识符墓碑，以及将小圆角与宽 bezel、全宽 rim 误当长期不变量的断言；保留并改写为模块 API、主题分层、正式表面覆盖、辅助降级、单监听器、确定性贴图和字节预算回收等当前行为边界，避免后续光学算法修正被历史实现细节阻挡。
- 新增独立静态 `liquid-glass-lab.html`：直接复用生产几何、Worker、动态 SVG filter 和会话 LRU，可调角色、有效边、尺寸、圆角、bezel、厚度、IOR、位移、光学模糊、饱和度、tint、specular 与统一光源；提供连续色场/网格/色带/文字背景、Q3/Q1 与 effective bezel 状态、缓存统计及位移/法线贴图预览。预览卡片使用中性示例文字并支持舞台内合帧拖动，不再借用词典词条或展示 IPA/词性标签；实验页不接入产品导航、应用 API、词典数据或参数持久化，窄屏几何按舞台实际净宽收束。

### 性能

- 删除经典皮肤移动顶部栏不可见的 `12px` backdrop blur：该栏使用完全不透明的实色背景，模糊结果不会参与最终画面，只可能增加无意义的 backdrop 合成；层叠玻璃和液态玻璃继续使用各自显式定义的移动栏滤镜。

### 修复

- 修复 Liquid Glass Lab 浅色主题的通用 surface 阴影覆盖 Reference Baseline 来源外阴影的问题；Reference 现在在明暗场景下都使用来源项目的 `0 4px var(--reference-outer-shadow-blur) rgba(0,0,0,.18)`，不再混入 Product/Lab 的大面积投影。
- 移除 Liquid Glass Lab 的 SDF Baseline 上无来源的 tint、`1px` inset 边界与外阴影，使该路径默认只展示来源光学贴图经 Lab `backdrop-filter` 适配后的结果；Reference 和 Product 外观不变，减少透明度与强制颜色降级继续关闭光学伪元素。
- 修正三处共享辅助交互缺口：皮肤选择器键盘焦点环改用合法的焦点颜色 token；减少动态模式进一步关闭形态表、词根折叠箭头、质量问题提示和 toast 的空间位移 transition；Liquid Glass Lab 在减少透明度或强制颜色启用时不再只做 CSS 遮蔽，而会停止两条 Baseline 的 SVG/贴图及三条路径的诊断贴图生成，并让 Product Engine 实时切换至 Q0 实色降级。
- 修复 Liquid Glass Lab 在系统关闭透明效果时的暗色降级：Lab 的原生控件色彩模式现在与自身明暗主题同步；减少透明度使用主题化实色面板和文字，并完整关闭 Reference 的透明底色、滤镜及 tint/阴影伪元素，`Canvas` / `CanvasText` 仅保留给强制颜色模式，避免黑色玻璃与黑色文字叠加。
- 修正液态玻璃边缘的折射与镜面轮廓：位移沿负法线从玻璃内侧取样，外向法线继续只用于环境 specular；折射轮廓改为与参考项目一致的 128 采样 convex-squircle 截面和 Snell 路径，并在完整 effective bezel 内连续衰减，不再由快速归一化把有效折射压缩到最外数像素。specular 同样在完整 effective bezel 内连续衰减，不再保留未经验证的外侧 `18%` 人工限宽。几何缓存只存在于页面内存，新几何直接由有效边模型、effective bezel、尺寸和材质参数区分，不再维护无意义的版本字段。
- 修复液态玻璃四角可见斜线并恢复应用原有圆角：删除未提交批次新增的液态专用 `34/34/28/42px` 圆角覆盖，导航继续贴合应用边界，内容与浮层重新消费共享组件圆角；Lab 仍可独立调整圆角。几何层不再用最小圆角钳制整个表面的 bezel，continuous/focus/floating/modal 保留 `44/46/36/52px` 请求宽度；外轮廓使用真实组件圆角，宽边带重叠区平滑混合法线，避免 medial-axis 斜线。桌面导航与移动抽屉只生成右侧光学边，移动应用栏只生成下侧光学边；尺寸不足 `4px` 安全宽度的小表面稳定退回 Q1。缓存键和契约继续纳入有效边模型与 effective bezel。

## 2026-08-11

### 改进

- 校正液态玻璃 Q3 的正式光学主线：资源就绪表面现在只消费按实际几何生成的动态 URL filter，不再叠加角色级 `13–30px` 普通 blur；导航、抽屉、移动栏、当前词条、浮层、结构化 tooltip、modal 与词汇网络改用独立低透明中性 tint，并移除组件假渐变、固定方向彩色/明暗边、CSS radial/conic 假光、默认高光和 settle。当前方向性表现只来自 SVG 内的几何折射、RGB 色散与静态环境 specular；局部指针光照暂停至坐标模型另行设计。产品背景新增两层极弱固定交叉纤维参照，Q1 普通 blur、Q0 实色降级、micro 控件与 Q2 定义保持不变。
- 完成液态玻璃 LQ-6 旧光学路径收束：动态 filter 以几何位移图分别采样并重组 R/G/B，法线/rim 图与跨表面统一光源向量实时合成 specular，指针移动只更新现有矩阵而不重建贴图；正式表面增加单层局部焦散、方向性白色 glint 与资源提交 settle。删除 LQ-2 soft/strong 固定滤镜、`feTurbulence`、静态 fallback、青紫 inset 色边，以及 LQ-3 五层焦散和旧 pointer 状态；等待、生成失败或无 URL filter 时直接保留普通 blur，辅助模式继续使用既有实色降级，不改变公共偏好或业务接口。
- 完成液态玻璃 LQ-5 正式表面迁移：以引擎内唯一角色清单接入 continuous 导航、focus 当前词条、floating 菜单/来源建议/右键菜单/结构化 tooltip 与按需质量 tooltip，以及 modal/词汇网络；Q3 优先使用按实际尺寸生成的几何滤镜，LQ-2 固定滤镜只承担等待和 Q1 后备。临时与虚拟化表面显式注册/注销，micro 控件保持无逐项 backdrop 贴图的 CSS 体积材质，换皮肤与辅助模式会完整清理或关闭光学状态。

### 修复

- 补齐层叠玻璃主编辑外壳：互斥显示的 `.entry-display` 与 `#entryForm` 现在共同构成唯一当前词条工作区，桌面复用 `18px`、窄屏复用 `12px` 的 entry-detail 材质与固定双层低对比反射；表单内部字段仍不逐项模糊，查看/编辑外壳和高对比实色 toast 均不进入 LG-4C 指针点光 allowlist。
- 补齐液态玻璃正式表面覆盖：当前主编辑表单 `#entryForm` 与当前词条共用 `focus` 光学角色，表单内部字段仍不逐项折射；toast 在可见周期内显式注册为 `floating`，隐藏、换皮肤或辅助媒体变化时同步注销或重建角色与活动引用，预算内几何缓存可复用，并使用主题感知文字与 Q1/Q0 材质降级。
- 将明暗主题入口改为标准设置型 toggle：按钮标签固定为“暗黑模式 / Dark Mode”，并以 `aria-pressed` 表达暗色启用状态；浅色太阳与暗色月亮通过跨皮肤共享的 180ms 轨道动效自然交替，启动阶段和减少动态模式直接切换，避免目标图标动效产生昼夜语义倒置。
- 修复结构化 rich tooltip 在浅色主题下错误复用深底普通 tooltip 的浅色次级文字，并清理筛选面板未定义的颜色变量；经典、层叠玻璃和液态玻璃现在共享独立的 rich tooltip 主次文字契约，词性 chip 与中等级质量徽标也改用已有的高对比 warning 文本 token。液态玻璃 Q3 同时在动态 SVG filter 内按 continuous/focus/floating/modal 使用 `3/4/5.5/7px` 光学模糊并提高内容表面中性 tint，避免下层正文与面板内容重叠；产品背景撤销无实际光学意义的交叉纤维，仅保留连续低饱和色场和独立诊断网格。Q1、Q0、Q2、micro 控件和动态光源边界不变。

## 2026-08-10

### 改进

- 完成液态玻璃 LQ-4 几何与滤镜引擎：新增支持四角圆角、bezel、厚度和 IOR 的确定性折射/高光模型，专用 Worker 优先以 OffscreenCanvas 生成 PNG 贴图，并以可取消的分块主线程 renderer 后备；内部引擎提供动态 SVG filter registry、引用计数字节 LRU、ResizeObserver 尺寸合并、generation token、Worker 懒加载和换皮肤完整清理。新增只由 `?liquid-glass-diagnostics=1` 开启的独立验收表面，Chromium 明暗主题均确认 Q3 几何折射生效，现有正式消费者仍保持 LQ-1–LQ-3，等待 LQ-5 迁移。
- 冻结液态玻璃 LQ-4–LQ-7 全量光学重构设计：正常质量路径将从固定噪声位移升级为按表面尺寸、圆角、bezel、厚度和 IOR 生成的几何位移图与高光图，并通过独立 Worker、动态 SVG filter registry、字节预算 LRU 和角色化 surface registry 接入导航、当前词条、浮层、modal 与微型控件；同时明确参考项目的独立实现边界、结构化产品背景、RGB 边缘色散、光学分层、动态光照、辅助降级、共享模块影响和 LQ-4–LQ-7 分批验收。现有 LQ-1–LQ-3 保留为实施前基线及未来 Q1 降级，不代表最终视觉上限。
- 补齐两套玻璃皮肤的同类表面覆盖：液态玻璃的 chip list、标签信息和 rich 三种结构化 app tooltip 统一使用 `strong` 静态 SVG 折射与青紫色散边缘，并在减少透明度和强制高对比模式下完整关闭；层叠玻璃将来源建议和右键菜单纳入既有 LG-4C 指针点光 allowlist，继续复用单一监听器、逐帧合并、150ms 淡出及触摸/辅助模式停用边界。
- 完成液态玻璃 LQ-3 与整体验收：搜索/筛选、来源建议、右键菜单、皮肤选择器、modal 和大型网络面板使用单一文档级指针调度器与 `requestAnimationFrame` 合帧的中心焦散/近边缘 glint；离开、失焦、resize、页面隐藏、换皮肤以及触摸、减少动态、减少透明度、强制高对比会关闭或清理效果。动态白名单不包含当前词条、移动顶栏、tooltip、列表/分析卡片、表格行或网络节点；只读 20k 视图在桌面/移动端及滚动后保持有界渲染且卡片无 blur/指针属性。
- 完成液态玻璃 LQ-2：新增页面级静态 `soft` / `strong` SVG 折射滤镜，以固定低频位移分别服务当前词条、移动顶栏、大型网络面板和当前打开的小型浮层/modal，并通过约 1px 内侧青紫边表达克制色散；实现不生成 Canvas、不监听尺寸/滚动/指针，也不触及列表等重复表面。URL backdrop filter 不可用时保留普通 blur，减少透明度和强制高对比时关闭折射与色散。
- 完成液态玻璃 LQ-1：新增独立 `liquid-glass` 皮肤 ID、双语名称、选择器预览、首屏预着色和全局偏好持久化；`theme-liquid-glass.css` 提供明暗 token-only 材质、连续环境色场、分层透明/模糊/阴影以及 blur 不可用、减少透明度和强制高对比降级。当前阶段不包含 SVG 位移折射或动态焦散，相关光学增强留待 LQ-2/LQ-3。
- 完成质量检查 F5-0 契约冻结：为现有 12 类规则增加稳定 issue code、严重度/模块、结构化参数和 issue/entry/global 摘要，计算结果不再受界面语言影响；简单结构规则复用查询能力，复杂规则保留 Gloss 扫描、聚合和来源拓扑适配器。新增完整规则定向检查与独立质量结果计划，当前前端继续兼容本地化 `title` / `detail`，F5-1 再接入 QualityService/API。
- 将二态循环皮肤按钮升级为可扩展的悬浮皮肤选择器：侧栏入口统一使用衣服图标并显示当前皮肤，桌面展开栏、窄轨和移动抽屉共用不会被导航裁切且层级高于抽屉的上拉菜单；菜单支持皮肤预览、当前项标记、键盘导航、失败回滚和未来注册更多皮肤，并在层叠玻璃下复用 LG-4C 指针点光。

### 修复

- 修复经典皮肤暗色模式下覆盖面板材质别名在根作用域提前解析为浅色 floating 值、导致词汇网络和普通 modal 背景变白的问题；暗色作用域现在重新绑定同作用域 floating 材质，样式契约同时扫描所有依赖暗色覆盖项的纯 token alias，防止同类遗漏复发。

## 2026-08-09

### 改进

- 完成层叠玻璃皮肤阶段收尾：LG-1–LG-4C.1 全部转为完成状态，固定双层反射最终限定于单一词条详情外壳，局部指针响应限定于搜索/筛选浮层、信息与确认弹窗和词汇网络面板，桌面与移动导航统一使用无 blur 实色底面；主背景环境视差维持回滚，LG-4D 滚动适应不再列入计划。
- 更新皮肤切换按钮图标：经典皮肤使用平面窗口图标，层叠玻璃使用三层叠片图标；图标与按钮当前显示的目标皮肤同步切换。
- 让层叠玻璃的桌面与移动导航统一恢复经典皮肤的稳定实色底面：浅色使用 `#22313a`，暗色使用 `#10181c`；移动抽屉同步关闭已经没有视觉意义的 backdrop blur，继续保留覆盖层、边缘、阴影和导航控件状态高光。
- 将 LG-4C 指针点光收束为弹出表面效果：左侧导航栏退出目标白名单并删除导航专用点光参数，导航继续保留稳定底面及按钮自身的静止、悬浮、按下和选中高光；搜索/筛选浮层、信息与确认弹窗和词汇网络面板继续响应精细指针。
- 删除未被任何界面创建或打开的原生 `<dialog>` 死代码：移除经典/通用组件样式、原生 backdrop 规则、层叠玻璃指针响应选择器及 JavaScript 目标白名单；现有基于 `role="dialog"` 的搜索、筛选、词汇网络、信息和确认弹窗保持不变。
- 收束层叠玻璃的固定反射：对全部玻璃组件移除双层线性反射并完成对照后，只为单一词条详情外壳恢复双层反射；浮层、移动栏、导航、抽屉和大型覆盖面板保持无固定渐变，继续依靠半透明底色、背景模糊、边缘/厚度阴影及 LG-4C.1 局部响应表达材质。
- 收束层叠玻璃的后续边界：LG-4D 滚动适应不再列入计划，并移除没有实际组件消费者的 sticky 材质 token、降级定义与契约检查；所有现有 `position: sticky` 布局行为以及 navigation、mobile-bar 和浏览器面板材质保持不变。主背景环境视差试验维持回滚状态。
- 将现有玻璃皮肤统一命名为“层叠玻璃 / Layered Glass”：运行期 ID 改为 `layered-glass`，同步重命名 CSS 作用域、指针效果标识、样式文件、设计规范、偏好 API 契约与测试；旧 ID 不作为别名保留，未知旧偏好按既有规则回退经典皮肤，从而为未来独立的液态玻璃实现释放名称空间。
- 重新平衡层叠玻璃的模糊可见度：结构化 rich tooltip 底色从浅色 82%/暗色 84% 收到 68%/70%；modal 与词汇网络面板拆出浅色 38%/暗色 44% 的独立 overlay-panel 材质，不再共享普通 floating 底色，大型面板同步收弱固定反射以避免 washed-out；modal 遮罩降至浅色 32%/暗色 38%，网络强遮罩调整为 38%/44%；浅色移动抽屉从 89% 收到 76%。各角色保留原 blur 半径、静态反射和降级边界，词条详情、列表卡片及普通小浮层保持不变。
- 完成 S0 样式解耦：新增独立 `theme-tokens.css`，把明暗主题拆为语义颜色、panel/control/inset/floating/sticky/navigation/tooltip/overlay 等材质角色和少量几何 token；组件样式已全部改为消费角色 token，并删除旧变量、迁移别名、组件级暗色分支和主题材质字面量。新增样式契约检查持续验证加载顺序、token 完整性和文件责任边界；浏览器确认拆分前后关键计算样式一致，并完成中英文、明暗主题、320/480/768/1024/1440px、筛选浮层、移动抽屉和确认弹窗验收。
- 冻结层叠玻璃皮肤视觉规范：以稳定内容层和玻璃功能层分离为核心，明确各材质角色的首版透明度、模糊、边缘、阴影和几何方向，以及禁止逐卡片模糊、实色降级、可访问性、性能预算和完整验收要求；后续按 token-only 原型、运行期接入和可选动态增强三个独立阶段实施。
- 完成层叠玻璃 LG-1 token-only 原型：新增只在 `data-ui-skin="layered-glass"` 下生效的独立明暗 token 覆盖文件，内容卡片保持近不透明，导航、sticky、移动栏和临时浮层使用有界背景模糊；同时提供 blur 不可用、减少透明度和强制高对比降级。经典皮肤仍为默认，不新增设置、持久化字段、组件 DOM 或动态光学层；样式契约检查同步验证加载顺序、作用域和基础 token 完整性。
- 完成层叠玻璃 LG-2 运行期接入：新增独立于明暗主题的全局 `uiSkin` 偏好及经典/层叠玻璃切换按钮，启动预着色和服务端状态统一识别 `classic` / `layered-glass`；切换只更新外观和按钮文案，不重绘业务页面或丢失未保存编辑。未知读取值回退经典皮肤，非法写入返回结构化错误，SQLite schema 与词典设置保持不变。
- 提高层叠玻璃皮肤的日常视觉辨识度：画布增加低对比连续环境色场，使导航、sticky 与浮层的透明和背景模糊在静态页面也可感知；同时加强导航控件、面板、输入控件和浮层的边缘高光与厚度阴影，并将浅色模式侧栏收束为低透光的深色玻璃，避免亮色画布把工具导航抬成刺眼灰面。词条卡片、分析卡片和表格仍不逐项启用 blur，减少透明度、不支持 blur 和强制高对比时继续回退为实色。
- 完成层叠玻璃 LG-3 验收：覆盖中英文、明暗主题、320/480/768/1024/1440px、主要页面与浮层，并以临时 20k 词典确认虚拟列表渲染量和常驻 blur 层数保持有界；补强强制高对比下导航、面板和控件的系统色降级，样式契约新增降级、重复表面禁用 blur 及禁止动画化 blur/大阴影检查。动态折射、形状融合和设备方向响应经复评不纳入首版，指针追光仅保留为完成手工逐帧性能分析后的限定实验项。
- 整理按钮阴影层级：层叠玻璃皮肤为普通控件、绿色/红色实体动作及连续导航内控件提供有区别的静态高度、hover 和 pressed 反馈，焦点改用不覆盖材质阴影的独立轮廓；ghost、菜单、标签页、禁用状态和经典皮肤继续保持无外投影，危险动作使用中性暗影而非彩色发光。
- 完成层叠玻璃 LG-4A/B 强化：降低 panel、list-item、browser、inset 和 control 的不透明度但继续禁止内容层 blur；navigation、mobile-bar、sticky 和 floating 进一步透出环境，并以共享材质 token 叠加两层不对称静态线性反射。搜索/筛选菜单、来源建议、右键菜单、dialog、modal 和词汇网络面板统一获得光学层，不增加组件 DOM；实色降级与经典皮肤保持不变。
- 统一层叠玻璃控件的镜面高光状态：内容控件、实色动作和导航控件分别使用明确的静止、悬浮与按下阴影令牌，浅色与暗色高光均提高可见度并以微暗下缘建立厚度；侧栏主导航、收起按钮和底部皮肤/主题/语言按钮不再混入通用次级按钮阴影，强制高对比模式继续关闭装饰性高光。
- 提高层叠玻璃浅色模式导航的对比度：加深连续玻璃底面并减弱整面白色反射，拉开普通、悬浮、当前页面和底部全局动作的底色与边框层级，同时提亮品牌辅助文字；暗色模式和经典皮肤保持原有配色。
- 将层叠玻璃 LG-4C.1 调整为收窄的局部点光与边缘响应试验：连续导航及当前搜索/筛选浮层、对话框和 modal 在固定基础材质上叠加宽而弱的光标点光，并仅在距边缘 `72px` 内显示局部边缘高光；大型词汇网络面板的点光收窄到约 `400px`，浅色响应提高到约 `11%` 点光与 `8%` 窄幅边缘高光，暗色模式保持较弱响应，既有 `28px` 模糊不变。指针离开淡出、单一全局监听、逐帧合并及触摸/降级模式停用边界保持不变。
- 按布局语义拆分层叠玻璃导航材质：桌面展开栏和窄轨改用不透明深色底面并关闭无意义的大面积 backdrop blur，移动覆盖抽屉通过独立 `navigation-drawer` 角色继续保留有限透明和模糊；静态双层反射、LG-4C 指针响应、按钮高光与导航 DOM 保持共享。
- 试行词条详情聚焦玻璃：查看态外壳使用专用的静态双层反射、有限透明和背景模糊，词形、IPA、词性、标签与操作直接位于同一表面；释义、词源、衍生词、形态和备注继续使用近实色且无模糊的内部区块。窄屏提高底色不透明度并降低模糊，经典皮肤仍使用实色材质，LG-4C 指针响应及其他内容卡片保持不变。
- 统一词条筛选 UI 与运行期状态：原词性下拉移入列表控制栏的“筛选”面板，筛选图标补充动态 tooltip；词性改为标准 `EntryFilter.part` 并与普通结构条件、feature result 和旧本地质量结果共用唯一 `activeFilter`、当前筛选状态栏及循环/重试/清除控件；删除独立 `activePart`、专用词性动作和进入筛选前的视图快照。清除或替换筛选保留当前搜索和排序，从分析页或词条标签进入词性条件也复用普通查询窗口；旧本地质量结果在 F5 接线前临时按当前搜索配置与既有 ID 集合求交。
- 新增词典级活跃标签身份快照：`/facets` 以唯一词条为单位一次聚合当前原始标签、词性身份、显示替换碰撞与无词性计数，并按词典 generation 缓存和失效；词性/其他标签/标签集合分析、词条列表与详情、词性菜单和高级筛选标题统一消费服务端 `displayAmbiguous`，不再因 widget 截断或页面局部作用域产生不同的消歧结果。
- 完成 F4 UI 验收：在中英文、明暗主题和 320/480/768/1024/1440px 下检查总览及全部分析子页、长标签布局、标签集合筛选与词根家族跳转，未发现横向溢出、卡片重叠、滞留加载状态或控制台错误；同步补齐标签集合、正写法、完整活动日期、词根家族和形态 source/view 的计划记录，F4 阶段正式收尾。
- 总览词性分布移除后端 widget 截断和前端 Top N，展示全部实际词性；总览与词汇标签详情页统一在排行顶部显示词性种类、底部独立显示无词性词条数，无词性统计继续提供筛选入口。
- 标签分析统一显示身份消歧：共享模型按明确作用域建立“显示文本 → 原始标签集合”索引，仅在多个原始标签使用同一显示替换时补充原始值；标签集合、词性分布、其他标签分布及总览词性卡片复用同一规则，筛选身份、统计顺序和后端契约保持不变。
- 完成正写法分析迁移：新增共享 `orthography-model`、轻量 `orthographyDistribution` widget 和普通 `orthography` 结构筛选，词长、首字符、字符与双字符统计不再扫描前端完整词典或携带固定 ID；双字符改为只统计 Unicode 空白分隔片段内部的相邻码点，不再跨空白拼接。正写法页接入异步加载、失败与重试状态，并删除最后的旧 analysis slice 及 `analysis-model`。
- 收窄 `coverageBreakdown` 契约，只返回总览实际表达的释义、例句、IPA 与备注覆盖；移除与 `lexiconSummary` 词根/衍生词构成重复且无消费者的来源覆盖行，底层来源计数继续由同一 `entryStats` 任务共享。
- 收紧新建词条 ID 契约：`POST /entries` 现在拒绝客户端携带 `entry.id`，由后端只生成一次 UUID；create-only 与全局实体冲突检查继续保证理论碰撞不会覆盖旧实体，但不为近乎不可能的 UUID 碰撞增加循环重试、专用生成器或额外恢复机制。
- 统一其余随机 ID 的最小防御边界：词条子实体、形态/语料实体和词典 ID 缺失时只生成一次 UUID，删除人为注入随机碰撞并期待重试的测试；新建词典不再通过覆盖式导入落盘，显式重复 ID 返回冲突，理论上的后端生成 ID 碰撞作为内部失败且不会覆盖现有词典。显式导入覆盖确认和完整实体唯一性检查保持不变。
- 形态共享模型不再用局部 `morph-1` / `mtable-1` 确定性编号为缺失 ID 的对象补值；纯规范化只保留已有 ID，正式前端创建和后端保存/导入边界继续通过共享 UUID 分配器补齐持久化 ID，避免多个无 ID 模板组在独立局部集合中得到相同编号。
- 词典卡片的词条数和词根数现在只消费后端 summary；词条保存和删除响应同步返回写入后的轻量计数，不再由前端完整词典或旧关系模型兜底重算，并删除已无路由消费的 `dictionary-query-model`、relation slice、对应测试与前端包装函数。词性筛选选项也只消费 facets API 的成功结果，移除请求未完成或失败时扫描完整词典重算词性集合的真实前端兜底。
- 编辑器导航不再扫描完整词典验证选中 ID、排序选择首个 lemma 或为词性/旧本地高级筛选挑选首项：初始选择复用普通查询首窗，显式过期目标恢复原选择，删除当前词条按已加载虚拟列表顺序选择邻项；删除未选中词条保持当前选择和未保存编辑表面。

### 新增

- 完成 F4b-2 IPA 分布迁移：新增独立 `ipaDistribution` 功能结果源及完整 summary/items/location 契约，按需统计音素频次与唯一词条数、首音、尾音和音节数；数据分析的分布与音位页改为异步共享同一份 summary，提供加载、失败与重试状态，点击统计桶后由 `category + value` 功能结果查询接入普通词条窗口、搜索、排序、定位和 cursor，不再保存前端固定 ID slice。分布计算不会调用自动 IPA 引擎，其缓存身份只纳入复杂音素与音节分隔规则。

### 改进

- 数据分析“词汇 > 标签”新增后端 `tagSetDistribution` widget：按至少含一个标签的词条聚合无序完整原始标签集合，单标签集合明确表示词条仅有该标签；无标签词条作为独立计数和可点击筛选显示，不作为空集合混入排行或集合种类。显示替换与显示顺序不改变集合身份，集合行使用 `exact` 标签结构筛选排除超集；有标签、无标签和多标签摘要分别使用 `presence.tag: true`、`presence.tag: false` 和 `tagCount.min: 2` 进入普通词条查询，高级筛选标题统一使用“有标签词条 / 无标签词条 / 多标签词条”的结果集合口径。完整排行首批渲染 100 行并可在不追加请求的情况下继续展开。旧前端标签组合切片及固定 ID 高级筛选已移除。
- 收紧数据分析柱状图标题语义：普通分布继续默认以词条为统计单位，不重复显示行级单位；“其他标签频率”改称“其他标签分布”，IPA 首尾音、形态覆写分组和新增/编辑日期标题明确其分布对象，中英文标题保持一致。出现次数、衍生词数和单元格数等非默认单位继续在标题中显式标注。
- 收束数据分析统计单位契约：facets、F4a widgets/filter actions 以及 IPA/形态 feature summary 使用 `entryCount`、`resultCount`、`occurrenceCount`、`coveredEntryCount`、`derivedEntryCount` 等显式字段，直接修订尚未发布的 v1 契约且不保留旧字段兼容层。IPA 音位与正写法字符/双字符频率同时展示出现次数和贡献词条数，词根家族与覆写排行明确标注其排名单位。
- 统一词条编辑、词性配置、标签排序/高亮、形态模板匹配和语料标签的中英文输入说明，补全可接受分隔符、形态表格组首个命中和标签显示替换边界；词性与排序输入框的示例占位符会随当前标签列表分隔符动态更新，但不改写尚未保存的输入。
- 标签列表统一使用共享的文本解析、模型规范化与显示序列化：词条、词性配置、标签排序/高亮、形态模板匹配和语料标签均稳定去除空项与精确重复项，并可按词典选择半角逗号加空格、全角逗号或顿号作为重新显示时的分隔符。红色高亮标签改为单行输入，不再把标签内部空格或换行当作特殊分隔语义。
- 词性识别收束为单一显式配置：只有“其他设置”中列出的标签会被识别为词性，列表为空表示词典不使用词性；词性配置移至词条标签卡片顶部，并删除首标签自动词性开关、位置判定、查询分支、缓存身份和新库专用部分索引。旧开关键不再参与行为，也不在运行时清理或转换。词条编辑字段统一称为“标签”，并以独立帮助文本说明词性与其他标签在同一字段中填写。
- 数据分析“词汇 > 标签”的完整词性分布与“其他标签分布”改为按需请求 SQLite analysis widgets；其他标签从聚合阶段明确排除显式词性标签，点击后分别生成结构化词性或标签筛选。旧前端切片只继续计算标签组合，不再重复扫描词性与单标签频率。
- 数据分析顶层“词条与标签 / Entries & Tags”更名为“词汇 / Lexicon”，其“词形结构 / Word Forms”子页更名为“正写法 / Orthography”，使标签、正写法和词根家族统一表达为词汇系统的分析维度；内部路由保持不变。
- 收紧 Windows 协作命令规则：当前 `shell_command` 统一显式进入 PATH 中的 Git Bash，不再使用 PowerShell/cmd 语法；禁止通过 detached 子进程伪造常驻开发会话，避免命令 runner 持续等待进程树。
- 数据分析子页“词根关系”更名为“词根家族”，并改为按需请求完整的 `rootFamilyRanking` widget，直接复用词根模式和词汇网络的稳定 `RootTopologyCache`；排行返回全部非空家族的词根 ID、词形和衍生词数，不再沿用仅适合总览小组件的 Top N 截断，也不再由前端完整词典重建关系索引或保留家族成员 ID。
- 删除 repository contract 查询矩阵中一条参数与断言完全相同的 definitions fuzzy 重复查询，不改变现有搜索覆盖范围。
- 完成测试脚本收尾：统一入口现在会校验所有 `check-*` 脚本均已登记且没有重复或失效项；移除重复的 SQLite schema/lifecycle 聚合脚本，将误称 migration 的旧 JSON 目录检查改为 conversion，并同步标准验证命令和测试夹具词性断言边界。
- 修订项目协作规则：区分只读与修改型 Git 操作、任务内旧实现清理与破坏性删除，按实际改动文件执行 JavaScript 语法检查，并明确当前 SQLite schema 不使用运行时迁移链；同时修正 Windows shell、Changelog 条目归属、SQLite 存储措辞和 UI 验收边界。
- 统一测试入口为 `node scripts/check-all.js`，按纯模型与 SQLite/API 两组顺序运行现有回归并为单脚本设置超时；SQLite 已是必需运行时，相关检查不再静默跳过。清理仅记录已删除 analysis slice 和历史 schema 名称的墓碑断言，同时在项目协作规则中限定负向断言必须对应当前公开契约或明确架构不变量。
- 数据分析“编辑进度”的完整新增日期与编辑日期改为按需异步请求 SQLite `activityDistribution` widget，不再读取完整活动词典并在前端扫描全部词条分桶；总览继续使用有界 `activityPreview`，两种 widget 在同一请求中共享一次活动统计任务，日期行仍直接进入结构化日期筛选。
- 完成 F4b-3 形态分析迁移：冻结并实装 `morphologyAnalysis` 的 summary、items、location 和高级筛选 category/value/scope，统计真实模板组分配、自动/手动模式及 nested override 的 active/inactive 覆写。数据分析形态页改为按需异步加载“使用情况/覆写”，统计项直接进入可搜索、排序、定位和循环的功能结果窗口；删除旧前端单表适配、固定 ID slice、生成数、空单元、子表使用排行和形态质量判断。Feature service/query model 使用显式 source registry，SQLite 只提供不含释义、来源、IPA、模板单元格或完整词典快照的最小形态输入。
- 将 1k、3k、10k 和形态专项压力词典生成器统一为一个可配置脚本：必须显式指定空或仅完成空索引初始化的测试数据目录，可通过 `--entries` 调整规模，始终生成形态模板与稀疏覆写并直接写入 SQLite；名称、描述和完成摘要统一反映实际词条数，同时禁止写入项目真实 `data/`。
- 将普通词条和父级词根组公共查询窗口硬上限分别收窄为产品实际使用的 200 条与 100 组，超限请求改为明确验证错误；移除供旧基准使用的 10000/2000 大页旁路。旧 JSON 输入的搜索基准已删除，其 strict/fuzzy、静态/形态字段场景合并进 SQLite 查询会话基准，统一报告冷构建、热窗口和缓存指标。
- 词条列表的运行期搜索字段面板新增逐字段命中词条数：普通查询、结构筛选、词根模式和 feature result 均按当前启用字段及各自 strict/fuzzy 配置返回一致的唯一词条计数；词根模式统计直接搜索命中的词条，而非可见词根组或随组展示的衍生词。移除数据分析中重复且依赖完整活动词典的“当前搜索命中字段/当前搜索命中”统计。
- 移除与总览“资料覆盖”重复的数据分析覆盖率子页、详情跳转和前端全词典 coverage slice；释义、例句、IPA 与备注覆盖仍由总览 SQLite widget 展示并可直接进入有/无字段筛选，Gloss 问题继续归入质量检查。

### 性能
- 正写法分布保持最小 `id + lemma` 扫描且不新增持久化 projection；临时 20k 纯内存基准中完整分布约 322 ms，优化后的首次 SQLite 双字符结构筛选约 110 ms，暂不需要持久化 projection 或后台任务。
- 形态模块完整 PUT 改为后端差异执行：模板组、子表和单元格按稳定 ID 增量写入，规则、函数和自动匹配变化只重建实际受影响词条的形态搜索 projection；纯名称/说明变化不再触碰生成投影，规范化后完全相同的保存不更新时间或缓存。删除、移动或缩小模板结构若会留下词条形态组或覆写悬空引用，现在会拒绝保存而非静默产生无效状态。临时 20k 形态词典中，纯显示修改约 8ms 且没有删除投影记录；单个规则单元格修改只重建实际匹配的 2813 个词条和 33756 条既有记录，约 990ms。
- 实体 ID 唯一性检查改为后端按本次提交范围执行：新词条 ID 由后端生成，普通词条、语料和形态保存先检查 payload 内部重复，再对 SQLite 主键表做分块定向查询并仅读取必要的 blob 范围；前端不再枚举完整词典预检 UUID、导入前重复扫描或发送创建存在性探针。完整导入仍保留全量唯一性校验，结构化冲突详情由应用内弹窗显示。
- IPA 分布构建每 128 项让出事件循环；临时 SQLite 基准中，10k/30k 词条冷构建约 50/130 毫秒，热桶查询约 2 毫秒，暂不需要引入后台任务状态。
- 字段命中计数与有序结果 ID 由同一轮搜索 projection 的去重 `(entryId, field)` 在 SQL 内聚合为一词条一行的字段位掩码，并随普通、词根或 feature 查询会话缓存；打开字段面板、翻窗和定位均不追加匹配查询，未启用字段不会进入 projection 扫描。临时 10k/30k 形态压力词典中，全字段 fuzzy 重复查询中位约 175/656 毫秒，静态字段 fuzzy 约 118/478 毫秒，未出现按字段数追加查询的放大。

### 修复

- 修复词条列表标签身份浮窗、隐藏标签列表浮窗和词汇网络节点详情浮窗只使用半透明或实色背景、未接入结构化背景模糊的问题；这些 rich tooltip 统一使用独立皮肤材质，层叠玻璃启用有界 `18px` blur 与轻微饱和，经典皮肤、减少透明度、不支持 blur 和强制高对比路径继续为 `none`。样式契约同时审计所有 active glass background consumer 必须配套对应滤镜，防止新增组件只接背景不接 blur。
- 修复词汇网络和普通 modal 的全屏遮罩通过 `opacity` 入场动画建立 Backdrop Root、导致内部面板虽声明 `backdrop-filter` 却只能采样均匀遮罩的问题；遮罩改为仅淡入背景色，网络面板只保留位移与缩放，局部玻璃现在能真实模糊下方页面，减少动态模式继续关闭相关动画。
- 修复词条详情专用材质的经典暗色默认值在根作用域提前解析为浅色、导致切换经典皮肤后详情外壳和栏目错误变白的问题；经典暗色现在显式绑定同作用域 panel 值，样式契约持续检查这一覆盖边界。
- 修复移动导航抽屉材质别名在根作用域提前解析为经典浅色导航值、导致经典暗色模式仍显示浅色底面的问题；暗色作用域现在重新绑定同作用域 navigation token，样式契约同步检查这条语义关系，后续修改导航颜色时无需重复维护抽屉值。
- 修复 checkbox/radio 被通用文本输入材质规则套用顶部玻璃高光、并在鼠标点击后持续显示焦点环的问题；原生选框不再使用 control shadow，键盘导航仍通过 `:focus-visible` 显示明确轮廓，经典与层叠玻璃皮肤行为一致。
- 修复 320px 英文移动导航中长工具名虽已省略、工具列表仍因双轴 `overflow: auto` 显示横向滚动条的问题；导航列表现在只允许纵向滚动。
- 修复层叠玻璃皮肤下词条列表控制栏与连续页面背景之间的细微接缝：该控制栏位于独立滚动列表之外，不再执行无意义的背景模糊或 sticky 定位；桌面端由内层列表窗口负责裁切，外层允许完整绘制控件阴影，移动抽屉继续保持边界裁切。实际固定位置和操作行为保持不变。
- 修复经典皮肤暗色模式遗漏黄色标签背景 token、导致词性及琥珀色标签继承浅色背景而对比不足的问题；黄色标签现在使用与暗色警告语义一致的深色底面。
- 词汇网络的直接来源与直接衍生计数移出可滚动画布，改为标题下方稳定的双列摘要栏；删除会与 SVG 节点或连线重叠的绝对定位层级标签。窄屏纵向网络新增参与真实布局的“来源 / 当前词条 / 衍生”分组标题，避免单列卡片模糊关系方向；节点卡片将 IPA 与词性拆为独立行，并在字段缺失时自动重新居中。
- 词汇网络 SVG 画布移除额外边框和底色，直接融入外层玻璃面板；关系图内容少于可用高度时由 SVG 在 viewport 内纵向居中，内容较多时继续保持原有尺寸和滚动行为。
- 修复新建词条草稿的空 `id` 属性仍被序列化进 `POST /entries`、触发后端 `entry_id_not_allowed` 的问题；创建请求现在在 API payload 边界无条件移除 ID，编辑 PUT 仍保留既有 ID。
- 修复数据分析“词汇 > 标签”新增组合卡片后，通用自动列网格会在宽屏生成空置第三列、导致词性与其他标签卡片意外变窄的问题；该页改用专用的等宽双列加全宽组合卡布局，并按分析内容区宽度切换为单列。
- 修复数据分析与质量检查中的词条链接只更新内部页面状态、未切换可见视图的问题；词根家族排行及其他直接词条入口现在统一通过正式导航进入编辑器后选中目标词条。
- 语言与主题切换不再复用会重新填充表单的完整渲染：完整/局部词条编辑、词典配置、其他设置、IPA、形态表格和语料编辑均原地更新动态文案，保留未保存值、项目顺序和编辑 DOM；词条筛选栏与虚拟列表使用不启动查询的 locale 展示路径。旧本地质量筛选只替换按稳定 key 对应的问题文案映射，不再改变当前变体、选中词条或编辑模式。
- IPA 分布 summary 现在同时返回词典总词条数与实际参与分布的 IPA 词条数；IPA 覆盖率及有/无 IPA 筛选不再读取前端完整词条数组作为分母。
- 数据分析总览根据分析内容区的实际可用宽度在两列与单列之间切换，不再依赖包含侧栏的视口宽度；资料覆盖列表改用共享列网格，使不同长度的数量说明不再挤压进度条并造成行间错位。
- 搜索模型的原始文本匹配与模糊评分 helper 不再在遗漏运行期 normalizer 时静默退回固定 `zh-CN` 小写规则；调用方现在必须显式注入搜索规范化函数，避免绕过词典搜索配置。

## 2026-07-27

### 改进

- 数据分析总览按最新设计收束为词汇构成、资料覆盖、词性分布和编辑活动四张卡片：首张卡片以双列统计和构成条明确展示互斥的词根/衍生词，并将多来源词条标为衍生词子集及其占比；总数合并显示为“109 个词条 / 109 entries”式的紧凑数值组，其余卡片使用带方向图标和明确边界的详情按钮。移除含义不清的词条总数跳转和错误指向词根家族排行的详情入口；卡内统计可直接筛选，其余卡片详情进入对应分析子页，首屏不重复展示来源覆盖，也不计算词根家族或孤立词根拓扑。
- 高级筛选语言切换不再失效查询窗口或结构 facts；筛选及循环变体改为保存语义化 `titleDescriptor`，统一由主 i18n 字典在渲染时生成标题，删除按旧中英文字符串反查语义的第二套映射。旧本地质量筛选只为问题文本定向重建；稳定结构筛选和 IPA feature 筛选正常时隐藏刷新按钮，远程查询失败时才显示为重试入口。

## 2026-07-24

### 改进

- 严格定义基础关系统计：没有来源记录的词条计为词根，至少有一条来源记录的词条计为衍生词；未解析来源产生的词根模式回退组不再污染 `rootCount`。`/api/state` 现在通过轻量 SQL 为所有词典返回词条数和词根数，词典管理卡片恢复显示词根数量，并且启动、切换和列表读取不再为摘要建立稳定词根拓扑。
- F4b feature query 新增显式 `summary` 响应模式，只按 result source 建立或复用基础会话，不接受 view/page，也不构建分类排序视图、EntrySummary、分页信息或 cursor；IPA 自动检查页首次加载改用该模式，移除 `limit: 1` 返回的无用首条词条。
- 数据分析移除与词条列表“编辑时间倒序”重复的“最近修改”列表及子页；编辑进度继续保留创建日期和编辑日期聚合，后端 `activityPreview` 不再执行最近词条排序查询。
- 实装 F4b-1 IPA 功能结果会话：新增可替换简易音系引擎 adapter、可重建 `ipaAutoCompare` result source、有界运行时会话缓存及 query/location API；自动生成比较改为互斥的精确一致、仅规范化一致、不一致、无法生成和生成失败 outcome，分析页三类统计与循环变体共用一次 summary，不再传递完整词条 ID 数组。
- IPA 自动生成检查页改为按需异步加载，提供加载、失败和重试状态；点击统计后，词条列表复用现有虚拟窗口、搜索字段/fuzzy 运行期配置、排序和远端定位消费功能结果，分类切换、搜索、排序和翻窗均不重复执行 IPA 生成。自动生成值继续只作为可重建运行期结果，不新增 SQLite 持久化列。
- 完成 F4b-0 功能结果会话清点与独立复评：冻结可重建 result source、分类/搜索/窗口视图、generation/设置/引擎失效和同步优先的缓存边界；确定 F4b-1 以可替换音系引擎适配层承接当前 IPA 自动生成比较，不提前持久化自动 IPA。词根家族排行改走稳定 topology summary，正写法统计改走轻量 summary/facet，质量检查留在独立 F5 `/quality/query`。
- 词条列表搜索框右侧新增运行期搜索配置按钮，可逐字段临时调整是否参与搜索及 fuzzy 状态、恢复词典默认值，并以强调状态提示当前配置已偏离默认；最后一个启用字段保持正常外观，尝试关闭时会恢复勾选并提示至少保留一个字段。“其他设置”中的原字段配置改为新会话默认值说明，移除多余的“模糊匹配”二级标题。数据分析“当前搜索命中字段”点击后直接切换该运行期配置，不再创建需要退出或循环的高级筛选；搜索分析缓存同时纳入运行期字段/fuzzy 签名，不再复用其他配置生成的旧命中字段统计。
- 高级筛选将结构候选状态与当前搜索命中拆分：循环按钮只读取按词典版本缓存的 filter facts，搜索输入只重查当前变体；进入筛选和成功写入后会自动补齐未知结构事实，有效的非当前响应也会按查询身份保留复用。
- 实装数据分析 F4a：新增同步、按需的 `/analysis/query` 轻量 widget API 与最小 planner，支持词条数、覆盖率、词性分布和活动预览；前端总览改为异步加载结构化 DTO，并提供加载、失败和重试状态。
- 项目级协作规则适配 FastCtx 开发环境：本地读取、搜索和文件发现优先使用 FastCtx MCP，机械替换支持预览与影响范围限制，`rg` 保留为后备方案。
- 同步阶段 B 交接、查询缓存与 SQLite 状态文档：高级筛选 F0–F3、轻量分析 F4a、功能结果设计 F4b-0 和 IPA 自动比较 F4b-1 已完成；下一步迁移 IPA 分布与正式形态分析，质量检查留给 F5，日期范围和来源数量查询不再被误列为待处理项。
- 词条详情操作区新增“定位当前词条”按钮，可在宽屏下展开已收起的词条列表、在窄屏下打开列表抽屉，并复用现有查询窗口定位与虚拟列表滚动将列表重新聚焦到当前词条；当前筛选不包含该词条时会保留筛选并给出提示。
- 完成高级筛选查询化 F3：标签、释义/例句/词条备注/来源/IPA 有无、多来源和创建/修改日期等稳定筛选不再保存完整词条 ID 数组，而是把结构化 filter descriptor 直接接入普通词条窗口、查询会话、远端定位、排序与刷新；查询型高级筛选内同时开放自由文本搜索，“当前搜索命中字段”复用相同搜索字段和 fuzzy 配置。IPA 生成、Gloss、形态与质量问题继续作为功能结果集，等待 F4b/F5 服务端会话。
- 词典管理列表不再显示词根数量；轻量应用状态只为当前词典计算词根数量，未加载词典只查询 metadata 和词条数，切换为当前词典时才建立其词根拓扑。稳定词根拓扑 LRU 由 8 本收紧为 2 本，保留当前词典与最近一本的来回切换能力。
- 为窄屏顶部应用栏的工具导航、词条列表和新建词条三个图标按钮补充应用内 tooltip，并继续复用按钮随界面语言更新的无障碍名称。
- 词根模式搜索中，因命中衍生词而自动展开的词根组会将单组展开按钮置灰，避免呈现可以收起但实际会被搜索逻辑立即重新展开的无效操作；仅词根自身命中的组仍可手动展开或收起。
- 收窄读取与整库写入契约：词条列表、词根组及组内衍生词端点固定返回摘要 DTO，无参数词条查询也使用默认窗口，不再提供 `include=full` 或完整词条数组旁路；完整词条继续由单词条端点按需读取。
- 删除无调用者的完整快照 PUT、整库 repository 写入包装、`queryEntrySummaries()` 和伪细粒度语料读取方法；JSON 导入/导出、当前词典快照 GET 及正式模块级保存边界保持不变。
- 移除与词条详情/词汇网络重复的来源文本和指定来源词条筛选契约；总览“衍生词”卡片进入词条列表时直接复用“有来源”筛选，不再额外生成和保存一份同结果的 `derivedEntryIds`。
- 收束后续查询规划：API 契约暂时移除尚未建模的语料块/单元读取端点预留；SQLite 计划记录数据分析词根家族应复用稳定后端拓扑，并在迁移后删除前端重复关系计算和未消费的家族成员 ID。

### 性能

- IPA 功能结果基础会话按词典 generation、source、引擎版本和 IPA 设置摘要复用，并受每词典 4 项、全局估算 32 MiB、2 分钟 idle TTL 与 LRU 限制；相同 descriptor 的并发构建会合并，生成循环分块让出事件循环。临时 SQLite 基准中，10k/30k 冷构建约 79/246 毫秒，热视图约 2 毫秒，暂不需要引入持久化任务队列或轮询状态。
- 用 filter-only `/entries/filter-facts` 取代 search-aware probe：批量 `EXISTS` 不再执行 strict/fuzzy 搜索，规范化重复条件在当前 generation 内复用；搜索结果可在无搜索时写入精确结构总数，在有命中时直接证明结构非空。
- 数据分析总览打开时只执行 planner 合并后的 `entryStats`、`partStats` 和 `activityStats` SQLite 聚合；页面未打开时不请求，已迁移卡片不再生成完整分析报告或读取完整词典 snapshot。写入后的 generation 与 cacheKey 会同步失效。
- 高级筛选日期条件由 `strftime()` 提取日期改为 UTC 日起点的半开区间比较，并补充 `created_at` 索引；来源数量上下界改为单个 `COUNT(*) BETWEEN`，不再为同一词条重复执行两次来源计数。分析页同步停止为已迁移的覆盖率、标签、词性、日期和当前搜索字段保留完整匹配 ID 集合。
- 无搜索的普通列表定位现在复用排名查询已经得到的结果总数，读取目标窗口时不再对同一词性、标签或其他结构条件重复执行一次 `COUNT(*)`；排名与窗口语义保持不变，也不新增完整结果物化或缓存。
- 词根模式搜索与普通词条搜索现在共享同一套静态/形态投射命中 SQL；词根模式只读取去重命中 ID，再映射到稳定词根拓扑，不再维护全词典候选 ID、经验分批和 JavaScript eligible-set 过滤路径，也不会为词根分组执行无用的词条排序。
- 词性与标签筛选改为由 `entry_tags` 候选 ID 集合驱动，不再以全部词条为外层逐条运行相关 `EXISTS`；新增 `(tag, entry_id)` 覆盖索引和 `position = 0` 的首标签部分索引，同时覆盖手动多词性、自动首标签词性及标签 `any/all`。10k 临时压力词典中，1416 条命中的同等词性查询由旧路径中位约 5.45 秒降至约 7.5–9 毫秒。
- 严格与 fuzzy 搜索统一复用后端有序 ID 查询会话：严格搜索不再分别重跑 `COUNT`、页面匹配和远端排名，翻窗直接切片缓存 ID，定位通过 `entryId → resultIndex` 读取目标窗口；无搜索的普通筛选继续使用轻量 SQL。10k 临时压力词典中，严格释义搜索冷/热约 33/8 毫秒，热会话远端定位约 3 毫秒。
- 搜索会话冷构建不再把结构筛选结果物化成 JS ID 数组后按 500 条分批或在超过 1000 条时全投射扫描并由 JS 求交：存在结构条件时改由物化候选关系直接连接静态/形态投射，无结构条件时直接扫描目标投射。10k/30k 形态压力词典中，约 14% 候选的严格与 fuzzy 搜索提升约 1.9–3.3 倍，未筛选搜索提升约 1.1–1.9 倍。

### 修复

- 桌面词条列表由 JS 同步视口坐标的 fixed 面板改为尺寸隔离的 sticky 槽位：横向位置和宽度随内容网格自然变化，内层可见高度不再撑大页面，滚到底部时保持稳定顶部间距且不产生额外空白；移动端继续使用原有抽屉。同步补齐 800px 响应式断点的亚像素缝隙，并关闭桌面根页面及移动端 workspace 的 overscroll，避免触摸板在滚动边界继续拖动页面。
- 修正词典管理页顶部中文副标题，将重复且生硬的“多词典管理”改为“多个词典”；英文文案与页面结构保持不变。
- 数据分析总览的资料覆盖行统一使用“释义 / 例句 / IPA / 备注”等字段名称，不再让前三类沿用“有……”的存在性筛选文案；点击后仍进入对应的“有 / 无”循环筛选。
- 修复词根、衍生词以及字段值组合型高级筛选在切换界面语言后仍保留旧标题的问题；系统标签由主 i18n 字典重新渲染，用户标签、词性和表格名保持原文，且不会触发查询刷新。
- 切换高级筛选变体时，只有在新变体实际返回首条候选后才消费自动选中状态；搜索暂时无命中时切换 IPA 结果分类、随后调整搜索恢复候选，不再让词条详情停留在上一分类。

### 安全与兼容性

- HTTP 请求体上限按端点职责拆分：普通单对象与设置保存为 5 MiB，模块级/批量保存为 32 MiB，JSON 导入为 64 MiB；合法 `Content-Length` 只用于提前拒绝，实际字节流仍会持续校验，超限错误同时返回对应的 `limitBytes`。

## 2026-07-18

### 改进

- 高级筛选查询化 F2 将结构化 `EntryFilter` 接入 `/entries` 及词条定位 API：释义、例句、词条备注、来源和 IPA 的有无，来源数量、创建/修改日期，以及按词条 ID 定位的衍生关系均由同一 SQLite 条件编译器执行；列表查询、窗口缓存与自动定位不再需要为这些条件维护不同语义。
- 高级筛选查询化 F1 新增共享、可序列化的 `EntryQuery/EntryFilter` 模型：筛选、自由文本搜索、排序、DTO 形状和分页窗口现在具有明确边界，现有 `/entries` 参数会先归一化为同一结构；查询会话 descriptor、cursor digest 和缓存键直接使用同一规范化身份，不再各自拼装平铺字段。
- 将 API、SQLite、查询缓存和高级筛选等技术文档整理到 `docs/`，新增文档索引并修正全部当前文档间的相对路径；根目录继续保留项目 README、Changelog、长期协作规则和阶段性交接入口。
- 全面复核 README、交接、API、SQLite、迁移与查询缓存文档的实现状态：将查询会话 Q1–Q4、词根搜索/定位、词汇关系 API、SWR 和局部词条渲染从待办改为已完成，修正当前 schema、错误码、JSON 定位和中等宽度导航说明，并保留高级筛选、分析/质量 API 与语料升级等真实待办。
- 完成高级筛选查询化 F0 清点：区分可直接进入 EntryQuery 的稳定条件、需要独立服务端结果会话的分析/质量结果，以及不属于筛选的导航动作；记录全部现有入口、刷新失效和语义债务，为后续移除前端完整 ID 数组与本地快照扫描确定边界。
- 正式移除旧 JSON runtime repository 与 `CONLEXICON_REPOSITORY` 后端切换入口，主服务固定使用 SQLite；旧 JSON 单文件导入、导出和目录迁移仍由独立 conversion/migration 边界处理，批量迁移脚本改为直接只读旧数据目录。
- 重整存储测试边界：删除 JSON repository 完整契约入口，将共享 repository contract 收紧为 SQLite 正式契约，并把模型与旧 JSON 转换检查拆为独立脚本；服务启动 smoke 现在只验证 SQLite 数据文件。
- 删除 repository contract 中已被逐值搜索 record 专项检查覆盖的旧标签扁平数组断言，避免重复绑定内部投射形状。
- 清理正式运行路径中已移除实体 ID 的代码残留：IPA 文本规则不再传递无效的 ID 预留参数或执行空的 scoped ID 校验，词条形态组和词典设置规范化也不再保留旧 ID options；旧 JSON 字段剥离仍集中由导入 migration 负责。
- “备注”搜索字段现同时覆盖词条备注、释义备注和词条形态组备注；不同形态组的备注仍按独立值匹配，词条列表的命中摘要会分别标明三种备注来源。该功能复用现有 SQLite 搜索投射，无需调整 schema 或加入旧字段兼容。
- 词汇网络第一版升级为分层 SVG 关系图：来源、当前焦点和直接衍生词按稳定节点 ID 布局，点击关联词条时复用已有节点并平滑重新聚焦、同步更新有向连线，不再执行固定 160ms 的整面板淡出重绘。关系未缓存时先保留可确定的相邻关系，响应返回后补入新节点；窄屏自动切换为纵向关系图，并补充节点计数、应用内悬浮详情、键盘激活、弹层焦点与 reduced-motion 支持。
- 新增并接通普通词条与词根模式的后端目标窗口定位：自动跳转会按当前查询直接装入包含目标的窗口，不再扫描完整活动词典推算页号；词根模式会先定位父级窗口，再读取整组衍生词，并支持指定多来源词条的目标根上下文。
- 窗口化查询正式区分顺序分页 `nextCursor` 与随机访问 `windowCursor`；普通词条和词根组响应在每个窗口都返回后者，前端不再借用可能在末页为空的“下一页”游标来加载远端窗口，为后端目标定位 API 提供稳定契约。
- 词条列表查询与按需详情读取接入两段式 stale-while-revalidate：有已完成内容时，读取开始后的 200ms 内保持原界面，超过后用统一的“正在更新”遮罩使旧列表或详情变淡；旧详情从请求开始即进入 `inert`，避免遮罩出现前或通过键盘继续操作旧词条。首次加载仍直接显示加载状态，请求失败则进入明确错误状态，不回滚或自动重试。滚动补载后续数据窗口继续使用局部占位，不触发整栏遮罩。
- 词根模式“全部展开”改为跨父级窗口的全局状态，不再要求全部窗口同时驻留；父级首窗提供轻量窗口统计以估算完整展开高度，组内内容仍按可见范围加载。全展开状态下可单独收起词根作为例外，父级窗口淘汰不会丢失该意图；全部展开或全部收起会清理上一轮例外。
- 查询 cursor 升级为绑定服务进程、词典缓存 generation 和查询 descriptor 的不透明版本化游标；非零远端窗口必须携带有效 cursor，写入、重启或查询条件变化会返回可区分原因的结构化失效错误，缓存淘汰则透明重算。
- 更新 handoff、SQLite 后端/迁移计划、API 契约和 README，移除搜索 S4、JSON 完整契约与早期目录拆分等过时规划，并记录查询缓存、数据窗口化、按需详情和关系拓扑已完成后的剩余查询消费者路线。
- 新增查询会话与结果缓存设计，明确前端紧凑查询缓存、后端运行时会话、查询身份、词典级失效、容量淘汰和可重建 cursor；缓存淘汰只触发重算，不影响分页正确性，并将列表 DTO、按需详情和词根组子项拆分提前到数据窗口化之前。

### 性能

- 词条详情的来源按钮、衍生词列表、完整编辑中的只读衍生词和词汇网络现在共用 `/entry-relations/:entryId` 及前端关系缓存；切换词条不再为每个来源和衍生词区域分别扫描、排序完整词典并重建关系索引。SQLite 来源响应同时返回匹配词条 summary，词汇网络也不再为了补全来源卡片遍历活动词典。
- 词条切换不再调用全局 `render()`：现在只更新已渲染卡片的选中态、按需词条详情、词汇网络可见状态和必要的列表高度/自动滚动，不再重建导航、筛选器、查询窗口、虚拟列表 DOM、卡片高度与 offsets。词汇网络关闭后跳转到当前网络节点也复用同一局部提交路径。
- 目标定位复用现有查询结构：严格词条查询在 SQLite 内计算排序位置，fuzzy 词条与词根组分别通过会话的反向下标直接定位；返回目标窗口时不需要前端加载或扫描完整活动词典。
- fuzzy 词条会话和词根组会话分别为已有有序结果建立 `entryId → resultIndex`、`rootId → resultIndex` 索引；索引随会话一次生成并受同一容量估算和 LRU 管理，为目标定位 API 提供 O(1) 的结果下标读取，不额外扫描 SQLite。
- 稳定词根拓扑新增 `entryId → rootIds` 和 `rootId → group` 反向索引，词根组子项读取不再线性扫描查询会话，词汇网络关系读取也不再为每次请求递归遍历祖先和后代；定位成本接近 O(1)，仅保留与实际返回组大小相关的 DTO 构建成本。
- 词根模式新增独立 relation generation 的稳定拓扑缓存：词根与全部衍生词的 ID 关系不再随搜索词、搜索字段、排序或无关保存重复构建；搜索查询直接在 SQLite 静态/形态投射中筛出命中 ID，再对缓存拓扑生成查询视图，不再导出完整词典 snapshot。词典摘要的词根计数也复用同一拓扑。只有词条增删、lemma/来源变化和整库替换会使拓扑失效；普通词条保存与批量 patch 仅更新轻量排序记录，其他模块保存完全保留拓扑。
- 查询缓存 Q4 将普通词条和父级词根组列表改为纯滚动数据窗口：分别按 200/100 的小窗口读取，各自最多保留 5 个已加载窗口；未加载页以完整结果总数建立等高占位，原生滚动条从首屏起即可代表完整列表，远端页按可见范围预取并按距离淘汰。单个词根组展开后一次读取整组衍生词，不再维护嵌套窗口、cursor 或单组硬上限。
- 窗口替换会继承占位页的高度比例，并在非滚动状态恢复现有虚拟列表锚点；自动跳转会先补载目标所在窗口，避免加载或淘汰远端页时让当前视口无故跳动。
- 查询缓存 Q3 将普通词条列表切换为直接消费 SQLite summary DTO，并以最多 12 项的按需详情缓存读取当前词条；列表不再把查询结果压成 ID 后回到完整词典快照取卡片数据，多义项预览与搜索命中位置仍保留。
- 词根模式的折叠组响应改为只返回词根 summary、衍生词数量和匹配数量；组内衍生词在展开后通过独立端点一次读取整组，避免折叠状态预载无关子项。
- 查询缓存 Q1 新增前端紧凑 LRU：词条查询、词根组和词性 facets 会复用成功结果并合并同 key 请求，缓存受 4 项与约 16 MiB 双重限制；保存、覆盖或删除词典后按词典失效，错误和过期代结果不会进入当前 UI。
- facets 查询键改用词典 `updatedAt`，不再为生成缓存签名扫描全部词条标签。
- 搜索输入防抖由 150ms 调整为 250ms，减少连续输入期间产生的中间查询，同时保持停止输入后的及时反馈。
- 查询缓存 Q2 新增后端运行时 `QuerySessionCache`：fuzzy 词条查询复用有序命中 ID，词根模式复用根/衍生关系 ID，页面内容仍从 SQLite 按需组装；相同查询合并构建，并受每词典 8 项、全局约 64 MiB、2 分钟 idle TTL 和 LRU 限制。
- 所有 SQLite 词典写入只在成功后递增运行时缓存 generation 并按词典失效；空 patch 和失败写入保留有效会话。查询命中路径同时改用轻量 metadata＋settings 上下文，不再读取无关 docs、corpus 或完整形态配置。
- 新增只读 Q2 查询会话基准脚本，可直接针对现有 SQLite 测试目录比较 fuzzy entries 与 root groups 的首次冷查询和重复热查询。

### 修复

- 统一移动应用栏、抽屉、词汇网络、应用内 tooltip、toast 和模态弹窗的全局 CSS 层级变量；toast 现在会显示在窄屏词条列表抽屉之上，同时仍低于需要用户处理的模态弹窗。
- 快速连续切换词条时，较早完成的详情请求不再覆盖后一次选择的自动滚动目标或关闭抽屉。
- 词条列表卡片的局部选中态同步补充 `aria-current`，切换词条和词汇网络返回后，视觉选中态与辅助技术读到的当前位置保持一致。
- 修复查询切换的 SWR 旧列表可能提前“完成”自动滚动、随后被新首窗替换而丢失目标的问题；待定位状态现在只允许由当前查询的就绪窗口完成。
- 为 Gloss 字体、字号、样式控件和逐字段搜索开关补充唯一表单字段名称，消除 Chromium/Edge 对缺少 `id` 或 `name` 的表单控件诊断，同时保持既有 `data-*` 保存逻辑不变。

## 2026-07-16

### 改进

- 搜索 S3.1 建立统一的逐值检索 record 契约：共享搜索模型现在为每个词形、标签、义项、备注和词源值保留字段及来源定位，现有 JavaScript matcher 也复用同一边界；SQLite 静态 projection 与 API `searchHits` 的后续结构和失效范围已同步写入契约文档。
- 搜索 S3.3 接通 SQLite 逐值 projection 与词条列表：静态非模糊搜索会返回实际命中的 `searchHits`，搜索摘要据此保留义项定位，不再为静态结果重复遍历本地字段或生成动态形态。

### 性能

- 搜索 S3.2 新增无独立 ID 的 SQLite `entry_search_values` 派生表；导入、词条保存、批量 patch、删除以及相关搜索规范化/标签替换设置变化会事务性维护词形、IPA、标签、释义、例句、备注和词源 records。动态形态不写入该表。
- 搜索 S3.3 将全部非模糊静态字段查询切换到 `entry_search_values`，覆盖 Unicode、NFC、case folding 和自定义等价规则，避免读取完整词典 snapshot。
- 搜索 S4 新增独立、无实体 ID 的 `entry_morphology_search_values` 派生表，保存形态求值顺序、真实模板组/子表/单元格坐标及原始/规范化值；词条写入局部维护，形态配置或搜索规范化变化全量重建，删除外键级联。严格及 fuzzy 的形态单字段、静态字段和混合查询现在均直接读取两张 projection，并返回统一 `searchHits`，不再导出完整词典或逐词条动态生成形态。SQLite 连接通过确定性函数复用共享 fuzzy 评分；大型候选集顺序扫描 projection，避免大型 `IN (...)` 查询和全部 records 的 Node.js 物化。
- 词条查询的结构筛选和无搜索路径不再为 summary 响应重建完整词条；前端查询失效键改用词典 `updatedAt`，搜索输入增加 150ms 防抖，避免每次按键都生成大型词典内容签名并立即发起读取。

### 修复

- SQLite 词条排序增加唯一 ID 作为最终稳定排序键，避免同词形、同时间及同位置记录在分页边界间漂移；普通词条列表和词根模式在 API 结果被 `hasMore` 截断时会在列表末尾显示最小加载数量提示。
- 补齐词条编辑、词条详情、筛选排序控件及各主要页面区域的无障碍名称本地化；切换中英文后，屏幕阅读器不再继续读出硬编码的中文标签。

## 2026-07-14

### 改进

- IPA 映射规则移除持久化实体 ID，改为按顺序保存的纯文本规则；词条形态组移除 `emorph` UUID，以 `entry_id + template_group_id` 作为组合身份和 override 外键。两类旧 ID 只在 JSON 导入迁移时删除，不再参与运行期跨类型 ID 防撞。
- 自由文本搜索现可按词典配置 NFC、Unicode 17 默认大小写折叠及自定义字面等价规则；规则按最长变体优先、单次替换，空规则和冲突规则会在保存前给出本地化提示。严格模式为默认值。
- 词条列表、词根模式、搜索摘要与高亮、搜索字段分析和词源自动补全共用同一搜索 normalizer；结构键与词源关系键继续保持各自既有的独立匹配边界。
- 标签筛选、手动词性识别、红色高亮标签和自动形态模板匹配改为大小写与码位精确匹配；SQLite `entry_tags` 不再保存 `normalized_tag` 派生列。词源 `source_key` 暂保持原有宽松匹配，之后改为稳定词条 ID 引用时再单独整理。
- 开发期 SQLite 移除没有实际升级脚本的 schema 版本字段与 migration 表；当前 schema 不匹配的测试库继续从 JSON 重建。下一个正式 release 才重新引入版本化 schema migration。
- 导入迁移现在会完成并清理旧词条、设置和语料字段；前端、核心模型与 SQLite 写入侧只按当前数据结构运行。前端启动也不再接受 `/api/state` 中的完整词典 payload，形态规则错误标签也不再识别旧单元格坐标格式。
- 其他设置的搜索配置改为按词形、IPA、标签、释义、例句、备注、词源和形态学分别保存“参与搜索 / 模糊匹配”开关；关闭字段搜索会禁用但保留其模糊匹配偏好，且不允许保存全部字段均关闭的配置。词源自动补全的模糊匹配也迁入同一 `search` 设置结构。
- 词条列表、词根模式、前端本地筛选、搜索命中摘要和数据分析的“当前搜索命中字段”现在统一读取词典级搜索字段配置；关闭形态搜索时不再生成形态搜索文本。读取 API 同步移除旧 `fuzzy` / `tagFuzzy` 参数，仅接受字段级 `fuzzyFields`。
- 基础自由文本搜索改为逐个独立值匹配：释义、标签、来源、备注和例句不再因彼此拼接而意外命中，字段级模糊匹配也遵守同一边界；需要多个标签或条件组合时应使用高级筛选。
- 词条列表搜索结果不再重复渲染首条释义；命中后续义项时保留命中摘要，并显示原义项序号（如“释义2”）。
- 精确搜索高亮现在会标出同一词形、释义、标签或命中摘要值中的全部非重叠命中；NFC、大小写折叠或自定义替换改变文本长度时，也会映射回正确的原始字符范围。

### 性能

- 词条读取 API 在搜索范围不含形态学、所有字段均为严格匹配、未启用大小写折叠或自定义规则且查询为可打印 ASCII 文本时，直接在 SQLite 中筛选静态字段；其他配置在 S3 检索投影完成前使用共享 JavaScript matcher。
- SQLite 的词典元数据、其他设置、IPA 设置、语言文档和语料保存不再在 repository 内部重建完整词典 snapshot，改为直接返回各自的局部 payload。
- SQLite 批量词条 patch 保存改为直接返回本次更新的词条及可选设置，不再为 repository 返回值重建完整词典 snapshot。
- SQLite metadata 读取改为轻量路径；autosave 现在拒绝缺少 docs/corpus 的无效请求，同一请求包含文档和语料时会正确合并两个局部结果。
- 词汇网络移除前端本地关系索引的双算与大型词典全量签名；改为直接等待 SQLite 关系 API，并使用词典更新时间作为轻量缓存键。
- 编辑表单现在按规范化后的语义内容判断是否有未保存更改：未改动的完整/局部词条编辑离开时不再触发保存确认；手动保存未改动的词条、词典配置、其他设置、IPA、形态学、语言文档或语料库时不再发送写入请求，并提示没有需要保存的更改。

### 修复

- 搜索规范化的“添加规则”按钮改用应用内统一的绿色勾线新增控件样式，不再引用没有配套样式的孤立类名。
- 修复新的搜索设置结构在词条列表卡片渲染中遗漏旧全局模糊变量，导致列表读取成功后仍显示“无法加载词条列表”的问题。
- 修复完整编辑在未改动、但当前设置不允许空发音、标签或释义时，会因 no-op 判断提前返回而绕过必填校验的问题。
- 词条编辑的必填校验统一改为应用内本地化 toast；一次保存会合并提示当前全部缺失的必填项目，不再让词形字段触发浏览器原生警告。
- 修复宽屏词条列表在新建、改名或局部保存后查询刷新时被暂时清空并回到列首的问题；刷新期间保留已渲染列表，查询完成后再定位待聚焦的当前词条。

## 2026-07-11

### 改进

- 其他设置的“显示”新增词条列表词性显示位置，可选择副标题、标签区或两者均显示；默认仅在副标题显示，避免重复渲染。
- 新建或保存无释义词条不再写入空释义对象；完整与局部编辑仍会提供仅存在于编辑态的空释义卡片。
- 词条详情中的形态表格组改为按子表实际宽度自动换列的响应式流式布局；窄屏仍保留单表横向滚动。
- 其他设置的“显示”新增词条栏目拖动排序，可统一调整详情与完整编辑中释义、词源、衍生词、形态学和词条备注的顺序；衍生词在完整编辑中仅只读显示。
- 完整词条编辑的栏目顺序调整为基本信息、释义、词源、形态学、词条备注，与详情展示及局部编辑的可编辑栏目顺序一致。
- 新增可写入显式临时目录的形态验收词典生成器与 SQLite 验收脚本，覆盖多表格组、子表、自动/手动模式、overlay、空单元格与空栏目设置。
- 形态表格编辑中的子表展开控件移至标题后方，改为带应用内 tooltip 的方向箭头；右侧仅保留删除操作。
- 其他设置的“显示”新增“空栏目”开关；默认不显示词条详情中的空释义、词源、形态学和备注区块，开启后保留它们作为局部编辑入口。
- 形态表格单元格留空时现在生成空白，不再默认引用词形；编辑器同时移除 `{}` 的灰色提示，显式填写 `{}` 仍表示引用词形。
- 形态表格配置页移除每个子表标题上方重复的“形态表格”眉题，保留可编辑的子表标题。
- 词条形态模型收束为 `morphologyMode: auto | manual`：SQLite `entries` 新增 `morphology_mode`，自动模式的词条级标题、备注和单元格例外按真实 `templateGroupId` / `tableId` 保存为 overlay；手动模式使用形态组顺序，空列表即明确不使用形态。自动转手动会实体化当前自动结果，并在其后保留 dormant overlay；编辑器以单一切换按钮在两种模式间转换，手动转自动会经确认放弃手动配置。
- 自动转手动同样改为应用内确认：弹窗说明会转移当前自动结果与隐藏 overlay，并提示之后恢复自动匹配会清空对应手动数据。
- 词条完整编辑与局部编辑的形态区改为按形态组和子表显示 override：支持 auto/manual 模式、自动命中组的词条级标题/备注/单元格 overlay、手动添加或移除多个模板组，以及手动组的上下调整顺序；旧单表下拉框不再参与保存。
- 旧 JSON 导入的形态迁移现在负责将旧 `entry.morphology`、`templateGroupId: "auto"` 和 `templateGroupId: "none"` 转换到当前 `morphologyMode` 形状；核心模型、repository 和前端持久化路径不再解释这些旧字段。开发期旧 SQLite 库不做 schema 升级，需从 JSON 重新导入。
- 新增 `lib/legacy-dictionary-migration.js`，集中处理旧 JSON 字段迁移、旧形态结构迁移和迁移报告；核心词典规范化模块改为只处理当前数据形状的默认值、ID 补齐和当前语义规范化，SQLite repository 不再内联 `morphology.tables` / `entry.morphology` 到新结构的迁移逻辑。
- 共享 `morphology-model` 正式切换为 `templateGroups`、组内子表、`sourceText` 单元格和词条 `morphologyGroups` / 嵌套 override 的当前结构；规则校验、动态生成和形态搜索均按多子表模型执行，模板组、子表和词条形态组 ID 纳入统一防撞检查。
- 前端完成形态学数据模型迁移的第一步：启动、词典状态规范化、ID 收集和词条保存改为保留 `templateGroups` / `morphologyGroups`；旧单表界面暂通过局部视图适配运行，避免共享模型升级后被误报为后端 API 断连。
- 词条详情页的形态展示已改为正式的模板组/子表渲染：一个词条可展示多个形态组及其全部子表，并按子表独立读取 override。兼容旧词典中“自动匹配 + override”的 `templateGroupId: "auto"` 记录，使其在匹配模板组的首个子表上正确生效。
- 自动形态学拆分为导航栏中的“形态函数”和“形态表格”两个独立页面；二者分别保存函数配置或表格配置，并在离开、保存快捷键中保持正确行为。旧 JSON 词典保存的 `toolNavOrder: "morphology"` 现在由导入迁移原位转换为两个新入口，前端不再长期兼容旧值。
- SQLite 读取与 JSON 导出停止回吐旧 `morphology.tables` 和 `entry.morphology` 字段；前端的临时单表编辑视图改由当前 `templateGroups` / `morphologyGroups` 在本地生成。
- 形态表格页面改为按模板组编辑：表格组可为空，可配置标题、备注和自动匹配标签，组内可新增、删除、排序多个独立配置尺寸和标题的子表；页面标题合并形态语法说明入口，新增操作采用绿色样式、删除操作采用红色样式。宽屏下备注紧随标题/标签右侧，并可向右扩展至最右上角的表格组删除按钮；窄宽度下备注下移而删除仍留在标题区域。子表标题后的重复尺寸摘要已移除，拖动排序限定由专用抓手发起。
- 形态表格配置页的普通单行输入按 Enter 不再意外提交保存；行数和列数输入按 Enter 会应用尺寸并重渲染表格。

### 性能

- SQLite `saveMorphology()` 在提交后只读取并返回形态模块，不再为模块保存路径重建完整词典 snapshot；API 响应维持既有 `{ id, updatedAt, morphology }` 契约。
- 词条形态组新增 `notes` 字段并写入 SQLite；详情页仅在对应形态组下展示该实例备注，模板组自身的备注不会泄露到词条详情或词条编辑界面。
- 词条详情中的子表标题不再重复写入表格左上角表头；标题仅显示在子表标题区域，左上角保留为空白的行标签表头。
- 词条详情的形态展示移除固定“形态组”前缀，仅显示实际配置的组标题和词条级备注。

### 修复

- 修复当前结构的 `morphologyMode: "auto"` 词条在 JSON 导入/转换为 SQLite 时，真实模板组 overlay（标题、备注、单元格覆盖）会被错误丢弃的问题。

## 2026-07-07

### 新增

- 新增 `scripts/check-default-repository.js`，通过临时数据目录真实启动 `server.js`，确认无环境变量时默认使用 SQLite repository，且 `CONLEXICON_REPOSITORY=json` 仍可显式切回 JSON repository。
- SQLite repository 骨架新增 `patchEntries()`，补齐批量词条 patch 语义，支持 `tags`、`pronunciation` 字段更新和同步 settings 合并。
- SQLite repository 骨架新增 `queryRootGroups()`，支持词根分组的搜索、排序、分页和 full/summary 返回语义；无搜索场景已使用 SQL projection 构建词根分组，搜索型请求仍保留完整共享语义回退。
- SQLite repository 骨架新增 `getEntryRelations()`，按现有响应格式返回来源匹配、衍生条目和同根组；来源和衍生查询已使用 SQL projection。
- SQLite repository 骨架新增 `getEntryFacets()`，支持词性 facets、标签频率和无词性计数的现有语义；当前已使用 SQL 聚合。
- SQLite repository 骨架的 `queryEntries()` 新增搜索、词性/标签/来源派生筛选、排序、分页和 summary/full 返回语义；结构化筛选、排序和分页已使用 SQL，下阶段再处理全文/模糊/动态形态搜索索引。
- SQLite repository 新增 metadata、settings、docs、corpus、morphology 和 IPA 模块级保存方法；当前已接入默认主服务，低频复杂模块仍通过 module blob 保存。
- SQLite repository 新增词条 CRUD，支持 `queryEntries()`、`getEntry()`、`saveEntry()` 和 `deleteEntry()`；当前已接入默认主服务，普通词条写入使用 SQL 增量 projection。
- SQLite repository 新增最小词典生命周期方法，覆盖创建、导入、导出、激活、删除、偏好保存和 state 读取；当前已作为默认 repository 使用。
- SQLite repository 骨架新增 JSON ↔ SQLite 最小无损往返：导入时写入完整词条 JSON、模块 blob 和核心查询 projection，导出时还原完整词典 JSON。
- 新增未接入主流程的 `SqliteDictionaryRepository` 骨架和 SQLite schema 初始化检查脚本，先验证 `.sqlite` 文件、schema migrations、核心词条表、模块 blob 表和第一批索引可在临时目录创建。
- 新增 `SQLITE_BACKEND_PLAN.md`，明确 SQLite 作为后续主存储的草案、schema 初稿、迁移顺序，并反推启动、词条查询、facets、词根关系、数据分析、质量检查、保存返回值和诊断修复等关键 API 契约。
- 新增 `SQLITE_MIGRATION_PLAN.md`，明确 SQLite 作为未来 canonical storage、JSON 退位为 legacy import/export profile，并规划转换服务、目录迁移脚本、导出 profile、备份策略和迁移报告。
- 新增 `dictionary-conversion-service` 骨架，集中 legacy JSON 导入解析和导出 profile 校验；`/api/import` 与 `/api/export` 已接入该服务，默认行为保持兼容完整 JSON。
- 新增 `scripts/migrate-json-data-to-sqlite.js` 迁移脚本，可将显式指定的旧 JSON data directory 转换到新的 SQLite data directory；脚本拒绝非空目标目录和嵌套源/目标目录，并输出 JSON migration report。
- 新增 `scripts/check-sqlite-migration.js`，使用临时目录验证 JSON 到 SQLite 迁移不会修改源目录，并能保留 active dictionary、界面偏好和词典内容。
- Repository 契约测试新增 corpus blob ID 防撞覆盖，确认未 SQL 化的语料 block/layer/unit ID 仍会与词条、释义等实体共享全局 ID 命名空间。
- 新增 repository/model 轻量检查脚本，使用临时数据目录验证词典规范化、导入解析、JSON repository 的创建、更新、导入覆盖、导出、删除、偏好保存和错误状态。
- 阶段 B2 开始接入词条级 API：新增词条列表、单条读取、单条保存和删除端点，并在 repository 检查脚本中覆盖这些端点。
- 新增设置、文档、语料、自动形态学、自动 IPA 与批量词条 patch 的模块级 API，为继续拆分完整词典保存路径做准备。
- 新增 `API_CONTRACT.md`，记录当前本地 HTTP API、完整快照兼容层、增量保存端点、实体 ID 校验范围和结构化错误码；`AGENTS.md` 增加同步维护 API 契约的长期规则。
- `API_CONTRACT.md` 新增阶段 B3 读取 API 草案，覆盖轻量启动状态、词条查询、facets、词源关系、语料读取和数据分析按需 summary 的后续契约方向。
- `API_CONTRACT.md` 补充共享查询索引、数据分析 widget query、planner、filter descriptor、诊断修复边界和 SQLite 兼容设计，作为后续数据分析 API 化与通用查询层抽取的草案。
- 新增第一批读取侧 API：词条列表查询参数、词条 facets 和词源/衍生/同根关系端点，并在 repository 检查脚本中覆盖。

### 改进

- 清理 SQLite 默认化后的文档状态：`NEXT_IMPLEMENTATION_HANDOFF.md` 移除过时的候选 SQLite schema 和“如果采用 SQLite”规划，`API_CONTRACT.md` 改为默认 SQLite 视角，`SQLITE_MIGRATION_PLAN.md` 明确 `index.json` 不承担 JSON/SQLite 存储分流。
- `SQLITE_BACKEND_PLAN.md` 按当前真实 SQLite schema 和默认 SQLite 状态更新，明确形态模板组/子表/词条形态组结构化表、`entries.etymology_description`、已移除 `entry_json`、后续实测事项和优化方向。
- `SQLITE_MIGRATION_PLAN.md` 更新 SQLite 默认切换清单和当前迁移策略，明确旧 JSON 词典暂时通过词典管理界面的 JSON 导入功能手动迁入 SQLite，自动迁移向导暂缓。
- SQLite 开发期 schema 新增 `entries.etymology_description` 投影列，并将形态学结构拆为模板组、子表、单元格、词条形态组和单元格 override 表；旧 `leftV/rightV` 设置暂时继续留在 morphology module blob，当前 SQL 开发中间态不做兼容迁移，测试 SQLite 目录需从 JSON 重新生成。
- SQLite repository 移除 `entries.entry_json` 存储字段；词条写入、单条读取、列表读取、词源关系、词根分组和导出快照现在都以 SQL projection 表为主结构，JSON 导出由 SQL 表组装生成。
- SQLite 检查脚本拆分职责：新增 schema/projection 检查、lifecycle smoke 和共享 SQLite 检查工具，`check-sqlite-repository.js` 改为薄聚合入口，完整行为一致性继续由 `check-sqlite-contract.js` 负责。
- `server.js` 默认 repository 切换为 SQLite；`CONLEXICON_REPOSITORY=json` 保留为 legacy/debug/回滚路径，README、API 契约和 SQLite 计划同步记录手动导入旧 JSON 词典的迁移方式。
- 前端启动流程改为先读取轻量 `/api/state`，再按需通过 `/api/dictionaries/:id` 加载当前词典完整快照；已加载且 `updatedAt` 未变化的词典会复用本地 snapshot，避免轻量 state 刷新时把前端词典内容覆盖为空。
- API 新增 `GET /api/dictionaries/:id` 完整词典快照读取端点，供启动、切换词典和兼容层按需加载使用；`API_CONTRACT.md` 同步记录轻量 state 与 active dictionary snapshot 的边界。
- 词典管理列表和删除确认的词条/词根统计优先使用 `summary.entryCount/rootCount`，避免轻量 state 下为 metadata-only 词典显示 0 或触发完整词典统计。
- 保存 API 响应继续收窄：metadata、settings、docs、corpus、morphology、IPA 设置、autosave 和批量词条 patch 现在返回局部 payload；前端保存后直接合并局部响应，不再为普通保存重新拉取 `/api/state` 和 active dictionary snapshot。
- 词条保存和删除的 repository/API 返回值继续收窄：`saveEntry()` 返回保存后的词条，`deleteEntry()` 只向 API 暴露更新时间；`patchEntries()` 暂时保持当前兼容路径。
- `SQLITE_BACKEND_PLAN.md` 更新形态学结构化 schema 状态，明确模板组、子表、单元格、词条形态组和 override 的 SQL 化边界，并记录函数/集合 DSL 源码不做函数级主表、生成结果和诊断只作派生缓存或索引。
- `AGENTS.md` 和 handoff 补充数据模型升级取向：只保证旧版本 JSON 能导入并转换成新格式，除非必要不为旧前端数据形状额外维护临时兼容层。
- `AGENTS.md`、SQLite 计划和迁移计划明确 JSON repository 冻结为 legacy/debug/迁移参考，不再要求随新增功能、schema 升级、读取优化或前端新数据模型同步更新；同时补充“任何对象 SQL 化前必须先判断必要性”的长期原则。
- `SQLITE_BACKEND_PLAN.md` 新增 SQLite repository 当前状态审计表，区分已 SQL 增量写入、已 SQL 查询下推、仍走完整快照/JS 全量逻辑和主服务尚未接入的部分。
- SQLite repository 的 metadata、settings、IPA、docs、morphology 和 corpus 模块保存改为 SQL 级写入，直接更新 `dictionary_meta` 或对应 `module_blobs`，并保留 IPA、形态和语料的局部实体 ID 校验。
- SQLite repository 的 `saveEntry()`、`deleteEntry()` 和 `patchEntries()` 改为真正 SQL 增量写入：只更新目标词条、释义 projection、标签 projection、来源 projection、相关 settings blob 和词典更新时间，不再为这些操作重写整库 projection。
- SQLite repository 的结构化读取开始下推到 SQL：无全文搜索的 `queryEntries()` 直接使用 `entries`、`entry_tags` 和 `entry_sources` projection 表完成词性、标签、来源、derivedFrom、排序和分页；`getEntryFacets()` 改为 SQL 聚合；`getEntryRelations()` 改为使用 SQL 来源索引查询来源和衍生条目。
- SQLite repository 的无搜索 `queryRootGroups()` 改为使用 SQL projection rows 构建词根分组、排序和分页，不再为普通词根模式入口导出完整词典；带全文、fuzzy 或动态形态搜索的 root groups 暂时继续回退共享 JS 语义。
- SQLite repository 的 `readState()` / `listDictionaries()` 改为只读取 `dictionary_meta` 并返回轻量词典 metadata 列表，附带即时 SQL 计算的 `summary.entryCount/rootCount`，避免启动索引阶段导出每个完整词典且不把派生统计写入 metadata；`API_CONTRACT.md` 同步记录正式接主服务前还需要前端按需加载 active dictionary。
- SQLite repository 的共享契约检查推进到完整契约，覆盖模块保存、批量词条 patch、偏好、导入覆盖、删除和错误状态。
- SQLite repository 的共享契约检查从 `entryCrud` 推进到 `readApi`，确认基础读取 API、facets、词汇关系、词根分组和读取一致性矩阵已与 JSON repository 当前语义对齐。
- Repository 契约测试 runner 新增早停阶段；SQLite repository 现在可复用同一套契约检查并通过到 `entryCrud` 阶段。
- Repository 检查脚本拆分为可复用契约测试 runner 和 JSON repository 入口；SQLite repository 已复用同一套 API/保存/导入导出语义检查。
- 建立最小共享 query 层，先接管数据分析中的词根/衍生关系统计和词根家族查询，为后续 API 化与共享索引查询打基础。
- 阶段 B 开始建立数据访问层边界：新增 `JsonDictionaryRepository`、词典模型规范化模块、API 路由模块、HTTP 工具模块和静态文件服务模块，将词典索引、词典 JSON 快照、导入、导出、创建、激活、删除、偏好设置、导入解析、数据规范化、API 分发和静态文件响应从 `server.js` 中抽离；`server.js` 现在只负责组装 repository、路由、静态服务并启动 HTTP 服务器，为后续索引、分页和 SQLite 评估保留兼容入口。
- 词典实体 ID 唯一性检查扩展覆盖释义、形态表和 IPA 映射规则；前端保存/导入提示与后端 repository 校验现在会一起识别这些对象的重复 ID，缺失 ID 的规范化补齐也会对这些对象和新词典 ID 执行静默防撞。
- 导入 JSON 时如遇词典 ID 格式无效，会提示是否作为新词典导入并重新生成 ID；未确认时仍拒绝无效 ID，避免静默改写来源数据。
- 新建、完整编辑、局部编辑和删除词条的前端保存路径开始使用词条级 API，完整词典快照端点暂时保留为兼容层。
- 其他设置、语言文档、语料库、自动形态学、自动 IPA、自动整理标签顺序和批量 IPA 生成改用模块级或批量词条 API；批量 IPA 生成检测到未保存 IPA 设置时会要求先保存设置再继续。
- 前端移除旧的完整词典保存 helper，普通运行期保存路径不再直接调用完整词典 PUT；后端完整快照端点仍保留为兼容层。
- 词典管理的名称、语言和描述保存改用词典元数据 API；页面卸载时的文档/语料自动保存兜底也统一走 autosave 入口。
- 自动整理标签顺序采用与批量 IPA 相同的严格逻辑：检测到其他设置未保存时，会要求先保存设置再继续应用排序。
- 批量词条 patch 增加字段白名单，目前仅允许更新 `tags` 和 `pronunciation`，并拒绝错误类型，避免批量端点绕过词条级校验修改嵌套结构或实体 ID。
- 增量保存改为局部实体 ID 校验：设置、文档、批量非 ID 词条更新等无关保存不再被历史重复 ID 阻断；词条、IPA、形态和语料等会改动实体 ID 的模块仍会检查本次保存范围内的冲突，导入和完整快照保存继续执行全量检查。
- 自动保存端点改为分发到文档和语料模块级保存，不再通过完整词典 patch 触发全量 ID 校验。
- 后端 API 错误改为返回稳定错误码；前端保存、导入、词典切换、偏好保存等失败时会读取错误码并显示本地化短提示，控制台仍保留原始技术错误。
- 词条列表普通模式新增读取 API 预备层：搜索、词性筛选和排序会调用后端词条查询 API，并在结果与本地筛选完全一致时使用 API 返回的顺序；不一致或请求失败时自动回退本地筛选。
- 词性筛选选项新增 facets API 接线：前端正常路径读取后端 facets，不再每次本地统计完整词性集合做一致性校验；本地统计逻辑暂时保留为 API 不可用时的轻量兜底。
- 读取 API 检查脚本新增一致性矩阵，覆盖普通搜索、标签显示替换、手动/默认词性识别、无词性、多词性、排序稳定性、分页和 facets，防止后端读取语义偏离前端旧行为。
- 词条读取 API 的词条排序和 facets 词性排序调整为与前端旧逻辑一致，减少读取预备层不必要回退。
- 形态学规则、表格规范化和动态形态形式生成抽出为前后端共享模块；词条读取 API 搜索现在会纳入自动生成的形态形式和词条级 override，并在一致性检查中覆盖。
- 词条读取 API 新增 `fields` 搜索字段参数，为后续手动配置搜索对象字段和例句升级为语料链接预留接口。
- 标签显示替换、词性识别、标签列表规范化、红色高亮标签和词条列表标签显示上限抽出为前后端共享模块，减少词条列表、搜索和 facets 之间的语义分叉。
- IPA 设置规范化、自动生成、规则上下文匹配、音节切分、重音解析和 IPA 对比工具抽出为前后端共享模块，为后续质量检查、数据分析和批量 IPA 逻辑后端化预留统一语义。
- 形态学规则引用解析、函数调用提取、替换语法校验和函数对象校验并入共享形态模块；后端保存形态配置时也会拒绝语法或函数对象错误。
- 词条搜索字段白名单、搜索字段文本抽取和读取 API 搜索文本生成抽出为前后端共享模块；前端本地筛选、搜索字段分析和后端词条查询现在复用同一套字段语义。
- 词条搜索的 fuzzy 评分与匹配逻辑并入共享搜索模块；读取 API 增加 `fuzzy`、`tagFuzzy` 和 `fuzzyFields`，为后续按字段分别配置模糊匹配预留接口。
- 质量检查的问题生成、Gloss 例句问题识别、词源网络问题识别、质量问题分组工具和词源来源解析抽出为共享质量模块，减少数据分析和高级筛选之间的语义分叉。
- 质量检查从数据分析子页迁移为独立工具导航页面；数据分析总览中的“质量问题”卡片现在跳转到质量检查页面，Glossed 例句分类只显示问题列表，不再额外统计 Glossed 例句数量。
- 词汇网络视图接入 `/entry-relations/:entryId` 读取 API；来源匹配和衍生关系优先使用后端结果，API 不可用时保留本地关系计算兜底。
- 词根模式新增 `/root-groups` 读取 API；前端词根模式正常路径改为直接使用后端词根组结果，不再每次本地计算完整分组做一致性校验，也不再在大词典 API 截断或失败时回退前端完整分组。API 返回分页截断结果时先渲染已返回页面，请求失败时显示失败状态，避免 3k/10k 测试词典把重型分组重新压回前端主线程。
- `NEXT_IMPLEMENTATION_HANDOFF.md` 和 `API_CONTRACT.md` 记录词根模式分页/窗口化 UI 暂缓到后端关系索引或 SQLite 评估之后再做，避免现阶段用简单无限滚动造成滚动条只能代表已加载页面的误导体验。
- 普通词条列表改为直接使用 `/entries` 查询 API 返回的顺序，不再每次先在前端本地筛选完整词条列表做一致性校验；本地筛选逻辑暂时保留给高级筛选、API 不可用和后续过渡路径。读取 API 临时上限提高到 10000，以避免未接入窗口化前截断当前 1k/10k 压测词典。
- 词性筛选选项改为直接使用 `/facets` 返回的词性集合，不再每次先在前端本地统计完整词性集合做一致性校验。
- 共享词条关系索引新增 `source key -> derived entries` 反向索引；词汇网络、词根模式、质量检查和 `/entries?derivedFrom=` 可复用同一关系索引，避免按来源查找衍生词时重复扫描全词条。
- 词根模式在 `/root-groups` 结果尚未完整加载时暂时禁用“展开全部”，避免大词典下该按钮重新触发前端完整词根分组。
- 数据分析总览移除“质量问题”卡片；数据分析渲染不再默认生成质量检查报告，质量检查仅由独立质量检查页面和质量高级筛选显式触发。
- 质量检查页面和质量高级筛选改用独立的质量报告构建入口，不再经过数据分析报告，也不再附带生成覆盖率、IPA、形态学、搜索字段和活动统计等无关分析内容。
- 词根模式、词汇网络和后端词源关系查询开始复用共享的词条关系模块；`API_CONTRACT.md` 补充后续词根模式读取 API 与关系索引优化设计。
- 数据分析页新增保守的报告缓存；词典内容、设置、语言、搜索或排序未变化时，页内切换标签会复用既有分析报告，避免重复全量重建。
- 质量检查页新增保守的报告缓存；词典内容、IPA 设置和界面语言未变化时，页内切换优先级/模块标签和刷新质量高级筛选会复用既有质量报告。
- 质量检查的词源来源解析和循环检测开始复用共享词条关系索引，减少来源检查时对全词条列表的重复扫描。
- 数据分析报告构建拆分为上下文、关系、覆盖率、标签、词形、IPA、形态学、搜索和活动等内部切片，并保留旧 report 输出结构；同时新增总览 widget 依赖声明，为后续可配置总览和按需分析 API 预留接口。
- 数据分析渲染开始按当前页面/子页构建必要切片；例如编辑进度页不再计算 IPA 或形态学统计，IPA 与形态学详情页也不再默认生成标签、词形和活动统计。
- 数据分析缓存从页面 report 缓存升级为切片缓存，不同页面和子页可复用相同的 IPA、覆盖率、关系、标签、词形、形态学、搜索或活动统计切片。
- 数据分析 relation slice 拆分为轻量关系摘要和完整词根家族排行；总览和覆盖率页不再为少量词根统计构建完整 `allRootFamilies`，只有进入“词根关系”子页或兼容全量分析时才生成完整排行。
- 数据分析 relation slice 与 rootFamilies slice 清理为互不覆盖的字段边界，relation 只提供关系计数和筛选 ID，rootFamilies 专门提供词根家族排行。
- 数据分析 rootFamilies slice 的摘要列表升级为未来可配置的 top N 词根家族，默认仍为 12，并在总览 widget 依赖声明中预留 `topRootFamilies`。
- 数据分析总览移除“标签频率”和“词根家族排行”卡片，改为显示覆盖率卡片，并同步收窄总览页请求的分析切片依赖。
- 标题栏词根数量改用共享关系模块的轻量计数逻辑，不再为显示统计文字而构建完整词根模式分组。
- 数据分析的页面/子页依赖、总览 widget 依赖、空切片结构、按需切片构建和切片缓存抽出为 `analysis-model`，前端仅保留依赖界面文案和高级筛选 action 的具体切片计算。

### 修复

- 修复词条虚拟列表高度估算过粗、动态高度测量可能改变滚动轨道，导致拖动滚动条时滚动条不跟随光标的问题；词条卡片估算改为按 body、标签 footer、质量问题行和搜索片段行分别计算，同一修复也覆盖语料虚拟列表的滚动回写。
- 有释义或搜索片段但没有 footer 的词条列表卡片改为视觉压缩样式；词条卡片副标题为空时不再渲染空行，高度估算同步纳入副标题有无。
- 虚拟列表的动态高度测量改为一帧内合并 offset 重建，减少快速拖动滚动条时由多次测量回调引发的主线程抖动。
- 虚拟列表在滚动活跃期间延迟应用动态高度测量结果，停止滚动后再统一修正 offsets，避免首次拖动大词典滚动条时持续扰动原生滑块映射。
- 虚拟列表滚动活跃期间将窗口渲染节流到约 50ms 一次，动态高度/offset 修正改为滚动中低频合并、停止滚动后约 180ms 带锚点补齐，减少大词典拖动滚动条时的主线程扰动。
- 虚拟列表新增运行时行高缓存，按宽度档、列表模式和行内容签名复用实测高度，减少大词典首次拖动后反复从粗估高度暖机造成的滚动轨道漂移。
- 修复数据分析总览移除“质量问题”卡片后，摘要指标网格仍按旧的六列布局保留右侧空位的问题。
- 修复局部编辑提交按钮误显示为“保存配置”的文案问题，改为通用“保存”。

## 2026-07-02

### 新增

- 中文品牌名更新为“构典”，并同步 README 与界面标题。
- 新词典的自动 IPA 设置默认开启“单音节词不标重音”。
- 新增 `Ctrl`/`Cmd` + `Enter` 新建词条快捷键；焦点位于输入框、文本框、下拉框或其他可编辑区域时不会触发，并沿用未保存编辑的“保存 / 放弃 / 取消”确认流程。
- README 新增快捷键说明，记录保存快捷键与新建词条快捷键。
- 词条详情中的未记载来源现在可点击创建为空来源词条，新建草稿会自动以该来源形式填充词形。
- 新增本地压力测试词典生成脚本，可在 `data/` 下生成使用规范类型前缀 UUID 的 1000 条随机词条测试词典。
- 其他设置新增“词条列表中显示原始标签”开关，可让词条列表标签忽略显示替换并直接显示原始标签。
- 其他设置新增词条列表标签显示上限，可配置 2–10 个标签 chip，默认为 3，并将省略号计入上限。

### 改进

- 新增 `AGENTS.md` 作为长期协作与工程约束文档，记录任务类型与授权边界、测试端口管理、验证命令、changelog 提交流程、README 更新要求、数据不变量、持久化边界和 UI 验收检查项；`NEXT_IMPLEMENTATION_HANDOFF.md` 改为引用该文件并专注阶段性交接；README 补充响应式应用外壳说明。
- 逐步淘汰原生 title 提示：导航与 Gloss 样式等应用内 tooltip 控件改用 `aria-label` 翻译键，并移除运行时清理导航 title 的旧逻辑。
- 删除旧的 `data-i18n-title` 本地化兼容逻辑，后续提示文案统一通过 `aria-label` 与应用内 tooltip 承载。
- 应用启动时使用统一的 `app-booting` 水合阶段隐藏主界面壳，等待后端状态、语言、响应式导航和首轮渲染完成后再显示，减少刷新时默认标题、按钮、控制栏和导航状态短暂闪烁。
- 启动阶段会读取本地主题缓存以提前应用暗黑背景；真实主题设置仍以 `data/index.json` 为准，并在后端状态返回或主题切换后同步缓存。
- 释义编辑中的“例句”和“释义备注”改为按需添加：默认只显示释义输入框，有既有内容时自动展开，否则通过“添加例句”和“添加释义备注”按钮手动创建；完整编辑和局部编辑保持一致。
- “添加释义”“添加例句”和“添加释义备注”统一使用绿色描边的正向添加按钮样式。
- 词典管理中的 JSON 导出入口移至词典列表卡片，每个词典都可直接导出；当前词典在列表中以绿色“当前”状态按钮标记，切换当前词典的入口也统一保留在列表卡片内。
- 移动端新增紧凑应用栏，并将工具导航与词条列表接入抽屉式打开/关闭骨架；选择模块、选择词条或新建词条成功后会自动回到主内容区。
- 触发标签、词性、高级筛选或数据分析“当前搜索命中”等词条结果入口时，会自动显示词条列表：移动端打开词条列表抽屉，桌面端自动展开已收起的词条列表。

### 修复

- 修复移动端抽屉打开时，保存/放弃/取消等通用确认弹窗会被抽屉遮挡的问题；确认弹窗层级现在高于工具导航与词条列表抽屉。
- 修复词条列表隐藏或抽屉关闭时触发词条跳转/保存后，自动滚动可能因隐藏状态测量不可靠而失效的问题；现在会记录待聚焦词条，并在列表重新显示后滚动到当前词条。
- 修复极窄宽度下词条详情头部操作按钮换行后仍被左侧标题与标签块撑开，导致按钮与标签之间出现大块空白的问题。
- 修复极窄移动端下内容重排可能挤到顶部应用栏上方或被顶部应用栏覆盖的问题；移动端应用栏改为占位的 sticky 首行。
- 修复中等宽度下刷新时工具导航先按展开状态渲染再自动收起、词条列表跟随展开态位置短暂移动的问题；启动/稳定阶段会暂时禁用关键布局过渡，并在显示前先完成词条列表测量。
- 修复刷新或开屏时词条列表在 fixed 布局变量尚未测量完成前短暂出现在左上角的问题；词条列表只有在布局测量 ready 后才进入 fixed 定位。
- 修复新建词条保存后、完整编辑或局部编辑改名导致排序位置变化后，词条列表不会自动滚动到保存后词条位置的问题。

## 2026-07-01

### 新增

- 质量问题高级筛选会在词条列表卡片下方显示对应的问题类型小卡片，并在悬浮时展示包含优先度、模块和具体问题的详情卡。
- 词条列表高级筛选条新增刷新按钮，并将循环切换按钮独立为刷新按钮右侧的单独控件。
- 词条列表的基础词性筛选新增“无词性”选项，可筛出未识别到词性的词条。
- 质量检查新增 IPA 问题类别，纳入缺少 IPA 与多个主重音检查；多个主重音按中优先级处理，并参与模块循环筛选。
- 词条列表筛选/排序行新增常驻的新建词条图标按钮，详情页滚动到任意位置时仍可快速新建词条，并使用应用内 tooltip 说明功能。
- 全局黑/白主题选择现在会保存到 `data/index.json`，重启或刷新后会恢复上次选择。

### 改进

- 词条列表高级筛选控制统一为单行控制条，长筛选名称会优先截断以保留刷新、循环和退出按钮。
- 数据分析质量检查页将类别切换与高级筛选入口整合：类别按钮保留数量与空状态变灰，只切换本页问题列表；“在词条列表查看”按钮负责进入高级筛选。
- 数据分析中的词性分布，以及标签频率中被当前词典识别为词性的标签，现在会触发词条列表的基础词性筛选，而不是标签高级筛选。
- 词条列表卡片右键不再直接新建衍生条目，而是打开可扩展的词条操作菜单，提供编辑、新建衍生条目和删除条目等操作。
- 词典管理入口移入左侧工具导航，默认排在最下方，并纳入按词典保存的工具导航重排设置。
- 标签排序、质量检查高级筛选、自动形态学语法和 IPA 音节划分说明统一改用同一套信息弹窗，并将说明按钮提示统一为应用内 tooltip。
- 局部编辑模式下的词源来源输入框现在也支持来源词条自动补全，与完整编辑页共用候选、键盘选择和失焦隐藏逻辑。
- 将高级筛选图标按钮、词根展开/收起、IPA 规则和语料库图标按钮、省略标签 chip 的原生 title 提示替换为应用内 tooltip；IPA 虚拟键盘移除重复符号提示，仅保留无障碍标签。
- 省略标签 chip 的应用内 tooltip 现在会按词性标签和红色高亮标签的样式渲染隐藏标签。
- 词条列表中可见标签 chip 的应用内 tooltip 改为统一显示“原始标签”和已配置的“显示替换”，避免依赖不稳定的视觉截断检测；省略号 chip 仍只显示被隐藏标签列表。
- 其他设置中的 Gloss 样式控件改用应用内 tooltip，不再触发浏览器原生 title 提示。

### 修复

- 修复高级筛选刷新后当前筛选已无匹配对象时仍残留旧词条的问题；若其他可循环变体仍有结果，则继续显示循环按钮。
- 修复无标签或无释义词条在词条列表卡片中标签与质量问题小卡片位置、尺寸异常。
- 修复缺少释义/搜索片段的词条卡片仍保留普通卡片最小高度，导致标签或质量问题标签上方出现大块空白的问题。
- 修复质量问题高级筛选在切换界面语言后，当前筛选名称和词条卡片问题标签仍停留在旧语言的问题。
- 修复标签组合、词性、词长、IPA 音位等统计型高级筛选名称在切换界面语言后未完整更新的问题。
- 修复 IPA 自动生成一致、宽松不一致、严格不一致等循环高级筛选名称在切换界面语言后未更新的问题。
- 修复词条列表高级筛选控制条中标签、图标按钮和退出按钮在中英文模式下实际高度与垂直对齐不一致的问题。
- 修复词条列表高级筛选标签过长被省略时无法查看完整内容的问题；溢出标签现在会使用应用内 tooltip 显示完整名称。
- 修复质量问题高级筛选中词条卡片位于列表底部时，质量问题悬浮详情向下展开被截断的问题；下方空间不足时会自动改为向上展开。
- 修复向上展开的质量问题悬浮详情在鼠标移开淡出时短暂跳回下方的问题。
- 修复质量问题悬浮详情在列表底部附近触发时可能扩大滚动区域、导致滚动条闪烁且详情卡无法稳定显示的问题。
- 修复跳转到词条时，虚拟列表平滑滚动可能被卡片实测高度更新打断，导致词条列表自动滚动偶发未到位的问题。
- 修复词源来源词条自动补全可能被旧的失焦延时隐藏任务误隐藏，导致提示框偶发不显示的问题。
- 修复词条详情页向下滚动、标题离开视口后，词条列表仍按标题占位计算高度而在下方留下额外空白的问题；桌面展开布局下词条列表会作为固定侧栏按当前视口可用高度延长，不再参与页面自然高度计算。
- 修复桌面工具导航展开/收起过渡期间，固定定位的词条列表可能滞留在旧横向位置，并在下一次切换时显示到相反错误位置的问题。
- 修复右侧详情滚动触发词条列表重测时，虚拟列表因反复清空实测行高而逐渐漂移的问题；非底部状态保持顶部锚点，已在底部时保持底部锚点。
- 修复关闭词汇网络后虽然跳转到网络当前词条，但词条列表不会自动滚动到对应卡片的问题。
- 修复宽屏英文界面下 Conlexicon 标题与词典管理、导航收起按钮重叠的问题；词典管理入口移入工具导航后，英文品牌标题不再进行额外响应式缩小。
- 修复应用内 tooltip 在快速移出按钮、窗口失焦或导航布局切换时偶发滞留不消失的问题。
- 修复暗黑模式下浏览器原生滚动条可能仍按浅色方案渲染的问题。
- 修复浅色模式下词条列表省略标签 chip 的应用内 tooltip 仍使用深色背景、与标签展开场景不协调的问题。
- 修复词条列表标签显示上限和 IPA 默认重音输入可能触发浏览器原生未本地化校验提示的问题；相关错误改由应用内本地化提示处理。

## 2026-06-30

### 新增

- 其他设置新增词性标签配置；可手动指定哪些词条标签识别为词性，并支持同一词条在词条列表、详情、筛选和数据分析中显示与统计多个词性。
- 其他设置新增自动整理标签顺序，可按统一标签列表批量重排词条标签并在执行前弹窗确认。
- 数据分析的 IPA 自动生成检查新增“一致”统计项，并可与宽松不一致、严格不一致高级筛选互相切换。
- 数据分析覆盖率条目的高级筛选入口统一为可循环筛选；有释义、IPA、形态表格与总览入口保持一致，有例句、有备注、有来源可切换到对应的“无”筛选。
- 数据分析质量检查页的选项卡和高级筛选入口按优先度、检查模块分组；模块筛选覆盖词形、标签、词源网络、Glossed 例句和其他问题，并支持循环切换。

### 改进

- 词典管理、其他设置、自动 IPA、自动形态学、语言文档和语料库的未保存离开确认改为“保存 / 放弃更改 / 取消”三选项；语言文档和语料库在自动保存关闭时适用。
- 高级筛选循环切换按钮的箭头图标改为居中显示。

## 2026-06-24

### 新增

- 新增词典级语料库，支持有序语料块、发言人/模态语料层、独立语料单元、父级链接、属性继承、标签与备注。
- 新增语料完整性检查，检测缺失单元、重复父级与实体 ID 冲突。
- 新增语料单元 Gloss 名称渲染，并可分别配置单元卡片、单元内容标题和词条例句的渲染对象与对齐方式。
- 新增 `\gla`、`\glb`、`\glc`、`\ft` 的独立字体、字号、粗体、斜体与 small caps 样式设置。
- 新增语料库与语言文档自动保存设置，并在关闭页面或程序时执行最终保存。
- 新增词典导入 ID 冲突确认，可选择覆盖现有词典或取消导入。
- 新增全局界面语言记忆，保存在 `data/index.json` 中。
- 新增词条列表和词条详情标签点击筛选；主标签使用普通词性筛选，次级标签使用高级筛选。
- 新增词典级左侧工具导航排序。
- 自动 IPA 映射规则支持拖动卡片调整顺序，并按词典保存规则优先级。
- 桌面工具导航支持在完整导航与图标栏之间切换；宽屏默认展开并在当前会话记忆选择，中等宽度强制使用图标栏且隐藏切换按钮。图标栏提供稳定的中英文悬浮/焦点提示、无障碍状态和更直观的功能图标。
- 桌面词条列表支持完全收起与重新展开，纯图标按钮置于词典标题之后，使用应用内提示以及展开向下、收起向右的箭头；主内容区会自动扩宽，搜索、排序和虚拟列表状态在切换后保持不变，并修复 800–980px 双栏布局下列表高度过早受限的问题。

### 改进

- 页面切换时的局部编辑和完整编辑行为改为“保存”“放弃更改”或“弹窗提示”三种模式。
- 词根模式跳转到未展开的衍生词时会自动展开目标词根，并正确定位多来源词条的对应实例。
- 语料单元编辑内容现在可以即时更新渲染预览，不必等待保存完成。
- 自动保存不再退出当前语料编辑状态，也不会清除当前草稿和撤销历史。
- 数据分析与其他设置卡片改为响应式瀑布流布局，长卡片不再撑开同一网格行。
- 自动 IPA、自动形态学和其他设置移除不必要的最外层大卡片，使子区域边界更清晰。
- 其他设置改进宽屏空间利用，并调整渲染对象、标签替换等长文本输入区域。
- README 补充语料库、Gloss 样式、保存策略、导入保护与全局语言设置说明。
- IPA 映射改为严格按照列表从上到下匹配；规则始终读取原始词形，生成结果不会被后续规则再次读取，较早规则消耗的字符不会再参与后续匹配。
- 改进中间宽度与窄屏下的通用布局收缩和换行；词条详情、设置、分析等卡片不再被内部 Grid、Flex 或长文本撑出边界。
- 形态表格与对齐 Gloss 在空间不足时保持卡片内部局部横向滚动，不再引起页面级横向滚动。

### 性能

- 全局渲染改为只更新当前打开的功能模块；未打开数据分析时不再生成分析报告。
- 词条列表、词根模式衍生词和语料列表加入动态高度虚拟滚动，页面只保留可见区域附近的卡片。
- 虚拟列表保留选中项跳转、词根展开、多来源上下文与窄屏独立滚动行为。

### 修复

- 修复语料库为空时仍存在额外滚动空间的问题。
- 修复 Gloss 多行对齐未生效、`\ft` 参与对齐以及对齐后字号异常缩小的问题。
- 修复语料自动保存导致编辑状态、草稿和撤销记录丢失的问题。
- 修复词根模式下跳转到衍生词时可能定位到错误实例的问题。
- 修复设置和分析网格因超长卡片产生大面积垂直空白的问题。
- 修复原生单行输入框裁切 `d͡ʒ`、`t͡ʃ` 等跨字符组合附加符号的问题；IPA 映射、音节规则、沙盒输入以及完整和局部词条发音现在使用保持单行行为的文本区域。
- 修复特定窗口比例下词条详情子卡片和操作区超出父卡片，以及最窄视口仍出现页面横向滚动的问题。

### 安全与兼容性

- 词条、语料块、语料层和语料单元使用跨类型实体 ID 唯一性检查，前后端保存时都会阻止重复 ID。
- 保持旧词典 JSON 的配置默认值与数据结构迁移逻辑，新增设置缺失时会使用兼容默认值。
- `data/` 继续保持 Git 忽略，个人词典不会进入版本控制。
