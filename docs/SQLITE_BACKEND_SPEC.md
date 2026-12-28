# SQLite 后端规范

本文是 Conlexicon 当前 SQLite 数据层的规范：存储形态、repository 分层、schema、搜索 projection、查询会话与结果缓存，以及在基准证明前暂缓的优化。HTTP 请求、响应和错误码见 [API Contract](API_CONTRACT.md)；尚未实装的接口与分层设想见 [API Drafts](API_DRAFTS.md)；旧 JSON 导入、导出 profile 和目录迁移见 [导入导出规范](IMPORT_EXPORT_SPEC.md)。

## 1. 原则

- SQLite 是唯一的正式运行期主存储，不是 JSON 文件的旁路缓存。
- 前端只依赖 HTTP API 和结构化响应，不感知底层存储实现。
- 完整 JSON 导入/导出保留为交换、备份和迁移入口；普通运行期保存、查询、分析和质量检查不读取或导出完整词典快照。
- 词根模式、词汇网络、数据分析和质量检查共享同一套查询语义和稳定词根拓扑。
- 任何对象 SQL 化前先判断必要性：结构性主数据可以 SQL 化；语言源码优先文本化；低频复杂配置可 blob 化；派生结果只作索引或缓存。没有明确的查询、局部保存、一致性或性能收益就不拆表。

## 2. 非目标

- 不长期双写 JSON 与 SQLite。双写会制造两个真相来源，失败恢复也复杂。
- 不保留第二套 JSON runtime repository。旧 JSON 只通过 conversion service、legacy migration 和显式目录迁移脚本进入 SQLite。
- 不预建最终索引、FTS 或派生缓存；按真实查询需求和基准增量加入。

## 3. 存储形态

当前采用“每个词典独立文件”：

```text
data/index.json
data/dictionaries/<dictionary-id>.sqlite
```

`index.json` 当前只保存：

- 当前词典 ID。
- 全局界面偏好，例如语言和主题。
- 词典 ID 列表。

词典名称、语言、描述及 summary 由各 `.sqlite` 文件查询；每本词典的 `entryCount` 和严格 `rootCount` 都使用轻量 SQL，其中 `rootCount` 是没有任何 `entry_sources` 行的词条数。它们不写入 `index.json` 或 metadata，也不因启动或打开词典管理页建立拓扑。每个 `.sqlite` 文件保存一个词典的内容、配置、文档、语料和派生索引。

### 索引写入与失败恢复

- `lib/dictionary-files.mts` 集中管理数据目录、索引队列和按词典 ID 复用的连接。运行环境检查和首次打开共用 `process.getBuiltinModule("node:sqlite")` 的加载结果，内置模块缺失或被禁用时报告 SQLite 不可用。连接打开时注册搜索函数、启用外键并设置内存映射。先检查旧形态表的结构，再执行 `lib/sqlite-schema.mts` 中的建表语句。
- 同一服务进程的 repository 实例用一条 Promise 队列串行执行索引的全部读取与“读 → 判断 → 修改 → 写入”，覆盖默认索引创建、新建、导入、删除、激活、偏好更新与缺失词典剪除。某项操作失败仍向调用方抛出，后续排队任务继续执行。读取也排队，防止 Windows 上本进程的读取句柄阻止原子替换。
- 公开读取通过 `readIndex()` 获取锁；`requireDictionary()`、`hasDictionary()` 与 `exportDictionary()` 通过它读索引。普通更新通过 `updateIndex(mutator)`，mutator 只做纯计算并返回完整索引。锁内只用 `readIndexFile()`、`writeIndexFile()` 和接收给定索引的 `requireDictionaryInIndex()`；不得调用 `readIndex()`、`requireDictionary()`、`updateIndex()` 等再次取锁的方法，以免自己等待自己。写入时不再回读旧文件补全字段，不添加重入检测或超时。
- `writeIndexFile()` 先写同目录固定文件 `index.json.tmp`，对文件句柄 `sync()` 并关闭，再 `rename` 替换 `index.json`。发布前失败时旧索引保持完整，临时文件留待下次覆盖；不加重试，Windows 不做目录 fsync。其他进程占用导致的替换失败继续向调用方报错。
- 索引仍逐次读文件、不缓存。`readState()` 整体在一次锁内完成读取、文件检查、元数据加载，以及需要时的剪除与当前词典改选；不在锁外预读再回写旧快照。
- 默认索引只用于文件缺失。已有索引必须是对象，含合法词典 ID 数组 `dictionaryIds`。`activeDictionaryId` 可省略、为 `null` 或字符串，找不到相应词典时仍选第一本。结构错误返回 `system_json_parse`，不发布替代索引。只有检查对应数据库文件时收到 `ENOENT` 才判定文件缺失。权限或元数据读取失败中断列表读取，原索引保留。
- 新建与导入在锁内判断已登记 ID 和已有库文件。目标文件已存在时先用独立只读连接查询 `dictionary_meta`，不建表、不缓存此连接。表中须恰有一行，且 ID 与目标完全相同。文件缺少归属、归属不唯一或 ID 不匹配时返回 `dictionary_file_conflict`。覆盖确认只适用于同一 ID。
- 通过检查后先登记并设为当前词典，再打开写连接并执行 SQLite 写入事务。登记失败不创建或修改库。写库失败时恢复之前的完整索引，仅对本次新建的库关闭连接并删除文件。覆盖导入的旧数据由 SQLite 事务回滚保留。
- 上述补偿各自尝试执行；任何补偿失败都用 `AggregateError` 同时保留原始错误和补偿错误，不报告成功。数据库初始化失败时关闭尚未缓存的连接，以便新库清理；关闭也失败时同样保留两项错误。
- 删除保持“关闭连接 → 删除文件 → 失效缓存 → 更新索引”的顺序；最后一步失败会报错，遗留登记由下次 `readState()` 剪除，不另做删除补偿。
- 索引写入等未分类失败按[接口契约](API_CONTRACT.md)返回 500。离线 JSON 目录迁移脚本先用共享模型规范化语言、主题、皮肤和界面密度，再通过 `updateIndex()` 写入完整索引。
- **运行约束：一个数据目录同一时间只允许一个服务进程写入。** 进程内队列不解决多个进程的丢更新；不引入跨进程锁或索引缓存。新建与导入的补偿针对可捕获的操作失败，不提供掉电或强制终止后的跨文件事务恢复。

导入/导出使用完整 JSON，属于交换路径，不被普通编辑保存复用。启动状态与词典列表只返回轻量 metadata 和 summary（见 [API Contract](API_CONTRACT.md#启动与词典索引)）。

## 4. Repository 分层

当前分层：

```text
HTTP 路由（lib/http-router.mts、lib/api-routes.mts）
  ↓
功能服务
  AnalysisFeatureService（feature result）、QualityResultService（质量结果）
  ↓
SqliteDictionaryRepository
  SQL 读写与事务、搜索 projection、轻量分析 planner（/analysis/query）、
  QuerySessionCache、RootTopologyCache
  ↓
data/dictionaries/<dictionary-id>.sqlite

离线：dictionary-conversion-service、legacy-dictionary-migration、目录迁移脚本
```

- repository 只提供最小事实读取、候选窗口和 DTO 组装，不导入或调用 feature/quality 服务，也不理解 IPA、形态或质量类型；不接受 `{ type: "quality" }` 之类的条件自行扫描词典。
- 功能服务可以消费 repository 查询和稳定词根拓扑；轻量分析 planner 只合并确定性聚合与拓扑任务，不反向调用重型 feature service。
- API 返回结构表达功能语义，不泄露存储形状；保存端点不返回完整词典，前端也不依赖“保存后返回完整词典”刷新状态。
- SQLite repository 跑完整当前主契约；旧 JSON 转换和目录迁移使用独立定向检查，不存在第二套运行期 repository 契约。
- 跨功能共享的查询上下文与更细的服务拆分是未实装设想，见 [API Drafts](API_DRAFTS.md)。

### 模块格式与接口类型

- Vite 把 `lib/server.mts` 和共享模型编译为 `dist/server/` 下的 ESM，保留 Node 内置模块。根目录的 CommonJS 入口 `server.js` 先调用 `module.enableCompileCache()`，再用 `require("./dist/server/server.mjs")` 加载启动代码。整条依赖链不使用顶层 `await`。入口传入自身目录和环境变量，服务检查内置 SQLite、构建清单与 Node 文件摘要后才初始化数据目录，启动 `lib/http-server.mts` 提供的本地 HTTP 服务。
- 默认数据目录是根入口同级的 `data/`。显式设置 `CONLEXICON_DATA_DIR` 时，相对路径按进程工作目录解析。构建前按路径及其实际指向核对默认和指定数据目录，禁止它们和任一产品输出目录相同或相互包含。
- Node 的编译缓存默认位于系统临时目录的 `node-compile-cache` 下，按文件内容和 Node 版本区分。缓存命中后可复用已编译的 JavaScript。服务开始监听后调用 `flushCompileCache()`，避免 Ctrl+C 退出时错过缓存写入。缓存不可用时打印一行警告并照常启动，`NODE_DISABLE_COMPILE_CACHE=1` 可以关闭它。
- `lib/api-contract.mts` 中的 `ApiEndpoints` 按方法和路径描述客户端调用与服务端成功响应。`lib/analysis-contract.mts` 按组件类型描述统计结果。两者只导出类型，服务端和浏览器都用 `import type` 引用。HTTP 字段、领域对象和 SQLite 查询行分别建模。
- `lib/http-access.mts` 检查请求来源及媒体类型，`lib/http-utils.mts` 按字节数读取请求，解析结果保留为 `unknown`。`lib/api-error.mts` 负责错误码和响应结构。`lib/http-router.mts` 按方法和路径段匹配，单独解码每个参数，按端点的上限读取请求体。`lib/api-routes.mts` 为每个共享端点定义处理函数。词条处理函数在 `lib/entry-http.mts`，由 `lib/dictionary-write-input.mts` 的 `parseEntryWrite()` 区分新建、更新和创建来源，校验包装、文本、标签、释义和例句。形态及来源引用仍由领域校验收窄。来源绑定先检查外层对象，在保存事务里写入新词条后再通过 `parseSourceBinding()` 检查字段，随后核对原词条版本和有序来源。任一步失败都回滚。
- `lib/sqlite-dictionary-repository.mts` 负责协调读写、事务、缓存和响应组装。导入规范化后的 `DictionarySnapshot` 在 `lib/dictionary-model.mts` 定义，导出的 `DictionaryExport` 在 `lib/api-contract.mts` 定义。前者含完整模块，后者保留存储中的设置、文档和可空的语料时间戳，释义例句只存 `itemId`，原文在语料中。工作区读取也允许旧设置和文档缺字段，由前端接收时规范化。
- `lib/sqlite-select.mts` 给每条读取语句标明列名、SQLite 标量和可空值，单行读取允许没有结果。列名与 SQL 是否匹配依靠真实数据库检查。元数据查询在这里共用，应用状态另外附加计数。`lib/sqlite-analysis-input.mts` 为发音、形态、词条质量和语料质量查询组装所需字段，按数据库顺序读取。
- `lib/sqlite-transaction.mts` 的 `writeTransaction()` 用 `BEGIN IMMEDIATE` 包裹同步写入和提交。语句失败或提交时延迟外键检查失败，只在事务仍打开时回滚。SQLite 已自行回滚时直接上报原始异常，回滚本身也失败时保留两个异常。缓存失效和词根记录刷新在提交成功后执行。
- `lib/sqlite-entry-reader.mts` 按 ID 分批读取摘要和详情。摘要或搜索命中请求中同一 ID 多次出现时，先按 ID 去重读取关联行，再按请求顺序组装所有出现位置。`lib/entry-details.mts` 的 `collectEntryDetails()` 将查询行组装成完整词条，释义和形态表先于各自的子项加入。单条读取、写入回读、导出和形态搜索索引共用此路径。列表、词根、分析和关系读取共用 `entrySummary()`，按批读取释义、释义标签与词条标签，从保存的位置生成释义预览。`entryRelations()` 按目标 ID 关联已绑定来源，保留来源顺序和未绑定文本，另附按词形排序的直接衍生词摘要。写入回执从仓储的实际返回类型取词条、计数和可选的标签登记表，仅创建来源时附带原词条。
- 文档和语料的写入响应在 `lib/autosave-http.mts` 按共享接口类型检查。普通保存和 `/autosave` 共用文档正文及语料文本字段校验。联合请求先保存文档，再校验和保存语料，两次提交保持独立。语料失败时文档可能已经写入。
- 标签修改由 `lib/tag-registry-change.mts` 的 `parseTagRegistryChange()` 检查形状，`applyTagRegistryChange()` 按类型做业务判断。
- 标签修改的调用链：路由把请求体交给 repository 的 `changeTagRegistry()`，它在写事务外调用 `lib/tag-registry-update.mts` 的 `planTagRegistryWrite()` 得到新登记表、要改写搜索记录的显示名和是否使查询会话失效，写库后用 `tagRegistryChangeResponse()` 按接口类型构造响应。`lib/sqlite-tags.mts` 负责登记表、用量和标签显示名的搜索记录。仓储控制写事务和查询缓存失效。

### 模块读取与 JSON 错误

- SQLite 中已存在的模块 blob 和形态模板标签列直接用 `JSON.parse` 读取；无效 JSON（包括空字符串）向调用方抛错，HTTP 层沿用 `system_json_parse`，不以默认值掩盖损坏。依赖该数据的保存会在写入前失败，保留原值。
- 模块记录缺失时保留当前默认值；合法的 `{}` 仍可读取与保存。不对合法 JSON 新增顶层类型校验，也不缓存模块解析结果。
- 词条关系、标签登记表读取，以及轻量分析的 `partStats`、`partSetStats`、`tagStats` 和 `tagSetStats` 通过 `dictionaryQueryContext()` 获取词典元数据、设置和登记表。docs 或形态模块损坏不影响这些只读结果。完整快照与导出读取全部模块，损坏时显式失败。
- 普通保存只读取 settings 与实际用到的模块。词条保存、批量 patch 和形态保存需要形态配置。其他设置只在搜索规范化规则改变时读取形态配置，在同一事务内重建词条静态搜索、形态搜索和语料搜索投影。保存普通开关或界面选项不读取模板。metadata、IPA、docs、语料文本保存和删除词条只读 settings。解除例句连接时，只有自动分配的词条存在完全空白的释义，才读取模板并更新词形投影。docs 损坏不影响词条保存。
- 普通保存不扫描无关实体类型，只在数据库无法拒绝的提交范围内检查重复：词条保存不做 ID 检查，释义 ID 重复由主键约束失败并整体回滚；形态保存在生成写入计划之前拒绝提交内重复的组／表 ID（写入计划按 ID 建索引，重复会被静默合并）；语料逐条保存，没有提交内重复。重复返回 `duplicate_entity_ids_scoped`。全局唯一由服务端生成 ID（新建词条只走 `POST`，`PUT` 只更新已有词条）、导入边界的完整检查和数据库主键共同保证。
- `NOT NULL` 列、主键和 `COUNT` 结果按写入值直接读取，不在读取处补默认值；可空列（如 `pronunciation`、`notes`、释义字段、`target_entry_id`、时间戳）保留 `NULL` → `""` 的转换。链顶表的行数和列数由其行列记录决定，保存和导入时校验两者均不为空。子表沿用链顶表的行列。

### 共享数据规则

- 前后端相同的纯数据规范化只有一份实现：`lib/dictionary-data-model.mts`（前后端直接导入的共享 ES 模块）。它覆盖 settings（含 gloss 样式、工具导航顺序、词条区域顺序）、docs、corpus 与语料条目、definition、词条字段整形、全局界面偏好，以及缺失实体 ID 的补齐（`ensureEntityId`，不扫描已有 ID）；依赖已有的 tag、IPA、entry-search、morphology 共享模型，不复制它们。浏览器端的实体 ID 由 `lib/entity-id.mts` 用 `crypto.getRandomValues()` 生成 UUID v4，词典数据模型和形态草稿共用。`crypto.randomUUID()` 只在安全来源可用，局域网调试的普通 HTTP 来源没有它。
- 词条字段整形接收调用方处理好的来源。`dictionary-model.mts` 校验重复目标与自引用。前端编辑从单条详情建立基准，词典工作区不读取整本词条。
- `dictionary-model.mts` 区分完成旧字段转换的 `ConvertedDictionary` 和完整的 `DictionarySnapshot`。导入校验模板与词条覆写、来源、全词典实体 ID 和例句连接。快照含词条与语料，不能用前端轻量工作区代替。SQLite 仓库直接引用共享的索引默认值、规范化与校验函数。构造参数只指定数据目录、查询缓存、词根拓扑缓存和进程标识。浏览器的 `app/workspace/dictionaries.ts` 保存索引和词典模块，保留计数并为空名称提供本地化显示名。
- settings 保留未知字段，显式 `false`、空字符串与空集合不被默认值替换；`toolNavOrder` 与 `entrySectionOrder` 保留合法项的顺序，去掉重复与未知项并补齐缺项。导出的默认数组冻结，规范化结果总是新对象。
- 契约检查为 `scripts/check-dictionary-data-model.mts`。它在子进程里先把 `globalThis.crypto` 换成只提供 `getRandomValues()` 的对象，模拟普通 HTTP 来源，再加载模块，确认词典数据模型和形态草稿都能生成 ID。它还确认格式不对的设置、文档、语料、释义和 IPA 规则不抛错：不是对象的值按空对象处理，列表里不是对象的元素丢弃。
- 前端加载工作区或接管新词典时规范化设置、文档和形态。模块写回时只规范化返回的模块。词条保存、删除和 IPA 批量写入只归并回执中的时间戳、计数和可用的标签，详情存入独立缓存。读取配置用 `dictionarySettings(dictionary = activeDictionary())`，避免重复规范化。具体失效范围见[壳层接口](APP_SHELL_SPEC.md#56-跨层接口)。
- 没有活动词典、或词典只是 metadata 占位（未加载，没有 `settings`）时，`dictionarySettings` 返回一份深度冻结的默认设置，只供读取；表单收集和排序逻辑需要修改时先复制。表单从 DOM 收集的原始输入（如 `ipaSettingsFromForm`）仍在边界规范化。

## 5. 当前 SQLite schema

本节记录当前 `SqliteDictionaryRepository` 实际创建的 schema：词条核心、释义、标签、来源、形态槽位、表、行列、格与逐词覆写都存放在关系表中；低频或尚未定型的模块继续放在 `module_blobs` 中。schema 变更只更新当前规范，不保存 schema 版本、不建 migration 表，也不在启动时升级旧库；开发中的旧数据库经 JSON 在新结构数据库中重新导入。正式发布前的旧库兼容方案见[审计清单](AUDIT_OPEN_ISSUES.md) R04。

### 5.1 词典 metadata 与模块 blob

```text
dictionary_meta(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  language TEXT,
  description TEXT,
  created_at TEXT,
  updated_at TEXT
)

module_blobs(
  module TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT
)
```

`module_blobs` 是 SQLite 主库里的 JSON 扩展位，不是把设置 SQL 化。它保存低频或结构复杂的模块，例如 `settings`（含 IPA 规则）、`docs`，以及形态学当前 v1 DSL 的 `leftV/rightV` 函数对象设置。只有当某个模块需要独立查询、筛选、排序、索引或局部保存时，才再拆出关系表。

词典 metadata 与各模块分别通过模块级端点保存，响应只返回变更对象和更新时间，不返回完整词典（端点见 [API Contract](API_CONTRACT.md#词典元数据与模块级保存)）。

### 5.2 词条核心

```text
entries(
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0,
  lemma TEXT NOT NULL,
  pronunciation TEXT,
  notes TEXT,
  etymology_description TEXT,
  morphology_mode TEXT NOT NULL DEFAULT 'auto' CHECK(morphology_mode IN ('auto', 'manual')),
  created_at TEXT,
  updated_at TEXT,
  sort_key TEXT
)

definitions(
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  meaning TEXT,
  notes TEXT,
  updated_at TEXT
)

corpus_items(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  group_name TEXT NOT NULL DEFAULT '',      -- '' 为未分组；分组不是实体
  position INTEGER NOT NULL,                -- 组内顺序
  normalized_text TEXT NOT NULL DEFAULT '', -- 派生：名称、分组与去掉格式的内容，经搜索规范化
  created_at TEXT,
  updated_at TEXT
)

definition_examples(
  definition_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  item_id TEXT NOT NULL REFERENCES corpus_items(id) ON DELETE RESTRICT,
  PRIMARY KEY(definition_id, item_id),
  FOREIGN KEY(definition_id, entry_id) REFERENCES definitions(id, entry_id) ON DELETE CASCADE
)

tag_registry(
  tag TEXT PRIMARY KEY,
  part_of_speech INTEGER NOT NULL,
  position INTEGER NOT NULL,
  display_label TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  UNIQUE(part_of_speech, position)
)

entry_tags(
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  tag TEXT NOT NULL REFERENCES tag_registry(tag),
  PRIMARY KEY(entry_id, tag)
)

definition_tags(
  definition_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  tag TEXT NOT NULL REFERENCES tag_registry(tag),
  PRIMARY KEY(definition_id, tag),
  FOREIGN KEY(definition_id, entry_id) REFERENCES definitions(id, entry_id) ON DELETE CASCADE
)

entry_sources(
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  source_text TEXT NOT NULL,
  target_entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY(entry_id, position)
)

```

schema 不含 `entries.entry_json`：SQLite 不保存完整词条 JSON 副本，而是从 `entries`、`definitions`、`entry_tags`、`definition_tags`、`entry_sources` 和形态学结构化表组装 entry object。

`tag_registry` 是标签信息的唯一来源，语义见 [API Contract](API_CONTRACT.md#标签登记表)。标签值本身是主键，词条和释义按值引用；`position` 是区内顺序，从 0 连续。两张标签表没有顺序列，主键同时保证同一词条或同一释义内的标签不重复，读取时按 `tag` 排列（规范序）。外键保证每个标签值都已登记，也保证在用标签不能删除；写入顺序因此是先登记、再写标签行。`UNIQUE(part_of_speech, position)` 在 SQLite 中逐行检查，所以 `writeTagRegistry()` 先把所有行写成负数临时位置，再写回目标位置，两步在同一事务内。

`definition_tags` 冗余存一份 `entry_id`，让有效标签（词条标签 ∪ 释义标签，语义见 [API Contract](API_CONTRACT.md#释义标签与有效标签)）的查询不必连接 `definitions`，索引形状也与 `entry_tags` 一致；复合外键保证它与释义的实际归属一致，前提是释义不在词条之间移动（当前没有这种功能）。删除释义或词条时经级联删除。

有效标签在读取时计算。仓储把 `entry_tags` 与只在释义中出现的 `(entry_id, tag)` 合并，后者先按词条与标签去重。两组互不重叠，每对词条与标签只出现一次。筛选与计数可复用 `entry_tags` 的覆盖索引。组合按原始标签分组，展示顺序由登记表决定。SQL 使用查询片段，避免持久化 VIEW 的定义与代码不一致。

`lib/sqlite-tag-analysis.mts` 按请求计算统计。总览按词条聚合词性数。请求词性组合时，遍历组合的同时统计有词性和多词性的词条数。请求完整标签组合时，可按每组的词条数加总各标签用量，再按各组件的上限截取排行。仓储按查询代次缓存用量，颜色、显示名和歧义始终取自当前登记表。

SQL 列名沿用表语义：`entries.notes` 映射词条对象的 `entry.notes`，`definitions.notes` 映射单条释义对象的 `definition.note`。运行期对象只使用 `note`，不接受旧 `definition.notes` 别名；旧字段转换仅由 legacy migration 处理。

词条写入由 `lib/sqlite-entry-writer.mts` 按 ID 保存主表和子记录。单条保存、创建来源并绑定、批量 patch 和生成 IPA 共用同一写入路径。新建时写入位置和创建时间。更新时保留这两列，写服务端更新时间和变化的列，词形变化时同步更新 `sort_key`。删除词条时在同一事务内级联删除所属记录。整库导入使用相同的新增逻辑，导出从数据库组装完整词典。

- 释义按 ID 比较位置、文字和备注，单独处理每条释义的标签和例句列表。保留的释义原地更新。删除释义时级联删除连接。新增或本次已使用过的 ID 只执行插入，跨词条或同次写入的重复 ID 由主键约束拒绝并回滚。
- 词条标签与释义标签按数据库规范序比较，首次登记仍按输入顺序。来源按绑定目标、文本和位置比较，服务端从目标词条读取绑定文本。改名时更新引用方的绑定文本和对应搜索记录。
- 词条形态表按模板表 ID 比较，顺序变化时调整位置，兼容删除模板留下的位置空缺。按坐标比较覆写类型和值，只有覆写变化的表才重写覆写记录。已有表保留创建时间，单独调整顺序不改表的时间。
- 批量 patch 按请求顺序合并同一 ID 的字段，每批最多读 500 条详情，所有批次写在一个事务里。整词典发音生成从读取目标到完成写入之间没有异步等待，也不收集供单条返回的详情列表。词条保存和索引更新成功提交后再使查询会话失效，来源目标序列未变时只刷新已有词根拓扑的排序记录。

语料库存于 `corpus_items`，例句连接为 `definition_examples`。语料条目在所属分组内按 `position` 有显式顺序；分组只是条目上的 `group_name`，不是独立实体，没有自己的表。语料不一定是例句，没有连接是正常状态。同一释义的例句项或顺序变化时重写该释义的连接，删除释义时级联删除；语料一侧用 RESTRICT 外键，删除被连接的语料须先解除连接。所有从数据库重建词条的路径（质量输入除外）都读取连接，否则保存会清空连接。`normalized_text` 是可重建的派生列：保存语料时更新，搜索规范化设置变化时与搜索投影一同全量重建。

整库导入先清空目标表，再按输入顺序给各组分别从 0 编号。分组键按写入 SQLite 的 UTF-8 文本比较。普通新增在组尾追加或插入锚点之后。

编辑语料时，`lib/sqlite-corpus-writer.mts` 解析一次带标记正文。语料搜索还包括名称和分组，例句搜索只使用去掉排版标记的文本。按 `item_id` 查到各连接，再统计同一释义中仍在它之前的连接数，得到返回词条时的例句下标。解除连接以后，表内的 `position` 可能有空缺，不能直接当作下标。检索文本为空时移除对应投影，恢复正文时补回，其他字段及词条时间保持不变。

解除单个连接和删除语料时一并解除连接，都在事务内更新关联词条时间与静态投影。释义行仍保留。`lib/definition-model.mts` 的 `definitionHasContent()` 按非空白的释义文字、备注、标签和例句判断是否参与形态匹配。分配预览和形态分析在 SQL 里按同一条件筛选，只读取 ID 和标签。自动分配受到影响时，词形投影也在同一事务内重写。

### 5.3 暂缓 SQL 化的模块

不为 IPA、形态学 DSL 函数库和文档预建关系表。当前边界：

- IPA 规则：保存在 `settings` 模块内的 `ipa`，由 IPA 模块端点单独替换。
- 形态学旧 `leftV/rightV` 函数对象设置：暂时继续放 `module_blobs("morphology")`；后续 DSL v2 函数库落地时再移除。
- 形态槽位、模板表、行列、格、词条形态表和覆写保存在关系表中。
- 语言文档：`module_blobs("docs")`。

约束：

- 自动 IPA 和形态学配置是模块级保存。
- 搜索继续通过共享 IPA/形态模块解释规则；缓存的生成结果（如形态搜索 projection）必须在词条、标签、规则或 override 变化时失效。
- 批量 IPA 生成和标签排序走明确的 `entries/batch` 端点，由服务端按已保存设置执行并返回目标数。

### 5.4 形态学结构化 schema

槽位、模板表、行列、模板格与逐词覆写是结构化主数据。匹配规则以 JSON 数组存入表，规则源码保留在格中。形态函数的识别对象保存在 `module_blobs("morphology")`，生成形式由搜索投影承载。

`lib/sqlite-morphology-reader.mts` 分别读取分配规则与完整模板。试算按匹配上下文分组统计，只取前 20 个受影响词条的词头。`lib/sqlite-morphology-writer.mts` 在旧表形上统计受影响的引用，在同一事务内按写入计划移除或换算覆写、应用模板变更并确定需要重建或重新排序的搜索记录。

```sql
CREATE TABLE morphology_slots (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE morphology_template_tables (
  id TEXT PRIMARY KEY,
  slot_id TEXT NOT NULL REFERENCES morphology_slots(id),
  position INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  match_rules_json TEXT NOT NULL,
  inherits_from TEXT REFERENCES morphology_template_tables(id),
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE morphology_template_rows (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT ''
);

CREATE TABLE morphology_template_columns (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT ''
);

CREATE TABLE morphology_template_cells (
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  row_id TEXT NOT NULL REFERENCES morphology_template_rows(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL REFERENCES morphology_template_columns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('rule', 'absent', 'refer')),
  source_text TEXT,
  target_row_id TEXT REFERENCES morphology_template_rows(id),
  target_column_id TEXT REFERENCES morphology_template_columns(id),
  PRIMARY KEY(table_id, row_id, column_id),
  CHECK (
    (kind = 'rule' AND source_text IS NOT NULL AND source_text <> '' AND target_row_id IS NULL AND target_column_id IS NULL)
    OR (kind = 'absent' AND source_text IS NULL AND target_row_id IS NULL AND target_column_id IS NULL)
    OR (kind = 'refer' AND source_text IS NULL AND target_row_id IS NOT NULL AND target_column_id IS NOT NULL)
  )
);

CREATE TABLE entry_morphology_tables (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  template_table_id TEXT NOT NULL REFERENCES morphology_template_tables(id),
  position INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT,
  updated_at TEXT,
  PRIMARY KEY(entry_id, template_table_id)
);

CREATE TABLE entry_morphology_cell_overrides (
  entry_id TEXT NOT NULL,
  template_table_id TEXT NOT NULL,
  row_id TEXT NOT NULL REFERENCES morphology_template_rows(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL REFERENCES morphology_template_columns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('form', 'absent')),
  value TEXT,
  PRIMARY KEY(entry_id, template_table_id, row_id, column_id),
  FOREIGN KEY(entry_id, template_table_id)
    REFERENCES entry_morphology_tables(entry_id, template_table_id) ON DELETE CASCADE,
  CHECK ((kind = 'form' AND value IS NOT NULL AND value <> '') OR (kind = 'absent' AND value IS NULL))
);
```

- 每张模板表外键指向一个槽位，表可以通过 `inherits_from` 指向任意槽位内的父表。只有链顶表持有行列，子表的格引用链顶表的行列。API 与导入边界检查同一条链的坐标和 syncretism 环。
- 模板格与逐词覆写都以表和行列 ID 寻址。删除表或轴时，外键级联移除本表格或覆写记录。syncretism 目标的外键保留引用完整性，草稿删除行列时先清除指向被删坐标的引用格。
- `entry_morphology_tables` 用真实表 ID 和词条 ID 作主键。手动模式使用记录的 `position` 决定顺序。自动模式按槽位及表的分配结果显示，独立保存含备注或覆写的叠加层。
- 为链顶新建父表时，原有行列以相同主键更新归属，逐词覆写继续引用原表和原坐标。
- 解除继承的新链顶表使用新的行列 ID。一次事务处理表与后代的坐标、逐词覆写改址、确认删除和投影变化。SQLite 延迟外键检查到事务结束。
- 跨链设置父表时，迁移的表和后代使用目标链的行列 ID。逐词覆写按各表的行列映射在同一事务内换址，保留原表归属。表版本随覆写迁移推进，防止同一映射重复应用。
- 旧 JSON 字段转换集中在 `lib/legacy-dictionary-migration.mts`，SQLite 读写当前槽位与表结构。打开仍使用旧形态 SQL 表的数据库，在执行 DDL 前返回 `incompatible_sqlite_schema`。旧库经旧版导出 JSON 后导入新库。

## 6. 索引与派生表

当前索引：

```text
idx_entries_lemma                        entries(lemma)
idx_entries_created_at                   entries(created_at)
idx_entries_updated_at                   entries(updated_at)
idx_entry_tags_tag_entry                 entry_tags(tag, entry_id)
idx_definition_tags_tag_entry            definition_tags(tag, entry_id)
idx_definition_tags_entry_tag            definition_tags(entry_id, tag)
idx_entry_sources_target_entry_id        entry_sources(target_entry_id)
idx_entry_search_values_field            entry_search_values(field, entry_id)
idx_definitions_entry_id                 definitions(entry_id)
idx_definitions_id_entry                 definitions(id, entry_id) UNIQUE
idx_morphology_template_tables_slot      morphology_template_tables(slot_id, position)
idx_morphology_template_tables_parent    morphology_template_tables(inherits_from)
idx_morphology_template_rows_table       morphology_template_rows(table_id, position)
idx_morphology_template_columns_table    morphology_template_columns(table_id, position)
idx_entry_morphology_tables_template     entry_morphology_tables(template_table_id, entry_id)
idx_entry_morphology_overrides_table     entry_morphology_cell_overrides(template_table_id)
idx_entry_morphology_overrides_row       entry_morphology_cell_overrides(row_id)
idx_entry_morphology_overrides_column    entry_morphology_cell_overrides(column_id)
```

当前的搜索派生表：

```text
entry_search_values(entry_id, field, source_type, source_id, source_position, value_type, raw_value, normalized_value)
entry_morphology_search_values(entry_id, position, template_table_id, row_id, column_id, raw_value, normalized_value)
```

`definition_tags` 的两条索引分别服务按标签找词条（筛选与 facet）和按词条读标签（标签数量、"恰好等于"与存在性等逐词条子查询）；`idx_definitions_id_entry` 是复合外键的父键。新增派生索引、关系表或结果缓存表，必须由真实查询需求和基准证明，并满足 `AGENTS.md` 的 SQL 化必要性判断。数据分析、功能结果和质量结果当前只使用进程内会话缓存（见第 7 节），不建 SQLite 派生结果表。冗余索引与默认排序复合索引的待定事项见[审计清单](AUDIT_OPEN_ISSUES.md) C14、R09。

## 7. 查询会话与结果缓存

运行时查询会话、结果缓存和数据窗口只为性能服务，不是新的数据真相来源：不新增 SQLite cache 表，不把派生结果写入词典或导出，不缓存完整 snapshot 或完整词条对象，也不引入持久化 revision、保存冲突协议或多进程一致性机制。cursor、窗口、定位和 stale 错误的 HTTP 语义见 [API Contract](API_CONTRACT.md#词条列表查询)；feature result 与质量结果的会话身份见 API Contract 对应各节。

### 7.1 三层职责

```text
前端 QueryPageCache（lib/query-page-cache.mts）
  可渲染窗口状态 + in-flight Promise
        ↓ HTTP
后端 QuerySessionCache（lib/query-session-cache.mts）
  查询身份 + 有序结果身份 + 命中定位索引
        ↓
SqliteDictionaryRepository
  主数据、projection、排序和页面 DTO 组装
```

- **前端页面缓存**保存词条、总数、窗口游标和搜索摘要（按结果筛选时另带各类数量，词根组首窗另带 `windowMetrics`），不保存完整词典或完整详情。key 由词典 ID、`dictionary.updatedAt`、查询种类、规范化查询 descriptor、cursor 和 limit 组成，不跨 `updatedAt` 命中。只缓存成功响应；已被新查询取代的迟到响应，只要词典版本和查询 key 仍匹配，仍可写入缓存。同 key 请求共享一个 Promise。成功写入、词典覆盖或删除后按词典清空。单条完整详情使用独立的同类缓存，保存响应直接更新其中的当前词条。
- **后端会话**缓存结果身份而不缓存词条：完整规范化 descriptor、有序结果（entries 为 `orderedIds` 与 `entryIndexById`；词根组为组身份、匹配标记与 `groupIndexByRootId`）、同一轮 projection 匹配聚合的 `searchSummary`、`total` 和 `estimatedBytes`。`searchHits` 与页面 DTO 按当前窗口从 projection 和主表回读，不长期驻留内存。只有 digest 无法恢复字段、fuzzy 配置和命中定位语义，因此会话必须保留完整 descriptor。
- **repository** 负责规范化、结构筛选、projection 匹配、稳定排序和 DTO 组装，成功写入后通知缓存失效。缓存模块不复制搜索、词性、标签或形态语义；缓存 miss 必须与无缓存查询产生完全相同的顺序、`total`、`searchHits` 和 DTO。

### 7.2 查询身份

`lib/repository-query.mts` 将领域查询校验错误转换为 API 错误。词条和词根共用排序选项、SQL 排序规则和概览时区校验。词根组的内存排序按 SQLite 的 UTF-8 顺序比较文本，位置和 ID 始终升序打破平局。

`lib/query-session-cache.mts` 的 `createQueryDescriptor()` 绑定词典、版本和查询种类。词条查询调用 `entryQueryIdentity()`，词根查询使用规范化后的关键词、排序和字段集合。字段去重并稳定排序，无搜索词时忽略字段配置。`cursor`、`limit`、`windowOffset` 和界面语言不影响会话身份。

### 7.3 物化策略

| 查询 | 策略 | 原因 |
| --- | --- | --- |
| `/entries` 无搜索结构筛选 | 前端页缓存；后端直接 SQL count/page，定位在数据库内计算 | SQL 已能直接分页，物化全部 ID 得不偿失 |
| `/entries` 严格或 fuzzy 搜索 | 后端会话 | 首次扫描 projection 形成有序命中 ID；总数、后续窗口和定位复用同一结果 |
| `/root-groups`（含搜索） | `RootTopologyCache` + 后端会话 | 拓扑按独立 relation generation 构建一次并维护 `entryId → rootIds`、`rootId → group` 索引；会话只保存排序/匹配后的组视图；带搜索时只读取去重命中 ID 再映射到拓扑 |
| `/tag-registry`、`/entries/filter-facts` | 按 generation 的小型响应/事实缓存（登记表只缓存使用数，行内容每次从表读取） | payload 小，不需要分页会话 |
| feature result、质量结果 | 各自独立的 `FeatureResultSessionCache` 实例 | 身份与视图见 API Contract |

### 7.4 失效

- 服务端为每个词典维护纯运行时 `cacheGeneration`。词条、模块、metadata、批处理、完整导入/覆盖和词典删除成功写入后，先递增 generation，再清除该词典会话。只改标签颜色时更新词典 `updatedAt`，保留 generation、会话和游标。no-op 保存不写入、不失效，失败或回滚的事务不得使仍然有效的会话失效。基准证明必要之前不按模块收窄失效范围。
- `cacheGeneration` 只保证本进程内缓存与 cursor 的正确性：不写入 SQLite、不随导出、不参与保存冲突判断，也不是业务 revision。`updatedAt` 用于前端页面 key 和诊断，不计入服务端查询身份。两次写入落在同一毫秒时，generation 仍能区分。
- 词根拓扑使用独立 relation generation：只有词条增删、来源目标变化、完整导入覆盖和词典删除使其失效（拓扑不依赖 lemma）。lemma 改名等普通保存和 `patchEntries()` 只同步缓存中的排序字段并清除排序视图，metadata、settings、IPA、docs、形态和语料保存不触碰拓扑。
- 关闭仓储时清空查询、词根、筛选可用性、标签计数和形态分配的进程缓存。清空前启动的查询仍可向原调用方返回结果，不能重新写入缓存或覆盖同名的新会话。
- 外部进程直接改写 `.sqlite` 不属于支持场景；服务重启自然清空全部运行时会话。

### 7.5 cursor 与重建

`lib/result-window-cursor.mts` 统一编码和校验游标。词条和词根使用 `cacheGeneration`，分析与质量结果使用 `generation`。游标还绑定服务进程、查询条件或结果视图以及偏移量。客户端原样传回游标。会话被淘汰或因超出容量而未缓存时，只要进程、版本和查询仍然匹配，就重新计算并从指定位置继续。进程重启、版本变化或查询不匹配时返回 `query_cursor_stale`，前端从首窗重建查询并按列表锚点恢复位置。

### 7.6 容量与并发

- `lib/session-cache.mts` 管理服务端列表、分析和质量会话的并发构建、到期和容量淘汰。`lib/query-session-cache.mts` 负责词条和词根查询的身份与词典失效。`lib/feature-result-session-cache.mts` 管理结果会话中按需生成的排序视图。词根拓扑单独由 `lib/root-topology-cache.mts` 按词典保存。
- 当前参数：`QuerySessionCache` 每词典 8 个会话、全局约 64 MiB、空闲 2 分钟；`FeatureResultSessionCache` 默认每词典 4 份、约 32 MiB、空闲 2 分钟；前端页面缓存分三份，分别用于普通列表窗口、词条定位、词根模式与标签用量，每份 4 项、约 16 MiB，单条详情缓存 12 项、约 12 MiB。它们是实现参数而非 API 语义，应按 `estimatedBytes` 和实际命中率调整。
- 每个缓存同时受数量、全局估算字节、idle TTL 和 LRU 限制。单项超过上限时直接不缓存，但正常返回结果；淘汰只影响性能，不改变查询结果，也不使有效 cursor 失效。分析和词条质量的排序视图、语料质量按问题类型建立的位置索引与各自的会话共用字节预算。语料质量的全部问题窗口直接截取当前页，首次按某种问题筛选时才创建该类型的位置索引。每次插入、替换或移除视图时按该项的估算字节增减，命中只更新使用顺序。每个会话最多保留 12 个视图，若单个会话会超限，先淘汰较久未用的视图。基础会话加新视图仍放不下时只返回这次结果，不保留新视图。
- 同 key 的并发构建合并为一个 in-flight Promise；失败的 Promise 不留在缓存中。

### 7.7 可观测性与检查

开发期统计 hit、miss、eviction、invalidation、构建耗时 `buildMs`、会话数、`estimatedBytes` 和查询种类，不记录查询正文或词条内容。检查应覆盖：

1. 参数顺序不同但语义相同的请求命中同一 descriptor；不同词典、字段、fuzzy 设置和排序不串用结果。
2. 严格及 fuzzy 的重复查询不再执行完整候选扫描。
3. 成功写入立即失效，no-op 与失败写入不失效。
4. TTL、LRU 和容量淘汰只导致重算；缓存开启与关闭的顺序、总数和命中详情完全一致。
5. 写入、服务重启或 descriptor 不匹配时 stale cursor 返回稳定错误码，不混合两个词典版本。
6. 并发相同请求共享一次构建，失败 Promise 不留在缓存中。
7. 折叠词根组不携带子项，展开时一次读取整组；父级窗口淘汰不丢失全局展开或单组例外状态。

## 8. Repository 能力边界

下表是 `SqliteDictionaryRepository` 各能力当前是否仍需组装完整词典，以及已知的后续方向。

| 范围 | 当前实现 | 是否组装完整词典 | 后续方向 |
|---|---|---|---|
| Schema 初始化 | `.sqlite` 文件、`dictionary_meta`、`module_blobs`、`entries`、`definitions`、`tag_registry`、`entry_tags`、`definition_tags`、`corpus_items`、`definition_examples`、`entry_sources`、两张搜索 projection、`morphology_slots、morphology_template_tables/rows/columns/cells`、`entry_morphology_tables/cell_overrides` 和第 6 节索引；`entries` 投影 `etymology_description`，不含 `entry_json` | 否 | 旧库兼容见审计 R04；冗余列与索引见 C13、C14 |
| JSON 导入 / 导出 | 受支持当前字段的 JSON → SQLite projection/blob 写入，以及 SQLite → 当前 JSON profile 导出 | 是，这是预期的交换能力；未知字段不承诺 roundtrip | 保留为导入、导出和迁移边界 |
| 词典生命周期 | 创建、导入、导出、激活、删除、偏好保存、`hasDictionary()`、`requireDictionary()` | 仅导入和导出 | 产品内迁移入口暂缓，见[导入导出规范](IMPORT_EXPORT_SPEC.md) |
| `readState()` / `listDictionaries()` / `getDictionaryMeta()` | 只返回 `dictionary_meta` 与 summary；`entryCount` 和严格 `rootCount` 由轻量 SQL 计算，不写入 metadata | 否，也不建立词根拓扑 | — |
| `getDictionaryWorkspace()` / `getDictionarySnapshot()` | `GET /api/dictionaries/:id` 只读元数据、模块 blob、形态结构与 summary，不读词条（30k 压测词典约 1 ms、8.6 KiB）；`getDictionarySnapshot()` 组装含全部词条的完整快照，只供导出与测试 | 前者否，后者是 | 不提供完整快照 PUT；普通保存使用元数据、模块、单词条或批量端点，整词典改写使用 `entries/batch` |
| `updateMetadata()` | 直接更新 `dictionary_meta` 并返回 metadata payload | 否 | — |
| `updateSettings()` / `updateIpaSettings()` | 直接更新 `module_blobs.settings`，IPA 只替换 settings 内的 `ipa`；IPA 映射为无 ID 的顺序文本规则，返回 `{ id, updatedAt, settings }` | 否 | 如增加 IPA 搜索/质量索引，再同步刷新 |
| `saveDocs()` | 直接更新 `module_blobs.docs` 并返回 `{ id, updatedAt, docs }` | 否 | — |
| `saveMorphology()` | 保留形态语法校验；旧 `leftV/rightV` 函数对象设置写入 `module_blobs.morphology`，增量写入槽位、表、行列和格，检查提交内 ID 与引用，同一事务清理或换算词条覆写并更新搜索投影（第 10 节） | 否；只返回 `{ id, updatedAt, morphology }` | DSL v2 时移除旧函数对象设置 |
| `queryCorpusItems()` / `getCorpusGroups()` / `getCorpusItem()` / `getCorpusItemLinks()` / `corpusGroupExpex()` / `corpusQualityInput()` | 直接 SQL 读取语料窗口、分组概览、单条及组内位置、连接的释义（带各释义自己的词性）、整组 ExPex 和语料库质量输入 | 否 | — |
| `createCorpusItem()` / `saveCorpusItem()` / `deleteCorpusItem()` / `unlinkCorpusItem()` | 单条写入 `corpus_items` 或删除一个连接。修改正文只同步例句搜索值。解除连接时重写受影响词条的投影。有连接时删除须 `unlink` | 否；返回形状见 [API Contract](API_CONTRACT.md#语料与例句连接) | — |
| `moveCorpusItem()` / `renameCorpusGroup()` | 移动只改写被跨过的行的 `position`；重命名或合并分组重算这些语料的 `normalized_text`，不触碰词条 | 否；返回形状同上 | — |
| `saveEntry()` / `deleteEntry()` / `patchEntries()` | 按差异写入主表、子记录与搜索投影，删除经外键级联。`patchEntries()` 只接受词条标签和发音，可附带设置。整词典发音生成与 patch 共用 `writeEntryEdits()` | 否，响应见 [API 契约](API_CONTRACT.md) | — |
| `getEntry()` | 按 `entries.id` 读取 SQL 表并组装完整 entry | 否 | — |
| `queryEntries()` | 始终返回摘要 DTO 分页对象。无搜索时完全下推到 SQL，标签条件都按有效标签：词性与标签 `any/all` 由两张标签表 `(tag, entry_id)` 索引驱动的候选集合实现，无词性反向查询复用标签候选集；词性只由词典显式配置的词性标签决定，不读取标签位置；活动日期使用 UTC 半开范围，来源数量上下界共享一次计数 | 否；完整词条只通过 `getEntry()` 按需读取 | 按真实基准继续优化查询形状；默认排序索引见审计 R09 |
| `getEntryQueryOverview()` | 列表概览：与 `queryEntries()` 同一查询的全部结果按排序切段（API 契约“列表概览”）。无搜索时在 SQL 中只读排序键列，有搜索时复用查询会话的有序命中 ID | 否 | 不缓存；10 万条时无搜索路径同样受 R09 的排序成本影响 |
| 严格 / fuzzy / 形态搜索 | 按字段读取两张 projection（第 9、10 节），首次查询建立有序命中 ID 会话，总数、窗口和定位复用同一结果；统一返回 `searchHits`；fuzzy 通过连接级确定性函数复用共享评分 | 否；fuzzy 线性扫描所选 projection records | 候选索引见第 11 节 |
| `getTagRegistry()` / `changeTagRegistry()` | 读取登记行，使用数由 SQL 聚合并按 generation 缓存，按有效标签每个词条计一次；修改在单事务内整表写回 | 否 | — |
| `getEntryRelations()` | 用 `entry_sources`/`entries` 查询来源和直接衍生，不读词根拓扑 | 否 | 已绑定来源和直接衍生词分批读取摘要，极大家族的响应体积见审计 R03 |
| `queryRootGroups()` | 词根拓扑按 relation generation 稳定缓存，查询只生成排序/匹配视图，搜索命中直接读取两张 projection | 否 | 极大单个家族的响应体积见审计 R03 |
| 数据分析 / 功能结果 / 质量检查 | `/analysis/query` 直接查询 SQLite 聚合与稳定拓扑；IPA 与形态 feature result、质量结果分别由服务从最小事实读取（如 `qualityInputRecords()`）构建会话 | 否 | 30k 质量冷构建的同步读取约阻塞 380 ms，复评门槛见 API Contract |
| 契约测试 | SQLite repository 跑完整当前 repository contract；模型、旧 JSON 转换和目录迁移分别运行定向检查 | 否 | — |
| 主服务接入 | 运行期只使用 SQLite repository，无 JSON runtime repository 或存储后端 feature flag；`scripts/check-default-repository.mts` 覆盖 SQLite 服务启动 | 否 | — |

## 9. 静态逐值检索 projection

共享搜索模型定义带来源定位的 value record，`/entries` 的 `searchHits` 形状见 [API Contract](API_CONTRACT.md#逐值检索与命中定位契约)。静态字段 records 写入：

```sql
CREATE TABLE entry_search_values (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT '',
  source_position INTEGER NOT NULL,
  value_type TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  PRIMARY KEY (
    entry_id,
    field,
    source_type,
    source_id,
    source_position,
    value_type
  )
);
```

主键含 `source_id`：释义标签的 `sourcePosition` 是释义内的位置，不同释义的同位置标签靠 `source_id`（释义 ID）区分。

该表是可从当前主数据重建的派生 projection，不分配独立实体 ID，也不进入跨实体 ID 防撞。它只包括 `lemma`、`pronunciation`、`tags`、`definitions`、`examples`、`notes`、`etymology`；`morphology` 使用下节的独立派生表和失效边界。

`lib/sqlite-entry-filter.mts` 为列表、定位、导航概览和筛选可用性检查生成同一组结构条件。`lib/sqlite-entry-search.mts` 对静态值和词形分别按词条及字段去重。两类字段没有交集，用 `UNION ALL` 合并后按词条汇总。命中多个字段的同一词条只计入总数一次。分析和质量查询先限定候选集合再统计命中字段，列表只为当前窗口读取带来源的命中值。

写入与失效边界：

- 词条更新由 `lib/entry-write-plan.mts` 使用共享搜索模型生成前后两份静态记录。按字段比较文本、来源类型、ID、位置和值类型，替换变化的字段。例句按连接到的语料正文比较。改名时按 `source_id` 定位引用方的绑定记录。删除词条时投影通过外键级联删除。
- 整库导入、覆盖或搜索规范化规则变化时，静态和形态两类投影共用一次按位置排序的词条读取。每批最多组装 500 条详情，包含按数据库顺序排列的标签、来源、例句正文和形态覆写。所有批次仍在同一事务内完成。
- 登记表修改显示名时，同一事务内更新该标签的 display records：它们的 `raw_value` 是显示文本，通过同一定位（`entry_id`、`source_type`、`source_id`、`source_position`）上的 raw record 找到。其他 records 不动。
- NFC、case folding 或自定义等价规则变化时，在同一事务内重建全部静态 `normalized_value`。
- 搜索字段启用状态和 fuzzy 开关只影响查询，不影响 projection 内容，切换它们不需要重建。
- 该 projection 不替代原始表，也不参与 JSON 导出；`raw_value` 只用于返回命中摘要和来源定位。不做 schema 版本检测、回填或查询 fallback。

严格查询按独立 value 执行 `instr(normalized_value, ?)`，覆盖非 ASCII、NFC、Unicode case folding 和自定义等价规则；任意子串 `instr` 不能仅靠普通 B-tree 索引获得完整加速。

## 10. 形态搜索 projection

```sql
CREATE TABLE entry_morphology_search_values (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  template_table_id TEXT NOT NULL,
  row_id TEXT NOT NULL,
  column_id TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  PRIMARY KEY(entry_id, template_table_id, row_id, column_id)
);
```

行以词条、表、行和列的 ID 标识。共享 `morphologySearchValueRecords()` 解析生效表的格，给非空形式保存原值、搜索规范化值和源位置。位置沿显示顺序跨表计算，包含每个空白或不存在格的编号。JSON 导出取形态主数据。

- 导入、整库覆盖与搜索规范化设置变化时全量生成。
- 词条更新比较词形、按当前模式和逐释义标签选中的有序表 ID，以及生效表上的覆写。任何一项变化时重新生成该词条的词形投影。仅调整标签顺序、表备注或非生效表的覆写不触发重新生成。`deleteEntry()` 通过外键级联删除投影。
- `saveMorphology()` 按稳定 ID 增量写入模板。格、父表、轴的增删和所用函数变化向后代传播生成失效。匹配规则、表的增删或槽位归属改变时，共享模型用轻量词条标签和逐释义标签比较前后分配，只重建实际受影响的词条。
- 调整槽位、表或行列顺序时只重写所需的 `position`。标题、备注和行列标签变化只更新主数据。相同的规范化内容保留已有的词典版本。
- 删除引用、解除继承或重定位覆写与模板保存、投影更新同事务提交。未确认的引用删除与仍被继承的父表删除返回 API 契约中的 409。

查询形状（静态与形态 projection 相同）：没有结构筛选时直接扫描所选 projection；存在词性、标签或其他结构条件时，把 SQL 条件编译为物化 `candidates` 关系，以候选为外层连接两张 projection，不把候选 ID 传回 JavaScript 求交，也不使用经验分批阈值。严格字段执行 `instr()`，fuzzy 字段调用连接级 `conlexicon_fuzzy_match()`；首次查询保存最终有序命中 ID 与反向下标，repository 只为当前窗口回读命中 records。词根模式搜索复用同一匹配 SQL，但只读取去重命中 ID，再映射到稳定拓扑。两条路径都不导出完整 snapshot 或逐词条动态生成形态。

## 11. 暂缓

以下在真实需求或基准出现前不做；它们可以受益于 SQLite，但不应和无关改动混在一起：

- **候选索引**（FTS、ngram 等）：严格与 fuzzy 都线性扫描所选 projection records，只有真实词典基准确认它成为主要瓶颈后再选型。扫描依赖连接的内存映射读取（`openDictionaryDatabase()` 设置 `PRAGMA mmap_size`，2026-11-16）：SQLite 默认页缓存只有 2MB，不映射时每次搜索都要重读整张 projection。基准显示数据在内存中时 `idx_entry_search_values_field` 对少数字段的搜索有利、对全字段搜索无害，不要为搜索禁用它；加大 `cache_size` 不如映射，因为它按连接占用且必须大于 projection 才有效。
- 高级形态分析或自动 gloss 系统。
- 面向多窗口实时协同的 revision 机制；单词条条件保存见审计 A05 与[词条版本条件保存计划](ENTRY_INCREMENTAL_SAVE_PLAN.md)。
