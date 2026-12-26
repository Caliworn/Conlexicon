# 审计未解决问题清单

这是长期维护的唯一待处理问题清单，收录代码审计、安全审计和技术债复查中仍未解决的问题。交接文档只保留入口，不再另列这些条目。

- 以往审计范围、基准提交和证据见 Git 历史。文中“已复现”仅指当时的隔离测试。界面重构后仍需区分可稳定复现的行为、仅在特定时序下出现的风险和人为损坏响应才能触发的校验缺口。
- 词典读写均用临时数据目录。浏览器测试按操作区分“服务器尚未收到请求”和“服务器已写入但浏览器尚未收到回执”两种情况。
- **不在范围内**：
  - 皮肤与液态玻璃问题（LQ-7 的待实测风险见液态玻璃规范第 9 节）、待视觉审查事项，见交接文档；
  - 已有专题计划的功能工作，见各计划文档。

编号规则：A 为行为或安全问题，C 为代码质量与清理，R 为待测量或待决定的风险。编号不复用；条目解决后删除，不重新编号。行号会随代码变化，接手时按函数名定位。

## 1. 保存、界面与数据一致性

### A04：docs＋语料联合自动保存可能部分提交

- `POST /api/dictionaries/:id/autosave` 在 `lib/autosave-http.mts` 的 `saveModules()` 中依次调用 `saveDocs()` 和 `saveCorpusItem()`。仓库分别开启并提交事务。
- **语料写入失败时**，先提交的文档可能已保存。客户端收到合并错误后将两份草稿都标为结果未确认，须由用户核对。
- 服务端见[模块级保存](API_CONTRACT.md#词典元数据与模块级保存)。客户端的 `app/workspace/draft-saves.ts` 合并两个页面的片段，按片段核对回执。验收还要覆盖浏览器[隐藏和退出](APP_SHELL_SPEC.md#文档和语料的退出保护)时的发送。
- **处理方向**：先明确联合请求的成功契约，再选择单事务保存或拆成两个独立请求；响应和前端状态必须能表达实际结果。

### A05：普通编辑没有版本条件，多窗口旧草稿会覆盖新修改

- **现状**：普通词条 PUT 不比较客户端的编辑基准版本，直接写入完整词条并生成新的 `updatedAt`。
- **影响**：两个窗口从同一版本开始编辑，后保存的旧草稿会静默覆盖先保存的修改。SQLite 事务只保证单次写入完整，不能识别草稿是否过期。
- **证据级别**：普通 PUT 和 `saveEntry()` 都已确认没有条件更新。“新建来源并绑定”的专用路径有 `expectedUpdatedAt`，但不保护普通编辑，不能视为已解决。
- **定位**见 `lib/api-routes.js` 的普通词条 PUT 和仓储的 `saveEntry()`。
- **计划**与 A20 合并设计，见[增量保存计划第 4 节](ENTRY_INCREMENTAL_SAVE_PLAN.md#4-a05-设计基于-updatedat-的条件保存)。PUT 强制提供基准和冲突时的“覆盖保存 / 取消”已定，实施仍搁置。F3 只记录打开时的编辑基准。
- **版本风险**。用临时 SQLite 词典连续保存 60 次，正常时钟下时间戳互不相同。仅将测试进程的时钟固定在同一毫秒，第一次保存后读回基准，第二次写入了不同内容，读回的 `updatedAt` 仍相同。A05 启用前须验证相同毫秒、时钟回拨时旧基准也会失效。
- **覆盖导入**时也要验证词典、词条 ID 与时间戳全部相同的情况。先完成覆盖，再送达此前的旧 PUT，可能重写刚导入的条目。相反顺序下，迟到的旧回执由前端丢弃。仅加当前窗口的交互锁无法阻止在途写入，复现见 `scripts/experiment/ordering.js`。

### A28（P2） 搜索命中片段重复且缺少释义词性

- 词根模式的衍生词行已能显示和高亮第二条释义以及该释义的词性。仍需处理摘要与命中片段的关系。`ui/list-rows.ts` 的 `snippets()` 只排除第一条有文字的释义，命中片段只含编号和文字。
- 与[搜索优化计划第 5 节](SEARCH_OPTIMIZATION_PLAN.md#5-命中显示待出方案)一起决定何时保留片段、如何显示释义自己的词性，以及普通和词根模式是否共用同一规则。

### A30（P2） 窄屏隐藏页头操作后没有其他入口

- 在 320px 宽的 Edge 中，`styles.css` 隐藏普通 `.top-actions`，下列操作只在[工具页页头](APP_SHELL_SPEC.md#工具页页头)提供。
  - 词典管理：新建词典、导入 JSON。
  - IPA：“补全空发音”“重写全部发音”两个批量按钮。
- 语料页原有同样的问题，保存按钮已移进语料卡片。标签、分析、质量、形态表格和语言文档的页头操作用 `.view-header-tools` 或单独规则保留，不受影响。
- 验收时，窄屏能用触屏完成以上每项操作，320px 下不溢出；宽屏布局不变。

### A41（P3） 请求体顶层不是对象时，接口返回 500 或照常写入

- 读取请求体的 `readRequestBody()` 只解析 JSON，“顶层必须是对象”由各路由自己检查，有的路由不检查。2026-12-10 用临时数据目录的一次性服务实测：
  - `POST /api/dictionaries` 发 `null`：500，错误码 `unknown_error`，消息是 JS 报错 `Cannot read properties of null (reading 'name')`。
  - `PUT /api/preferences` 发 `null`：500，消息 `Cannot convert undefined or null to object`。
  - `POST /api/dictionaries` 发 `[]`：201，创建一本“未命名词典”。
  - `POST /api/import` 发 `null`：400 `invalid_import_payload`，行为正确。
- 前端客户端不会发这样的请求，影响限于 HTTP 边界的契约：外部输入应该在边界返回稳定的 400，而不是内部异常或静默写入。
- 处理方向：在 `readRequestBody()` 或路由入口统一要求顶层是普通对象，否则返回 400 和稳定错误码，并删掉各路由重复的顶层检查（保留对字段的检查）；同步更新 `docs/API_CONTRACT.md`。
- 验收时，所有接受请求体的路由对 `null`、数组和标量都返回 400，不写入数据；空请求体的现行行为不变。

### A45（P2） 解除最后一条例句连接后，空释义仍参与自动形态匹配

- 词条带标签 `base`，第一条释义带 `v`，第二条只有例句。同一槽位里两张表分别匹配 `base` 和更具体的 `base + v`。解除第二条释义唯一的连接后，两条释义仍在，仍能搜到仅由第一张表生成的词形。只改词条备注再保存，第二条释义消失，该词形的搜索结果从 1 变成 0。解除后直接导出再导入也只剩第一条释义。
- `lib/sqlite-dictionary-repository.js` 的 `unlinkCorpusItem()` 和 `deleteCorpusItem()` 带 `unlink=true` 两条路径都复现。两者移除连接并重写静态搜索投影，留下完全空白的释义。普通保存和导入按 `definitionHasContent()` 过滤它。
- 处理时协调[语料库规范](CORPUS_SPEC.md)的解除连接保留释义与[形态规范](MORPHOLOGY_SPEC.md)的空释义规则。验收时，解除后、再保存无关字段后和导出再导入后，释义、形态匹配和词形搜索结果一致。仍有标签、文字、备注或其他例句的释义应保留。

### A46（P2） 资料覆盖把同一释义的多条例句计为一项

- 同一释义连接三条不同语料，详情返回三条例句，`coverageBreakdown` 的例句行却返回 `itemCount: 1`。分析页将它显示为“共 1 项”。
- `analysisEntryStatsFromDatabase()` 用 `COUNT(DISTINCT definition_id)` 统计有例句的释义数。`scripts/repository-contract.js` 只核对例句覆盖的词条数。
- 建议按连接数统计例句项目，同一语料在多个释义中使用时每处各计一次。验收时分别核对项目数和去重后的覆盖词条数。

### A47（P2） 带时区偏移的导入时间使编辑活动统计与筛选不一致

- 导入两条词条，创建时间分别为 `2026-07-02T00:30:00+02:00` 和 `2026-07-02T02:00:00.000Z`。按 UTC，7 月 1 日和 2 日各一条。活动统计符合预期，用两行返回的筛选条件查询却分别得到 0 条和 2 条。
- `analysisActivityStatsFromDatabase()` 用 SQLite 的 `STRFTIME` 换算日期，`entryQueryWhereClauses()` 直接把原始时间戳字符串与 UTC 日界比较。
- 验收时，创建和更新日期都覆盖跨日的时区偏移和常规 UTC 时间戳，统计与对应筛选的词条集合一致。

### A48（P3） 只含空格的字段使资料覆盖与有无内容筛选不一致

- 导入两个词条，其中一条的备注和 IPA 只有空格，释义有标签但文字只有空格。释义、备注、IPA 的覆盖词条数分别为 1、0、0，用各行的“有内容”筛选却分别得到 2、1、1 条。
- `analysisEntryStatsFromDatabase()` 用 `TRIM` 判断，`entryQueryWhereClauses()` 只排除空串。验收时统计与有、无内容两种筛选统一判断空白，保留仅有标签的释义本身。

### A49（P3） 只改标签颜色仍使词条和词根组游标失效

- 查询普通词条、带搜索的词条和词根组，各取第一页。只把一个标签改为红色，generation 仍为 1，但三种查询用原游标继续翻页都返回 409 `query_cursor_stale`，原因为 `descriptor`。
- `changeTagRegistry()` 只改颜色时仍推进词典 `updatedAt`，`lib/query-session-cache.js` 的 `createQueryDescriptor()` 把它纳入查询身份。现有标签测试只比较 generation。
- 按 [API 契约](API_CONTRACT.md)中只改颜色不使查询会话失效的约定，验收应实际用旧游标续页，同时确认修改显示名等影响查询的操作仍使旧游标失效。

### A57（P3） 窄屏 IPA 沙盒展开长结果后遮住保存按钮

- 320×568 时展开映射和音节划分，输入 80 次 `ma`，达到 160 字符上限。滚到页底时沙盒高 560px，收起按钮中心已在视口上方，保存配置按钮中心命中吸顶页头，仅底部一小段可点。
- `styles.css` 中页头内的 `.ipa-sandbox-steps` 随内容换行增高。建议限制展开结果占用的高度，超出时在结果区滚动。验收时长结果可读，收起和保存操作都能直接点击。

### A70（P3） 快速录入结果未确认后，后续保存使同名标签无法区分

- 将标签 `loan` 的显示名设为 `borrowed`。快速录入一个带新标签 `borrowed` 的词条，让服务端提交成功，浏览器收到 500。暂缓词典重读响应，放弃快速录入草稿，在另一词条上同时填入 `loan,borrowed` 并保存，再放行重读。
- 在 `3e37928` 和 `c115ba5` 上用临时词典和 Edge 复现。两个原始值都已保存，但详情里的两个标签及其无障碍名称都只显示 `borrowed`，切换语言也不恢复。刷新页面或让重读先于第二次保存完成，才能看到 `loan` 的原始值。
- `app/workspace/entry-writes.ts` 的 `beginChange()` 收到后发写入的回执时使在途重读失效。回执有新计数，但第二次保存没有新登记标签，回执不含 `tagRegistry`。`dictionaries.ts` 的 `merge()` 因而沿用旧登记表，丢失了重读返回的 `displayAmbiguous`。
- 验收时交换两次响应的顺序，确认无需刷新即可区分两个标签，`loan` 的无障碍名称为 `borrowed (loan)`。分别核对计数和登记表的更新，旧响应不能覆盖较新的计数、标签改动或同 ID 重导后的词典。

### A85（P3） 英文 API 错误提示使用中文标点

`app/core/api.ts` 的 `apiErrorToastMessage()` 默认使用全角冒号连接标题与错误详情。核对中英文和调用方自定分隔符。

## 2. 规则执行与算法

### A10：IPA 前后文条件：语义缺陷、静默降级与执行时间失控

`lib/ipa-model.mts` 的 `conditionMatches()` 把用户写的前后文条件直接当作原生正则执行，同一模型在前端和后端都会运行。下面三个问题出在同一处，必须一起决定，不能分开修（原第 1 点“锚点只约束一个分支”已于 2026-10-31 用非捕获分组修复）：

1. **无效正则静默降级**：语法错误的条件（如 `[`）会被接受，并退回按字面匹配开头或结尾；保存时也不校验。规则含义在用户不知情时被改变。
2. **执行时间失控（ReDoS）**：此前用嵌套重复条件配约 30 个重复字符做隔离测试，1.5 秒内未结束，由测试超时终止。这不是常规规则的典型耗时，但恶意导入或意外复杂的规则都可能卡住页面或 Node 服务。
3. **每次调用重新编译**：批量生成时开销明显。

- **安全复核（2026-10-25）**：当前 `conditionMatches()` 仍同步使用原生正则，没有可终止执行边界。独立 Worker 中以 30 个重复字符加失败后缀执行嵌套重复条件，500ms 内未完成，由主线程显式终止并等待 Worker 退出；未向真实服务或浏览器发送阻塞输入。此前安全修复没有解决本项，不把重新编译优化或锚点修正当成 ReDoS 防护。

- **归属**：2026-10-01 决定由交接文档路线图第 3 阶段“音系与形态规则引擎”（IPA 模块重写）处理，旧模块不再扩展功能；锚点分组已先行修复。
- **处理顺序**：
  1. 先决定规则能力：继续支持完整正则并加可终止的执行边界，还是改为受限的条件语法。捕获语法错误、复用编译结果都解决不了第 3 点；只用于排队、没有超时终止的 Worker 也不算解决。
  2. 再按选定方案一起修错误提示（保存时和沙盒中）以及编译复用。
- 先单独修无效正则的处理再改语法，会让用户规则迁移两次。
- 改动会改变已有规则的生成结果，需在 CHANGELOG 说明；如果改为受限语法，还需要设计已有规则的转换或提示。

### A25（P2，安全）：旧形态 JSON 的轴长度缺少导入预算

旧形态 JSON 用行数与列数声明表尺寸。`legacyMorphologyTemplateTable()` 要按各轴声明创建标签及稳定 ID，仍缺少每轴和一次导入的规模预算。需要在旧格式转换的边界确定合适的上限，给超出范围的导入返回稳定错误。

## 3. 无关的全量工作

A13（局部保存后整本重新规范化）与 A14（前端完整词典快照）已于 2026-10-19 处理，见 `CHANGELOG.md`。以下为本轮发现的其他路径。

### A17（P2）：功能结果视图增长未计入缓存字节预算

- **定位**：`lib/feature-result-session-cache.js` 的 `getOrCreate()`／`set()`（约 67、94 行），`lib/analysis-feature-service.js` 的 `orderedViewIds()`（约 349 行），`lib/quality-result-service.js` 的 `orderedView()`（约 189 行）。
- **现状**：会话在 `viewCache` 为空时只估算一次 `estimatedBytes`，加入缓存后，两个服务继续原地添加最多 12 个完整有序 ID／issue 索引数组，却不更新会话或全局 `totalBytes`。缓存访问只检查 TTL，不重新估算这些新增数据。
- **影响**：实际按同一估算器计量的缓存内容能超过默认 32 MiB 上限而不触发驱逐，统计值也持续偏小。12 个视图限制仍有效，因此不能据此称为无限内存泄漏。
- **证据**：真实 `QualityResultService`＋默认缓存，内存 repository 提供 40000 个各缺 IPA 的词条；构建后记账 16037990 字节，再用 all／low severity／ipa module 与四种合法排序构造 12 个词条视图。记账仍是 16037990 字节，但 `estimateValueBytes(session)` 已为 35938958 字节，超过 33554432 字节上限，会话仍被保留。此测试隔离了 repository，不代表数据库查询耗时或进程真实内存。
- **处理方向**：视图增删应同步计入所属缓存的预算，并按更新后的总量驱逐；或给视图单独建立有字节预算的缓存。避免每次热命中都重新遍历整个会话。验收同时覆盖视图增加、替换、驱逐后的计数和两个服务的调用路径。

### A19（P2）：词条关系读取逐个重建完整衍生词，随后仅返回摘要

- 相关代码在 `lib/sqlite-dictionary-repository.js` 的 `directDerivedEntries()`、`entryFromRow()` 和 `getEntryRelations()`。响应由 `lib/entry-details.mts` 组装。
- 每个直接衍生词都通过 `entryFromRow()` 读取一次完整详情，分别查询释义、释义标签、例句、词条标签、来源、形态表和覆写。`entryRelations()` 只保留摘要。已绑定来源也逐个读取详情再由 `entryRelationSource()` 取摘要。列表的 `entrySummariesFromRows()` 已能批量读取摘要所需的字段。
- 在临时 SQLite 词典中，100 和 1,000 个直接衍生词分别使 `directDerivedEntries()` 调用 701 和 7,001 次 `prepare()`，包括一次列表查询和每个词条的七次子查询。两组关系接口返回的衍生词摘要和顺序均与按同序 ID 批量读取的结果一致。
- 建议复用列表的批量摘要读取路径，保持衍生词排序、来源顺序与消歧字段。R03 另行处理极大家族的响应体积。验收时对照摘要和顺序，统计批量查询次数。

### A20（P2）：词条局部提交仍整条重建子记录与搜索投影

- **定位**：`lib/sqlite-dictionary-repository.js` 的 `patchEntries()`、`batchUpdateEntries()`、`writeEntryProjection()`、`writeEntrySearchProjection()` 与 `writeEntryMorphologySearchProjection()`。
- **现状**：保存已收窄到词条／模块级，但词条内部还没有按修改范围写入。`patchEntries()` 即使只接收 `pronunciation` 或 `tags`，仍先读取完整词条并合并，再调用通用 `writeEntryProjection()`。后者无条件删除并重插当前词条的 definitions、tags、sources、形态表和覆写，重写全部核心字段，并重建该词条的静态搜索投影及形态搜索投影。普通完整 PUT 也走同一路径；批量生成 IPA／整理标签对每个目标词条重复这套流程。
- **影响与边界**：单字段修改的工作量受该词条全部子记录和生成词形数量影响，产生无关写入与形态计算。范围是当前词条，不是每次重建整本词典；词形改名时更新引用方显示文本及其搜索投影属于必要的关联更新，不能一并取消。当前没有确认本项导致数据丢失；例句连接对释义是级联外键，现随词条保存整体写回，改成局部写入时不能丢失。
- **证据级别**：上述调用和无条件 DELETE／INSERT 已由代码确认，未做 SQL 计数、计时或端到端压测，不把额外工作直接表述为已复现的交互卡顿。
- **处理方向与验收**：先按字段依赖明确主表、子表和两类搜索投影的更新范围；局部 patch 只写受影响部分，完整 PUT 可按旧新值比较，保留未变子记录并按稳定身份增删改。无需先增加子对象 HTTP 端点或改变 schema。验收应同时检查保存后的 DTO／搜索结果，以及无关子表不执行写入、无依赖变化时不重新生成形态；覆盖单字段修改、释义排序与删除、词形改名的引用同步、批处理和事务失败回滚。与例句连接的级联外键协调。
- **计划**：与 A05 合并设计，见 [Entry Incremental Save Plan](ENTRY_INCREMENTAL_SAVE_PLAN.md)（草案，未实施）。

### A21（P2）：批量 IPA 试运行只返回目标数量，却提前生成全部结果

- **定位**　`lib/sqlite-dictionary-repository.js` 的 `batchUpdateEntries()` 以及 `app/pages/ipa-page.ts` 的批量 IPA 确认流程。
- **现状**：`generateIpa` 分支先读取并筛选全部词条，再逐条调用 `generateIpaFromLemma()`、为结果创建 apply 闭包，直到分支末尾才判断 `dryRun`。试运行响应只返回 `operation/targetCount/dryRun`，计算出的发音全部丢弃。界面确认前先试运行，确认后执行时又生成一遍；用户取消也已经付出了首次生成成本。
- **证据**：临时 SQLite 中建立 20 个目标词条，包装实际 IPA 生成函数计数；`dryRun: true` 返回 targetCount=20，同时生成函数调用 20 次，导出前后快照相同。未测大词典延迟。
- **处理方向与验收**：试运行按当前相同筛选条件统计目标数量，不生成发音或创建 apply 闭包；实际执行才生成。验收保持 missing／all 对空词形、已有 IPA 的目标数量语义，试运行不写入且不调用生成器；不把目标数量改成“生成结果不同的数量”。

### A22（P2）：普通设置保存无条件读取整套形态模板，通常随后丢弃

- **定位**：`lib/sqlite-dictionary-repository.js` 的 `updateSettings()`（约 1040–1060 行）、`baseDictionarySnapshot()` 和 `normalizeDictionaryForRuntimeSave()`。
- **现状**：保存其他设置总以 `["morphology"]` 读取基础快照，查询全部模板组、表和单元格并组装对象；默认运行期规范化随即把 morphology 替换为空对象。只有搜索规范化配置变化、需要重建形态搜索投影时，后续分支才实际使用原快照的完整形态。普通显示／自动保存设置变化没有这个依赖。
- **证据**：临时 SQLite 中建一张 20×20 的形态表，仅把 `docsAutoSave` 改为 false；实际调用 `morphologyFromDatabase()` 1 次、返回 400 个单元格，静态与形态搜索投影的重建次数均为 0。此读取规模随整套模板的单元格数增长，尚未测量保存延迟。
- **处理方向与验收**：先读取设置并判断投影依赖，只有需要重建形态投影时再读取模板；不移除搜索规范化变化后的必要重建。验收普通开关保存不读取形态表，搜索配置变化仍正确重建两类投影，保存响应保持现行契约。

### A23（P2）：IPA 分词为了取一个字符，反复转换整个剩余字符串

- **定位**：`lib/ipa-model.mts` 的 `tokenizePhonemeUnits()`，约 231 行 `Array.from(text.slice(index))[0]`。
- **现状与影响**：未匹配复合音素时，为取得当前位置的一个 Unicode 字符，先把完整后缀转成数组再取首项。无复合音素的长度 n 字符串会重复转换 n+(n−1)+…+1 个字符，产生 O(n²) 的遍历和临时数组元素；该函数被 IPA 生成／预览、音节分割和 IPA 分布分析使用。普通短词的实际影响尚未测量，不据此声称普遍卡顿。
- **证据**：对原模型仅在 VM 中计数 `Array.from()` 的字符串输入长度；1000／2000／4000 个 ASCII 字符分别输出相同数量的 token，却累计转换 500500／2001000／8002000 个字符。没有写入源码。
- **处理方向与验收**：按当前位置读取一个 code point 并按其 UTF-16 长度前进，保留复合音素的优先匹配及 token 的 start/end 语义。验收普通字符、补充平面字符、复合音素及原 IPA 结果，长输入的单字符读取工作量应线性增长；无需借此重写规则引擎或改变 A10 的语义。

## 4. 代码质量与清理

### C09：剩余未逐个检查的读取兜底

随相关改动检查 `workbench.ts`、`ui/` 和 `app/` 对表单值、筛选条件、统计数字的兜底。已由内部模型保证的值直接读取。HTTP、导入与用户输入仍需边界校验，契约可选字段和液态玻璃的能力检测保留。

### C13（P3）：SQLite 中只写不读或无消费者的列

- **定位**　`lib/sqlite-dictionary-repository.js` 的 `SQLITE_SCHEMA`、`writeEntryProjection()`、`writeDictionaryToDatabase()`、`entriesFromRows()` 与 `ui/list-rows.ts` 的 `snippets()`。
- **只写不读，可直接删除**：
  - `definitions.updated_at`：写入值恒为所属词条的 `updatedAt`，没有任何查询读取，也不进入 DTO。
  - `module_blobs.updated_at`：读取只选 `module, value_json`；词典级时间已由 `dictionary_meta.updated_at` 表达。
- **只是数据往返，没有实际意义**：
  - `entry_morphology_tables.created_at / updated_at` 随词条 DTO 往返，用词条时间补空，目前没有显示和排序用途。
- **有契约、暂无消费者**：
  - `entry_search_values.source_id`：作为 `searchHits[].sourceId` 返回，契约写明用于定位原始对象，但 `ui/list-rows.ts` 只用 `sourceType` 和 `sourcePosition`。保留与否取决于是否打算用它定位，先不删。
  - `morphology_slots` 和 `morphology_template_tables` 的时间戳随模板行写入，单独修改格或行列时保留上次模板行的时间。若有对象级历史需求，需要先规定哪些子对象变化更新时间。
- **处理方向**：前两项直接删除。由于 `CREATE TABLE IF NOT EXISTS` 不会改动旧库，旧数据库仍保留这些列，但按列名插入不受影响，不需要重建表。第三项连同 DTO 和契约一起删除。`source_id` 等定位需求明确后再定；模板时间戳需先决定是否承诺对象级历史语义：没有需求则连同 DTO／dataset 清理，有需求则明确槽位、表、轴和格的变化如何更新时间并增加对应契约测试，不把原样往返视为已实现时间追踪。

### C14（P3）：没有查询使用的词形索引

- **定位**：`SQLITE_SCHEMA` 末尾的 `CREATE INDEX` 列表。
- **没有查询使用**：`idx_entries_lemma`。代码中没有 `lemma = ?` 一类的条件，所有排序都以 `sort_key` 或时间列开头。
- **影响**：只增加写入和空间成本，不带来查询收益。
- **处理方向**：从 schema 中移除，并在打开数据库时用 `DROP INDEX IF EXISTS` 清理旧库。这是无损操作，不需要迁移链。可以与 R09 的新索引一起做；先用 `EXPLAIN QUERY PLAN` 确认没有查询依赖它们。

### C15（P2）：模糊搜索分页检查按被测结果决定是否验收下一页

- **定位**：`scripts/check-entry-search-consistency.js` 的 `fuzzyPageQuery` 与 `if (fuzzyFirstPage.pageInfo.hasMore)`（约 423–436 行）。
- **现状与影响**：固定夹具中该查询匹配 3 个词条、每页 2 个；测试却先相信被测响应的 `hasMore`，仅在它为 true 时读取第二页。分页标志错误会让本应失败的用例跳过验收。
- **证据**：在内存中包装 `SqliteDictionaryRepository.prototype.queryEntries()`，只对该查询的第一页将 `hasMore` 从 true 改为 false、`nextCursor` 改为空串，保留原本的 2 条结果和 total=3；整个 `check-entry-search-consistency.js` 仍以成功状态退出。没有改写文件或真实数据。
- **处理方向与验收**：从固定夹具的预期命中数断言第一页仍有下一页及非空游标，无条件读取第二页，并比较两页拼接结果与完整预期 ID 列表。保留这项内存故障作为验收方式：修复后相同故障应使检查失败。严格搜索的对应检查已经显式断言 `hasMore`，不需要为此重写整套分页测试。

### C16（P3）：测试内部保留没有当前调用需求的兼容与静默兜底

- **定位**：`scripts/repository-contract.js` 的 `runRepositoryContractTests()`（约 2214–2217 行）；`scripts/check-json-directory-conversion.js` 的 `targetRepository.close?.()`（约 121 行）；`scripts/check-entry-search-consistency.js` 的 `queryOffset()`（约 23–32 行）。
- **已确认事实**：仓库内 `runRepositoryContractTests()` 只有 `check-sqlite-contract.js` 一个调用方，factory 固定返回 `{ repository, cleanup }`，其中 repository 固定为 `SqliteDictionaryRepository`，具备 `ensureDataStore()`。当前 helper 仍支持 `context.repository || context`，把缺失 cleanup 替换为空函数，并可选调用初始化。目录转换测试的 repository 在进入 try 前已直接构造，`close()` 也不是可选方法。搜索测试的游标来自被测 repository，解析失败或 offset 缺失却静默返回 0。
- **影响与证据边界**：这些兜底不保护外部输入；夹具契约出错时可能跳过资源清理／初始化，或让参考逻辑退化为第一页。尚未复现当前 factory 遗漏清理；生产端会先校验游标，因此不能把 `queryOffset()` 的 catch 直接说成当前已复现的非法游标漏报。C15 的分页漏报已单独复现。
- **处理方向**：按当前 factory 形状直接解构并调用必需方法；目录转换测试直接调用 `close()`。分页预期切片由测试明确给定页偏移，不依赖服务端游标内的 offset；若保留解析辅助，解析失败应直接失败。不要机械删除 `repository?.close()`：形态验收与生成词典测试在 try 内才初始化 repository，初始化前异常时的清理保护有实际用途。

### C17（P3）：部分样式检查验证测试自身或锁死等价源码写法

- **定位**：`scripts/check-style-contract.js` 的 `controlRecipes`／`supportsControlRecipe()`、约 310–314 行，以及主题开关约 1252–1273 行。
- **已确认事实**：310–314 行只用同文件声明的配方表和本地 helper 检查硬编码非法组合，不读取应用或样式实现；真正针对产品声明的配方检查在它们前后，应该保留。主题开关检查则要求 class 的完整顺序，并逐条匹配赋值语句的字面形式。
- **证据**：仅在内存读取 `index.html` 时，将 `class="secondary-button utility-button theme-toggle-button"` 改成相同三个 class 的另一排列，其余字节不变；`check-style-contract.js` 立即以 “Theme toggle must provide both current-state glyphs and an accessible light-theme default” 失败。HTML class 集合未变，但测试把顺序当成了行为要求。
- **处理方向与验收**：移除仅自检配方表的否定断言，保留实际产品声明的配方校验；HTML 按属性及 class 集合检查，交互状态用现有 VM 方式执行相关函数并检查标签、dataset 与 ARIA。只改 class 顺序的等价输入应通过，缺失必要 class／ARIA 或错误状态更新应失败。不要因此删除材质归属、token 边界、无障碍与性能架构的有效契约断言。

### C19（P3）：repository 对必需模型依赖提供 identity／空校验兜底

- **定位**：`lib/sqlite-dictionary-repository.js` 构造器约 508–512 行。
- **已确认事实**：`normalizeDictionary` 缺失时退回原样返回，`validateDictionary` 缺失时退回空函数，三个 UI 规范化依赖也有各自的简化实现。当前服务入口、目录转换、压力数据生成及测试的所有仓库内构造路径均传入共享模型函数，没有找到这些降级实现的现行消费者。
- **影响与边界**：漏接必需依赖时会静默取消规范化／全量导入唯一性校验，或使用与共享模型不同的 UI 默认规则，而不是暴露接线错误。当前正常服务入口已提供全部依赖，未复现 HTTP 路径绕过校验；不将本项表述为当前数据损坏或安全漏洞。
- **处理方向**：必需依赖直接按当前契约使用，或集中引用唯一共享模型，不保留 identity／空校验替身；无需为内部依赖再增加一套逐次输入校验。可选的缓存实例／缓存配置确有默认构造用途，不在此清理范围。验收正常启动、导入重复 ID 拒绝、偏好规范化及完整测试。

## 5. 待测量或待决定的风险

以下保留为后续评估，不标成已复现的数据丢失，也不作为必须立即重写的架构缺陷。

| 编号 | 当前依据 | 未确认部分与下一步 |
| --- | --- | --- |
| R01：同步重型任务阻塞 HTTP 服务 | 使用 `DatabaseSync`；fuzzy UDF 同步回调 JS，导入、projection 重建、拓扑和完整分析也同步执行。 | 需重新测量各冷路径耗时与 event-loop delay；旧的 3–6 秒词根基准不能代表修复后的拓扑（30k 压测词典当前约 108ms）。按实测决定隔离哪些任务，不整体替换存储层。 |
| R02：大 JSON 导入的内存峰值与重叠导入 | 请求体最高 64 MiB；过程中同时存在字节块、拼接 buffer、字符串、解析／转换／规范化对象和 projection 工作。 | 峰值 RSS、前端内存和并发导入的影响未测。先用临时大数据测量，再决定互斥或流式边界；请求体字节限制不等于内存峰值限制。 |
| R03：极大的单个词根家族响应 | `serializeRootGroupEntries()` 一次返回全部衍生词摘要，组内没有分页。 | 极端家族的响应体积、延迟和内存未压测。组内返回全部是当前产品语义，不默认判为缺陷，也不擅自截断改变结果。 |
| R04：长期保存的数据库兼容与升级 | 初始化使用当前 schema，项目明确不设计运行期迁移链。 | 正式发布前需决定不兼容数据库的识别、备份、显式转换及失败恢复；`schema_migrations` 不是必选方案，不因本清单引入自动升级。 |
| R05：缓存 `index.json` | `requireDictionary()`（24 处调用）每个请求都读取并解析 `data/index.json`，并检查数据库文件是否存在。 | 本地开销小。索引一致性修复保留逐次读取，不加缓存；后续如需缓存，先测量收益并设计写入失败、增删词典和外部修改后的刷新语义。 |
| R08：同一数据目录的多个服务进程 | 索引修改只在单进程内串行，见 [索引写入与失败恢复](SQLITE_BACKEND_SPEC.md#索引写入与失败恢复)。Electron 外壳没有单实例锁，连开两次即有两个写者；外壳目前不维护。 | 记为运行约束：一个数据目录同一时间只允许一个服务进程写入。外壳恢复维护时评估单实例锁；不在服务端加跨进程锁文件。 |
| R09：默认排序缺少复合索引 | 默认排序为 `sort_key, lemma, position, id`（`sqlOrderClause()`），但 `sort_key` 没有索引，不带筛选的词条列表每翻一页都要全表排序后再 `LIMIT/OFFSET`。按时间排序为 `created_at／updated_at, sort_key, lemma, position, id`，现有单列时间索引只覆盖首列。2026-11-09 用 `generate-stress-dictionary.js` 生成的临时词典在仓库层实测（不含 HTTP）：1 万条时任意位置的 200 条窗口约 15ms；10 万条时第一个窗口约 40ms，随偏移量增长，偏移 1 万约 70ms、5 万约 740ms、末尾约 980ms。带搜索的查询走会话缓存的有序 ID，同规模下任意位置约 11–30ms。 | 低优先级（2026-11-09 开发者判断）：现实中的造语词典到不了 10 万条，1 万条以内耗时可以接受；真出现这种规模时再补索引修复。届时先测 `EXPLAIN QUERY PLAN`，再决定是否新增 `entries(sort_key, lemma, position, id)`，并把时间单列索引换成同序复合索引（活动日区间筛选仍可使用）。索引可以在打开数据库时用 `CREATE INDEX IF NOT EXISTS` 无损补建。深分页的 OFFSET 线性成本需改 keyset 游标才能消除，属于 API 改动，另行评估。 |
| R10：约束与空值约定收紧 | ① `entry_tags` 主键为 `(entry_id, position)`，但 `normalizeTagList()` 已保证同一词条内标签不重复，数据库层没有对应的 `UNIQUE(entry_id, tag)`。② `pronunciation`、`notes`、`created_at` 等列允许 NULL，但写入一律写空串，读取又到处 `COALESCE(x, '')`。③ 以复合主键为身份的子表（`entry_tags`、`entry_sources`、两张搜索投影、`entry_morphology_cell_overrides`、`morphology_template_cells`）可用 `WITHOUT ROWID`；运行时 SQLite 3.53.1 也支持 `STRICT`。④ 连接只设置 `foreign_keys = ON`，默认 rollback journal。 | ①–③ 都会改变表定义，旧库需显式重建表，按 AGENTS.md 须先取得开发者确认，并与 R04 的数据库兼容方案一起决定。④ 单进程同步访问用不上 WAL 的并发优势，可能的收益只在自动保存这类高频小事务的 fsync 次数，实测后再定。 |

## 6. 已评估、不处理

- 列表概览的时间分段按 15 分钟 UTC 时段缓存当地日期（`lib/entry-overview-model.js` 的 `timeKeyFormatter()`），假设当地午夜总落在时段边界上。1972 年以后所有时区偏移都是整刻钟，成立；更早的时间戳在当时偏移不是整刻钟的时区（如利比里亚 UTC−0:44:30），跨当地午夜的两条记录可能被归入同一天。逐条换算或检查对齐会让所有时间排序的概览慢约 60%，2026-11-10 开发者决定不为此兜底。
- `RootTopologyCache` 的类型与参数检查：成本很低，且能明确报告调用错误。
- `entries.position`：只记录导入／创建顺序，不进入 DTO，但用作所有排序的平局键、完整导出顺序，以及分析和质量 issue 的稳定顺序。旧 JSON 导入的 `createdAt` 可能为空或重复，不能替代它。隐式 rowid 目前与它几乎等价：新建取 max+1，导入按插入顺序分配，upsert 保存不改 rowid。但 SQLite 对没有 `INTEGER PRIMARY KEY` 的表不保证 VACUUM 后 rowid 不变。代码目前不执行 VACUUM，风险来自两处：外部工具对词典文件执行压缩，以及将来重建表（如 R10）时没有按 `position` 保序复制。改用 rowid 会让导出和质量 issue 顺序隐式依赖一个 SQLite 不承诺的值。保留。
- `morphology_template_tables.row_count / column_count`：可以由 labels 数组长度推出，但写入时已保证一致，删除收益很小。保留。
- 普通词条与词根组的分窗加载分别由 `app/workspace/entry-query.ts` 和 `app/workspace/root-group-query.ts` 管理。共享窗口操作，保留各自的定位与展开逻辑。

## 7. 建议处理顺序

- **保存与数据一致性**　单独处理 A45 的释义与形态一致性，核对 A70 中交错写入后的标签登记表。
- **界面与查询**　A46–A48 核对分析数字和筛选结果，A49 随查询会话检查处理。
- **安全优先补项（2026-10-25）**：A25 为旧格式转换设定轴长度预算。A10 的可终止规则执行边界仍待决定，不能以既有 HTTP 修复已完成为由视为解决；未维护 Electron 壳的安全限制继续按交接入口处理。

1. **A17、A19**：修正视图缓存预算和关系读取的重复详情查询。
   **A20** 单独处理词条内部的增量持久化；例句连接随词条保存整体重写，按 ID 比较释义时要同样保留连接；先测量代表性单字段保存与批处理，再决定实施顺序。
   **A21、A22、A23** 可分别处理试运行多余生成、设置保存无关读取和 IPA 分词平方级遍历；边界独立，不捆绑规则引擎重写。**C19** 随 repository 依赖整理。
2. **C09** 剩余部分随相关工作清理。**C13、C14** 删除冗余列和索引，可与 R09 的排序索引测量一起做。
   **C15** 优先补足分页漏报；**C16、C17** 可在同一轮测试精简中处理，保留现行行为和架构契约。
3. 窄屏操作可达性、标签控件和请求体校验可按各自的复现场景单独处理。
4. **A10** 仍由第 3 阶段规则引擎处理。**A04** 先明确联合保存契约。**A05** 按已定的冲突处理和版本条件另行安排。R 类按测量结果或发布目标决定。

## 8. 维护规则

- 新的审计、复查或技术债发现写入本文，交接文档只保留入口。
- 条目解决后，依据代码和相称验证删除；只完成了计划、规则或文档更新时，条目保留，并注明对应计划。
- 具体修复记录写 CHANGELOG。
- 本文是待处理问题清单，不是实装授权，也不是新增的强制规范。
