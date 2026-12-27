# TypeScript 迁移计划

状态：F7a 至 F7d 已完成。共享模型、浏览器业务、辅助页、Worker 和服务端均使用严格 TypeScript，Vue 组件另有严格模板检查。业务端点在请求和响应两侧共用契约。根目录 `server.js` 只负责启用编译缓存和加载服务端入口。生产项目已关闭 `allowJs`。F7e 已覆盖类型检查器、Vue 模板反例、Vite 配置、业务检查入口和离线装配。其余工具、测试与最终清理待处理。前端职责与行为边界见[应用外壳规范](APP_SHELL_SPEC.md#5-前端代码结构)。

## 1. 问题

开发工具、基准、测试和配置仍有 JavaScript 文件，生产代码的检查不能覆盖脚本调用和夹具之间的类型错误。工具与浏览器测试依赖的全局类型不同，需分别检查。

## 2. 方案

### 2.1 目标和分工

保留开发者确定的自有代码全面迁移目标。新生产模块使用严格 TS。改动现有 JS 时，优先把本步需要稳定的接口和实现抽成 TS。纯修复无需连带转换整个页面、路由或仓储。等价转换和改变行为的修复分开验证。

### 2.2 运行和交付

- **主站**　`npm ci` 后运行 `npm run build`，Vite 从 `index.html` 和 `ui/main.ts` 编译 Vue 应用。`npm run dev` 监听并重建。`node server.js` 只提供已构建的入口和清单中允许的脚本，不在启动时编译。
- **独立资源**　首次绘制的 `lib/layered-acrylic.ts` 和 `boot.ts` 保持经典脚本，构建时预先剥离类型，源码变更后仍可按需处理。独立辅助页、贴图 Worker 和它们的模块依赖按[静态服务契约](API_CONTRACT.md)从公开清单加载，服务端按需剥离类型。保留按文件变化重新生成、语法错误修复后恢复和静态访问限制。
- **服务端**　Node 直接运行服务端源码。离线目录包含前端产物和服务文件，无需安装开发依赖。首屏和重启按实际交付目录验收，见[离线说明](VUE3_OFFLINE.md)。

### 2.3 检查环境和语法

`tsconfig.base.json` 开启 `strict`、`noEmit`、`erasableSyntaxOnly`、`verbatimModuleSyntax`、`allowImportingTsExtensions` 和 `noUnusedLocals`，目标 ES2022。类型单独写 `import type`，不依赖需要转换的枚举、命名空间或构造参数属性。

`npm run check:types` 依次运行 `tsc --noEmit -p tsconfig.tools.json`、`scripts/check-types.mts`、`vue-tsc -p tsconfig.vue.json --noEmit` 和 `scripts/check-vue.mts`。根 `tsconfig.json` 引用 browser、server、worker 和 tools。Vue 项目继承 browser，单独检查组件脚本、模板和绑定反例。

| 配置 | 环境与范围 |
| --- | --- |
| `tsconfig.browser.json` | ESNext / bundler，DOM 与 DOM.Iterable，无 Node。`workbench.ts`、`app/`、共享模型、浏览器专用模块、首次绘制脚本和辅助页 |
| `tsconfig.vue.json` | 浏览器环境，含 `ui/**/*.ts` 和 `ui/**/*.vue`，要求 `strictTemplates` |
| `tsconfig.server.json` | NodeNext，Node 类型，ES2023 与 ES2024 字符串方法，无 DOM。服务端入口、服务端模块和共享模型 |
| `tsconfig.worker.json` | ESNext / bundler，WebWorker，无 DOM。贴图 Worker 和液态玻璃几何模块 |
| `tsconfig.tools.json` | NodeNext，Node 与脚本需要的浏览器类型。含 `vite.config.mts`、`scripts/` 内的 `.mts` 工具，排除浏览器和服务端类型用例 |
| e2e（F7f） | ESNext / bundler，Node、DOM 与 Playwright。测试、夹具、辅助文件和 Playwright 配置 |

生产项目关闭 `allowJs`，保留所有类型诊断。根目录的 CommonJS 启动行由 `scripts/check-default-repository.js` 实际运行。升级 TypeScript 时核对编译器 API、Vue 工具和全部正反例。测试或工具需要的全局类型不扩散到生产代码。

### 2.4 模块格式

- `app/`、`ui/`、装配入口和辅助页用 `.ts`，组件用 `.vue` 与 `<script setup lang="ts">`。共享模块和服务端入口 `lib/server.mts` 使用 `.mts`。保留根目录 CommonJS 边界和 `node server.js` 启动命令。第三方 `lib/vendor/` 原样保留。
- 项目内导入写完整相对路径、扩展名和实际大小写。不新增全局兼容对象、路径别名或仅为迁移存在的第二套模块。类型、服务端模块和开发工具不公开。
- 共享模型和接口类型同时在 browser 与 server 下检查。几何模块同时在 browser 与 worker 下检查。服务端配置排除仅供浏览器和 Worker 使用的模块。

### 2.5 共享的 API 类型

`lib/api-contract.mts` 用 HTTP 方法和路径模式作为 `ApiEndpoints` 的键，声明查询参数、请求体和成功响应。路径参数从键中的 `:name` 推导。HTTP 类型、领域类型和 SQLite 行分别定义，按契约共享真正相同的部分。

- 客户端 `request()` 和 `prepareRequest()` 由键推断输入及结果，统一编码路径和查询参数。JSON 在边界接收为 `unknown`。调用点不能自行指定与路径无关的返回类型。会话按操作核对身份、版本、必需字段和确认结果。
- 服务端在校验请求和实际构造响应的位置检查类型。原始 HTTP 请求、导入和旧格式转换在各自入口收窄后再做领域规范化。保留合法省略、明确的空值、路由顺序、错误码、大小限制和下载头。
- 同一 URL 的多种响应按请求体推断。`ReportBodies` 与 `ReportResponse` 区分摘要、问题行、筛选词条和语料窗口。`lib/analysis-contract.mts` 按请求中各组件的 ID 与种类推断统计结果。新增请求形状时，在 `scripts/type-tests/browser/reports.ts` 核对合法调用和反例。

### 2.6 F2 的首组端点

词条端点相对于 `/api/dictionaries/:id`。现行行为见 [API 契约](API_CONTRACT.md)，类型调整须保留以下差异。

| 端点 | 验收边界 |
| --- | --- |
| `GET /entries/:entryId` | 返回详情，不能用列表摘要代替 |
| `POST /entries` | 普通新建和新建衍生词共用，应用请求体禁止词条 ID，成功从 `entry.id` 取正式身份 |
| `PUT /entries/:entryId` | 路径指定已有词条，沿用当前请求体、保存范围和缺失词条错误 |
| `POST /entries/create-source` | 请求含 `sourceBinding`，响应另有 `ownerEntry`，创建与原词条回写仍在同一事务 |

三种写入共用 `entry`、`summary` 和按需返回的 `tagRegistry`。写入类型区分新增例句和已连接的例句，保存后从返回的词条接收语料 ID。

[A05](ENTRY_INCREMENTAL_SAVE_PLAN.md#4-a05-设计基于-updatedat-的条件保存) 恢复实施时，再把 PUT 的 `expectedUpdatedAt`、服务端校验、409 处理、交互和正反例同时接入。此前只声明现行请求体。新建与 `sourceBinding.expectedUpdatedAt` 各自沿用现有语义。

### 2.7 文件覆盖、依赖和反例

以配置的 `files` 和 `include` 确定根文件，独立扫描自有源码和声明文件。应受检查的文件不能只靠间接导入获得覆盖。新增项目同步更新检查入口、文件归属及正反例。`scripts/type-tests/` 下的用例随被测代码进入对应环境。

- 页面、部件和工作区的导入方向、循环和动态导入按[外壳规范](APP_SHELL_SPEC.md#58-typescript)检查。页面与部件对工作区只使用类型依赖，运行时由装配入口注入。Vue 运行库限于界面层。
- `scripts/check-app-modules.js` 在无 DOM 的 Node 环境加载应用子模块，`scripts/check-http-access.js` 核对运行期可达文件与公开清单，`scripts/check-style-contract.js` 核对样式与辅助页边界。调整检查方式时以正反例保留保护。
- `scripts/business-checks.mts` 负责模型、SQLite 和 API 检查。含构建产物与检查脚本的源码副本无需开发依赖即可执行。`node scripts/check-all.js` 继续运行上述检查，并追加依赖开发环境的模块、样式、演示和离线装配检查。清单覆盖 JavaScript 和 TypeScript 文件，类型和模板检查单独由 `npm run check:types` 运行。
- Worker 使用 `document`、经典脚本含模块语法或顶层 `await`、依赖跨越环境以及漏列独立文件都应失败。保留 Worker 使用转移列表的正例。

### 2.8 页面与编辑会话

各页工厂保留具体的 `init` 和 `commands` 类型。`createPageRegistry()` 只分派公共钩子。按词典、实体和编辑身份收窄会话状态。等待确认、确认成功、明确拒绝与结果未知的可读字段分开。不能将词典索引行当作已加载的实例、把删除回执当作词条详情，或从失败结果取得已保存的对象。

### 2.9 特殊传输与兼容范围

| 操作 | 契约要求 |
| --- | --- |
| 导入与整组 ExPex | 经 `request` 发送 JSON。保留导入覆盖、重新生成 ID、profile 和大小限制。ExPex 的 `group` 必填但允许空串，返回文本与计数 |
| 导出下载 | 按同一端点声明构造下载 URL，保留浏览器导航下载和 `Content-Disposition` |
| 配置表单 | `app/workspace/config-api.ts` 分别准备词典资料、新建词典、其他设置、自动 IPA、形态函数和批量生成发音的请求。修改资料时词典 ID 只在路径里。新建回执含接管词典所需的资料、设置、标签、文档和形态。形态函数保存整个形态模块。IPA 的试运行、零目标与实际写入按响应分别处理 |
| 索引与写回 | `dictionary-api.ts` 分别读取轻量索引和含模块的工作区。`entry-api.ts` 的删除只接收时间和计数。`corpus-api.ts` 区分移动、分组改名、解除单条连接和删除语料。移动只允许一个相邻目标，删除的解除连接参数放在查询串中 |
| 词条关系 | `entry-api.ts` 用词典和词条 ID 读取 `GET /entry-relations/:entryId`。来源匹配允许为空，匹配项和直接衍生词共用 `EntrySummary`，只含释义预览。`lib/entry-details.mts` 按同一契约构造列表和关系中的摘要 |
| 文档和已有语料补发 | `app/workspace/autosave-api.ts` 准备普通写入和 `POST /api/dictionaries/:id/autosave` 请求。`draft-saves.ts` 为每个草稿保留提交快照，合并回执按片段核对。传输方式变更与等价类型转换分开交付 |
| 首次创建语料 | 独立的 `POST /api/dictionaries/:id/corpus/items` 保留插入位置。开启自动保存且浏览器支持时，与合并请求共享 [`keepalive` 额度](APP_SHELL_SPEC.md#文档和语料的退出保护)。未确认前不自动重建，收到 ID 后才可更新 |

### 2.10 全面迁移

#### F7 剩余批次

每批只处理尚未转换的范围，先核对实际依赖，再逐模块交付。

| 批次 | 范围和完成条件 |
| --- | --- |
| F7e | 将其余检查、基准、迁移和辅助脚本加入 tools 项目，迁移到 `.mts`。同步更新脚本调用和文档命令。保留业务与开发检查的分组 |
| F7f | 浏览器测试、夹具、辅助文件和 Playwright 配置改用 `.ts`，在 e2e 项目中严格检查并由 Playwright 实际执行 |
| F7g | 核对工具和测试的全部调用点，删除过渡入口与仅用于迁移的断言，整理规范与命令引用 |

## 3. 设计取舍

- 优先约束调用双方。类型表只约束数据，路由继续决定实际匹配、错误顺序和传输方式。自动保存时序与持久化结果仍须实际验证。
- 保持全面迁移目标，减少长期维护两套检查规则的成本。过渡期必要的类型断言注明依据，依赖转换后移除。
- 主站使用 Vite 建立可分发的前端，Node 服务和直接加载的辅助资源保留可擦除语法。桌面外壳不在本计划范围内。

## 4. 待定事项

无。

## 5. 验收

1. **批次检查**　按 [AGENTS.md](../AGENTS.md) 检查语法和文本差异。运行 `npm run check:types`、`node scripts/check-all.js` 和 `npm run check:e2e`，浏览器命令已包含类型检查和构建。F7e 切换后更新入口。校验 SQLite 确实可用，保留业务断言。
2. **类型反例**　缺少路径参数、给创建传实体 ID、把更新当成创建来源、缺少配置解锁操作、把错误模块的回执交给表单、以摘要回填详情、向页面命令传错参数或给组件绑定错误属性均应失败。按真实 HTTP 验证编码、错误和下载行为。
3. **启动和交付**　涉及入口、静态服务和依赖图时，在不含 `node_modules` 和个人数据的临时运行目录中测试，使用 `CONLEXICON_DATA_DIR` 指向临时词典。核对首屏、局域网 ID 回退、两个 Lab、控件对照页、贴图 Worker 与主线程回退。缺失或不一致的构建必须有明确提示。
4. **性能**　服务端入口、应用入口和最终收尾与全面迁移前的 `fb41aa4` 及必要的相邻批次对照。沿用 `scripts/benchmark-cold-start.js`，每版按自身交付方式准备，同规模生成词典交替各 15 轮。分别报告启动到监听、导航到首卡的中位数、四分位区间和配对差值。同一进程的第二次打开使用全新浏览器上下文。持续明显的退化先定位。

除一行 `server.js` 和第三方库外，仓库自有执行代码全部采用严格 TS，Vue 单文件组件使用 TS 和严格模板检查。所有端点具备共享契约，特殊传输保留实际行为。无开发依赖的交付目录能启动并显示第一张词条卡片，业务检查可在含构建产物与检查脚本的独立副本中执行。完成后更新规范、README、协作规则和命令引用，清理过渡说明，删除本计划与索引入口。
