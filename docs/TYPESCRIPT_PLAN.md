# 改用 TypeScript 计划

状态：两次试点已实施（2026-12-12、2026-12-13），结果见 2.9。全面迁移（2.10）第 1 批共享模型（已提交）和第 2 批浏览器专用模块、Worker、首次绘制脚本与三个辅助页已由 Claude 实施（2026-12-13），待另一工具审查；第 3 批起待分派。第 6 批实施前另行复评接口表和路由方案。开发者 2026-12-12 定先 ES modules、再 TypeScript，2026-12-13 定仓库自有代码全面迁移，不长期与 JavaScript 共存。JSDoc 加 `checkJs` 不作为长期方案。两次试点定下的现行设计和写法在[应用外壳规范](APP_SHELL_SPEC.md) 5.7、5.8 和[后端规范](SQLITE_BACKEND_SPEC.md)第 4 节。

## 1. 问题

- 余下的 JavaScript 模块只检查名字和导入。壳层为各页提供的能力、页面命令及大量跨模块调用仍缺少参数、返回值和空值检查。试点中，标签页的描述对象能对照公共钩子检查，但壳层传入的对象和调用的命令还没有对应的类型约束。
- 服务端在数据库行、领域对象、旧格式输入和 API 响应之间转换数据。标签修改接口已经共用请求与响应类型，其余接口还需要把调用点、输入校验结果和实际生成的响应关联起来。
- 尚未转换的共享模型用 UMD 同时维护 Node 的 `require()` 和浏览器的 `window.Conlexicon*`，浏览器依赖 `index.html` 中的脚本顺序。随着模块逐步转换，需要防止误导入、运行环境混用，以及源码未被任何环境检查。

## 2. 方案

### 2.1 原则

- 开发和运行都不构建，运行不需要 `npm install`：Node 直接运行服务端的 TypeScript，浏览器要的 JavaScript 由本地服务在返回时剥离类型（2.2）。
- TypeScript 编译器只用于开发阶段的检查，不产出运行时用的文件。
- 剥离集中在静态服务里，业务模块不知道自己是怎样被加载的。
- 不长期共存：迁移期间的 JavaScript 和 TypeScript 并存是有终点的过渡，终点见 2.10。两次试点的摩擦都出在 TypeScript 调用 JavaScript 的地方（从 JavaScript 默认值推断出的参数类型），并存本身就要维护两套写法和两套检查规则。
- 不把无构建定为永久限制。源码保持标准 ES modules、可擦除语法、写出真实扩展名的相对导入，不用路径别名，将来要做对外分发时可以加一步发布前构建，业务代码不用改。不做启动时构建：它带来构建工具链的依赖，又得不到预先构建的好处。

### 2.2 浏览器运行 TypeScript：服务端剥离类型

本地服务在返回 `.ts`／`.mts` 文件时用 Node 自带的 `module.stripTypeScriptTypes(source, { mode: "strip" })` 去掉类型，以 `text/javascript` 返回。`strip` 模式把类型替换成等长的空白，行号和列号与源文件一致，浏览器控制台的报错位置和开发者工具里看到的代码都对得上源文件，不需要 source map。

- 剥离结果按文件路径缓存，文件的修改时间或大小变化时重新剥离。剥离 `app.js` 大小的文件（31 万字符）约 14 ms（2026-12-12 实测），全部前端文件第一次请求合计在百毫秒以内。
- 剥离只认可擦除的语法（2.3）。剥离失败（不支持的语法）时返回 500 并带上 Node 的错误信息，模块加载失败，浏览器检查会因此失败；失败的结果不缓存，改好文件后下一次请求即恢复，不用重启服务。
- `HEAD` 返回剥离结果的 `Content-Length`，不带响应体，与其他静态文件一致。[接口契约](API_CONTRACT.md)的静态资源一节写明：`.ts`／`.mts` 以 `text/javascript` 返回剥离后的内容，不是磁盘上的原文。
- Node 26 运行 `.ts`／`.mts` 不需要任何参数，但 `stripTypeScriptTypes` 仍标为实验性：每个服务进程第一次调用时在服务端控制台打印一行 `ExperimentalWarning: stripTypeScriptTypes is an experimental feature`。这一行保留（2026-12-12 开发者决定）：Node 不能在运行中只关掉这一条，启动时加 `--disable-warning=ExperimentalWarning` 会把以后其他实验性功能的警告也一起关掉。
- 运行要求随之变为能直接运行 TypeScript 的 Node，README 写明版本。不另加版本检查：`server.js` 启动时经 `lib/dictionary-model.js` 加载共享模型的 `.mts`，不支持的 Node 在启动时就失败，不会等到请求时。

### 2.3 语法与编译选项

根目录的 `tsconfig.json` 设置 `files: []`，通过 `references` 指向各环境的项目，供编辑器发现。各环境配置都继承 `tsconfig.base.json`，检查脚本直接读取对应配置。试点使用浏览器、服务端两套配置，全面迁移按第 2、11、12 批分别接入 Worker、工具和浏览器测试。

公共选项：

- `noEmit`：TypeScript 只做检查，不产出文件。
- `erasableSyntaxOnly`：只用剥离后即为合法 JavaScript 的语法。不用 `enum`、`namespace`、构造函数参数属性；枚举写成 `as const` 对象或字面量联合类型。
- `verbatimModuleSyntax`：只导入类型时必须写 `import type`。剥离逐个文件进行，不知道一个导入是不是只用于类型，没写 `import type` 的类型导入会留在剥离结果里，加载时报错。
- `allowImportingTsExtensions`：允许导入路径写 `.ts`／`.mts`。它只是允许，不强制：只有 `a.ts` 存在时，`./a.js` 和 `./a` 在 TypeScript 里也能解析到它（2026-12-12 实测），浏览器和 Node 却按字面加载，得到 404 或找不到模块。所以导入路径必须与真实文件名完全一致，由 2.7 的检查强制。
- `strict`：`.ts`／`.mts` 文件从转换起就是严格模式。
- `target: "es2022"`、`noUnusedLocals`。过渡期打开 `allowJs`，编辑器关闭 `checkJs`，检查脚本打开它以获得 JS 的名字和导入诊断，再按 2.7 筛选。第 13 批关闭 `allowJs` 并移除 JS 诊断筛选。

各环境分别使用 `tsconfig.<环境>.json`。下表的模块选项依次为 `module` 和 `moduleResolution`，各环境均含 ES2023 标准库。

| 环境 | 模块选项 | 额外类型 | 检查范围 |
| --- | --- | --- | --- |
| `browser` | `esnext` / `bundler` | DOM、DOM.Iterable，`types: []` | 主入口、`app/`、浏览器全局声明、共享模型和接口类型、页面专用模块、首次绘制前的脚本、两个 Lab 和控件对照页入口 |
| `server` | `nodenext` / `nodenext` | Node，无 DOM | 服务端入口和模块、共享模型和接口类型 |
| `worker` | `esnext` / `bundler` | WebWorker，`types: []`，无 DOM | 贴图 Worker 和它使用的液态玻璃几何模块 |
| `tools` | `nodenext` / `nodenext` | Node、DOM、DOM.Iterable | `scripts/` 下的检查、基准、迁移和辅助脚本，包括类型检查脚本本身 |
| `e2e` | `esnext` / `bundler` | Node、DOM、DOM.Iterable 和测试导入的 Playwright 类型 | `e2e/` 下的测试、夹具、辅助文件及根目录的 `playwright.config.ts` |

`@types/node` 固定为与 README 要求的 Node 主版本一致的开发依赖。测试和工具需要在 Node 中操作浏览器对象，允许同时使用两类声明；生产模块仍必须在各自环境下独立通过。Playwright 负责执行测试文件，`check:types` 负责严格检查它们。根目录没有 `"type": "module"`，测试的 `.ts` 在 `nodenext` 下会被当作 CommonJS，与 `verbatimModuleSyntax` 下的 ESM 导入冲突。

### 2.4 模块格式

终态：共享模型、接口类型和服务端都是 ES modules 写的 TypeScript，扩展名 `.mts`，留在原位置；`app/` 用 `.ts`。

- 用 `.mts` 而不是 `.ts`：根目录的 `package.json` 没有 `"type"` 字段，这时 `.ts` 和 `.js` 一样按语法猜测模块类型，导入另一个这样的文件时 Node 会打印 `MODULE_TYPELESS_PACKAGE_JSON` 警告并重新解析；`.mts` 总是 ES 模块，没有警告（2026-12-12 实测）。`app/` 已有 `"type": "module"` 的 `package.json`，所以用 `.ts`。
- 服务端也用 ES modules。Node 能直接运行 `.cts`，但普通 `require()` 的返回值是 `any`。同样的两个文件，`.cts` 加 `require()` 时传错参数、调用不存在的方法都不报错，`.mts` 加 `import` 时全部报出（2026-12-12 实测）。TypeScript 的 `import x = require()` 和 `export =` 需要语法转换，不能直接剥离。
- 共享模型之间用 `import`；`app/` 的模块直接 `import` 它们，不再经 `window.Conlexicon*`；UMD 包装和 `index.html` 里对应的 `<script>` 删除，加载顺序由导入关系决定。
- 过渡期间，CommonJS 服务端文件和检查脚本用显式扩展名加载已转换的模块，如 `require("./lib/tag-model.mts")`。Node 26 同步返回模块命名空间对象，整条依赖链不能使用顶层 `await`。
- 服务端 `.mts` 引用尚未转换的本地 CommonJS 模块时用默认导入，再按需解构。例如 `import apiErrorModule from "./api-error.js"` 后取 `apiErrorModule.apiError`。Node 只能静态识别一部分 CommonJS 写法的具名导出，TypeScript 却都允许具名导入，识别不到时要到加载才失败；默认导入总是得到 `module.exports`。依赖转成 `.mts` 后改用具名导入。
- 启动命令保持 `node server.js`：入口转换时，`server.js` 留作只加载 `server.mts` 的一行，README 和习惯都不变。
- 页面加载方式和例外见 2.10：要在首次绘制前运行的代码仍是经典脚本，但写成 TypeScript；`lib/vendor/` 的第三方库不转换。

共享模型按依赖关系成组转换。浏览器中仍通过全局对象读取某个模型的经典脚本必须和它一起转换，已转成模块的共享模型也只能导入其他共享模块。第 1 批的分组见 2.10。不为转换后的模块再挂一套 `window` 兼容接口。服务端可按依赖顺序逐个转换。

### 2.5 前后端共用的接口类型

API 的请求和响应写成类型，放在只含类型的接口模块里（从 `lib/api-contract.mts` 开始，按领域变大后再拆），服务端生成响应时、前端读取时都引用同一份。

- 接口类型与领域模型、数据库行分开：HTTP 的请求和响应、内部的领域对象、SQLite 的行是三种形状，有时字段相同，但改动的理由不同，放在一起会让一处的改动波及另外两处。
- 接口模块只有 `export type`／`export interface`，两侧都用 `import type` 引用，剥离后什么也不剩，浏览器不必加载它。
- 类型不代替运行时校验：服务端照旧在 HTTP 边界校验请求体（`AGENTS.md`“防御性代码”），类型描述的是校验之后的形状；前端信任服务端的响应，按契约直接使用。

### 2.6 第一次试点：前端与共享模型

转换以下文件，界面和行为不变，浏览器检查不改：

| 文件 | 为什么选它 |
| --- | --- |
| `lib/source-reference-model.js` → `.mts` | 依赖图的叶子，前后端共用：`lib/dictionary-model.js` 在服务端 `require` 它，`app.js` 和编辑页在浏览器读它。验证 CommonJS 端 `require()` `.mts`、浏览器端直接导入和静态文件清单 |
| `lib/query-page-cache.js` → `.mts` | 自成一体的数据结构，只有 `app.js` 和它的检查用；类型参数（缓存的值）是否好写 |
| `app/core/page-registry.js` → `.ts` | 页面描述对象（5.4 的钩子表）成为一个类型，页面可以对照它写 |
| `app/core/overlays.js` → `.ts` | 浮层选项和快捷键规则成为类型；它的 Node 检查改为 `require()` `.ts` |
| `app/pages/tags-page.js` → `.ts` | 一个完整的页面：DOM 引用、事件、`init(shell)` 的能力、API 响应。与 React 试点改写的是同一页，可以对照 |

其余业务文件保留 JavaScript，按需更新引用路径和导入方式。试点时标签页仍经 `window.ConlexiconTags` 读标签模型（它被其他经典脚本读，试点不转），类型由声明文件里的 `interface Window { ConlexiconTags: typeof import("../lib/tag-model.js") }` 给出，参数是 `any`；第 1 批转换标签模型后改为直接导入。

试点定下的写法写在[应用外壳规范](APP_SHELL_SPEC.md) 5.8：DOM 引用、`querySelector()` 的收窄、事件目标、`init(shell)` 的形状、钩子的类型、API 响应，以及允许 `any`、`as` 和 `!` 的地方。

API 响应的写法分两步。第一次试点里 `app/core/api.js` 保持原样：它的 `api()` 不接受类型参数，返回的 JSON 是 `any`，标签页声明所用的响应类型，直接标注在接收结果的变量上（`const saved: TagRegistryChangeResponse = await api(…)`）。这只约束之后的读取，不是长期规范；第二次试点把标签修改的类型移入共用接口模块并检查生成端，全面引入时重新评估带类型参数的 API 客户端，以及请求路径与响应类型之间的对应关系。

试点只能验证 `.ts` 一侧的约束：`app.js` 和其余页面仍是 `.js`，不做类型检查，它们调用试点文件时是否遵守契约不在试点能证明的范围内。为确认类型确实在保护试点的接口，各做一次破坏验证，都要让 `check:types` 失败：

- 标签页读拼错的响应字段（如把 `saved.tagRegistry` 写错）；
- 标签页的描述对象里，钩子名写错或参数类型不符；
- 在标签页里加一处 `appOverlays.open()` 调用，传入不存在的快捷键规则（如 `shortcuts: { app: "pas" }`）：试点里现有的浮层调用方都还是 `.js`；
- 往查询缓存写入与声明类型不符的值。

### 2.7 检查入口

`npm run check:types` 按 2.3 的配置为每个环境各建一个 TypeScript 程序，`check:e2e` 先运行它。每加入一种环境，同批更新根配置引用、检查入口、分层规则和反例。

检查脚本按配置显式列出或匹配的源文件判定归属（2.10）。用独立的源码目录扫描核对覆盖范围，包含根目录、`app/`、`lib/`、`scripts/` 和 `e2e/` 中的自有 `.ts`、`.mts` 和声明文件，排除第三方库、依赖和临时产物。文件漏检或仅被其他项目间接导入时失败。跨环境复用的文件要在每个指定环境通过。公开静态文件清单独立控制浏览器实际能请求的文件。

- `.js` 文件：现在名字检查的全部规则（找不到名字、导入不存在或未使用、语法、编译选项、文件读不进来）。程序打开 `checkJs` 才有这些诊断，其余类型诊断丢弃。服务端还没转换的 `.js` 在第二次试点时纳入这条规则。
- `.ts`／`.mts` 文件：严格模式下的全部诊断。
- 本地模块的 `import` 和重新导出用相对路径，按所在目录解析后与磁盘文件名完全一致，包括扩展名和大小写。服务端、工具和测试可导入 `node:` 内置模块。工具和测试还可导入各自的开发依赖，生产代码不依赖这些包。过渡期的 CommonJS `require()` 仍按 Node 的规则解析，引用 `.mts` 时写全扩展名。
- 保留[应用外壳规范](APP_SHELL_SPEC.md)第 5 节的前端分层。前端和服务端可以引用共享模块，彼此不能互相导入。共享模块只引用共享模块。动态导入和类型表达式中的 `import()` 也要使用相对路径字面量，遵守同样的路径和分层规则。初始化环只检查剥离后仍存在的静态导入和重新导出。
- 保留原有反例，增加 TS 类型错误、`enum`、漏写 `import type`、错误或省略扩展名、大小写不符。分层反例包括前端误导入一个未使用 Node 接口的服务端 `.mts`、共享模型经 `import type` 引用服务端类型，以及共享模型导入 `node:`。第二次试点另验证服务端可以导入 `node:`，但不能使用 `document`。

TypeScript 固定在 6.0.3：检查脚本要用 JavaScript 编译器 API，7.0 只提供不稳定的 API。浏览器和服务端两个程序（前端约 2.5 万行，服务端约 1.15 万行），连同 42 个检查用例整个检查约 7 秒（2.9）。

`node --check` 不认识 TypeScript 语法，`.ts`／`.mts` 的语法由 `check:types` 检查；`AGENTS.md`“检查”一节随之补上这一条。按扩展名找前端源码的检查（`check-app-modules.js` 的文件形态、`check-style-contract.js` 的按钮语义扫描、`check-http-access.js` 的公开资源扫描）同时认 `.ts`／`.mts`。公开资源扫描把 `.mts` 里的相对导入按模块所在目录解析（与 `app/` 相同），`import type` 和 `export type` 不算加载：它们剥离后不存在，只被类型导入引用的文件（如接口模块）也算没人加载，不进公开静态文件清单。`check-http-access.js` 现在要求静态响应与磁盘文件逐字节相同，`.ts`／`.mts` 改为与 `stripTypeScriptTypes` 的结果相同。

### 2.8 第二次试点：标签修改接口前后端贯通

第一次试点验收后进行。选[标签修改接口](API_CONTRACT.md#标签登记表)（`POST /api/dictionaries/:id/tag-registry/changes`）。现有调用链中，路由把请求体交给仓储，直接发送仓储返回的对象：

```text
app/pages/tags-page.ts                     构造请求、读取响应
  → app/core/api.js                        HTTP
    → lib/api-routes.js                    读取请求体、调用仓储、发送 JSON
      → lib/sqlite-dictionary-repository.js  changeTagRegistry() 写库并生成响应
        → lib/tag-registry-change.js        applyTagRegistryChange() 计算新登记表
```

- 在 `lib/api-contract.mts` 按 `op` 区分添加、移动、修改、删除四种请求，声明响应 `{ id, updatedAt, tagRegistry }`，登记表行包含 `entryCount`。标签页在序列化前检查请求对象，接收响应的变量改用共用类型。
- `lib/tag-registry-change.js` 转为 `.mts`，保留对外部输入的运行时校验、业务判断和错误码。原始请求体按 `unknown` 接收，校验后按共用请求类型处理。按 2.4 默认导入仍为 CommonJS 的 `tag-model.js`。
- 从仓储的 `changeTagRegistry()` 抽出两段逻辑到服务端专用的 `lib/tag-registry-update.mts`。写库前，调用 `applyTagRegistryChange()`，计算新登记表和显示名是否改变。写库后，用词典 ID、本次写库使用的时间戳和带计数的登记表行构造响应。生成响应的函数声明具体的参数类型，返回的对象字面量直接按共用响应类型检查，不能用 `any` 或类型断言让检查通过。
- 路由保持原样。仓储继续负责读取词典、提供标签使用次数、写事务、搜索值更新、查询缓存失效和读取带计数的行，保留原有执行顺序。仓储直接返回 TS 函数生成的对象。尚未转换的 JS 仓储传入的值仍由现有接口测试覆盖。
- 加入服务端检查配置和 `@types/node`，其余服务端 `.js` 纳入名字检查。用 Node 实际加载并执行这条调用链，覆盖 CommonJS 和 ES 模块之间的导入。

在真实调用点分别做以下破坏验证，每项都要让 `check:types` 失败：

- 标签页调用 `changeTagRegistry()` 添加标签时漏掉 `partOfSpeech`。
- 服务端构造响应时漏掉 `updatedAt` 或拼错 `tagRegistry`。
- 标签页读取拼错的响应字段。
- `tag-registry-update.mts` 调用 `applyTagRegistryChange()` 时把计数回调换成数字。

### 2.9 试点结果

两次试点的结果写进本计划的这一节：每个文件为类型增加和改动的行数，`any`、`as`、`!` 的数量，类型检查发现的问题，检查耗时，冷启动（`scripts/benchmark-cold-start.js`，与试点前的提交交替各 15 轮），以及服务端进程启动到开始监听的耗时：现有的冷启动从页面导航开始计时，Node 在启动时解析 `.mts` 的成本不在里面，脚本另记这一项。开发者 2026-12-13 据此定全面迁移、不长期共存（2.10）。

#### 第一次试点（2026-12-12）

行数按忽略空白计（两个 `lib/` 文件去掉 UMD 包装后整体少缩进一层）。`as` 不含 `as const`；`querySelector<T>()`、`closest<T>()` 的类型参数也是不经检查的断言，单列。

| 文件 | 行数 | 增／删 | `any` | `as` | `!` | `<T>` 查询 |
| --- | --- | --- | --- | --- | --- | --- |
| `lib/source-reference-model.mts` | 33 → 32 | +16／−17 | 0 | 0 | 0 | 0 |
| `lib/query-page-cache.mts` | 201 → 217 | +50／−34 | 0 | 1 | 1 | 0 |
| `app/core/page-registry.ts` | 18 → 50 | +37／−5 | 0 | 0 | 0 | 0 |
| `app/core/overlays.ts` | 102 → 123 | +33／−12 | 0 | 0 | 0 | 1 |
| `app/pages/tags-page.ts` | 796 → 929 | +265／−132 | 0 | 15 | 20 | 18 |

- 两个模型和两个 core 文件几乎只是加注解。缓存的一个 `as` 在 `load()` 的实现里：没有 `transform` 时由重载保证响应就是缓存的值；一个 `!` 是 `evictOverflow()` 的不变量（还有超出就一定还有条目）。
- 标签页新增的 265 行里约 110 行是类型声明：登记表行、修改请求的联合类型、响应、显示偏好、拖动状态和 `TagsShell`（15 个能力）。断言几乎全部来自 DOM：15 个 `as` 中 9 个把事件目标或焦点元素收窄到 `HTMLElement`／输入框，3 个把 `data-*` 字符串变成联合类型或设置的键，1 个是视图的初始值，1 个是对象字面量的索引，1 个绕过 `context-menu.js` 推断出的类型（见下）；20 个 `!` 中 9 个是标记保证存在的 `closest()` 结果和 `data-*` 值，3 个 `dataTransfer`，3 个按标签找行，3 个拖动状态，2 个当前词典（没有词典时页面的控件不可用）。
- 类型检查发现的问题：`app.js` 取了 `window.ConlexiconSourceReferences` 却从来不用，改成导入后由未使用导入的规则报出，已删除。没有发现行为上的缺陷。
- 发现的限制：TypeScript 文件调用 JavaScript 模块时，参数类型从 JavaScript 代码推断。`showContextMenu(event, label, actions, { returnFocus = null, … } = {})` 的 `returnFocus` 因默认值被推断为只能是 `null`，标签页传入元素就报错，只能写 `as unknown as null`；改 JavaScript 的默认值也不行，参数类型由整体默认值 `{}` 决定。被 TypeScript 页面调用的 core 模块越早转换，这类断言越少。
- 改动的行为：`requiredElement()` 在找不到节点时于 `init()` 抛错，原来要到第一次使用才抛 `TypeError`；其余只是让类型成立的等价写法（如 `input.checked = Boolean(value)`）。浏览器检查不改，137 项通过。
- 破坏验证：在真实文件上各改一处，`check:types` 都失败：`.ts` 的类型错误、`enum`、漏写 `import type`、共享模型导入 `app/`、把 `.ts` 写成 `.js`、省略扩展名、大小写不符、响应字段拼错、钩子名拼错、钩子参数类型不符、`shortcuts: { app: "pas" }`、往缓存写入 `V[]`。
- 检查耗时：`npm run check:types` 约 4.6 秒（28 个模块、29 个反例）。各反例的程序共用编译器自带声明文件的语法树，否则约 11.7 秒。
- 冷启动（无头 Edge 159、1000 条词典、与提交 `9256c56` 交替各 15 轮，两边都是没有 `node_modules` 的副本）：基线中位数 283.8 ms（四分位 274.9–297.8），试点 295.3 ms（274.1–311.0），配对差值中位数 +6.6 ms（−16.5–29.1），在噪声以内。
- 服务端启动到开始监听：基线 168.6 ms（161.2–210.7），试点 218.8 ms（199.2–226.7），配对差值中位数 +22.7 ms（−3.4–61.6）。同一进程首次 `require()` 加载 `.mts` 需 20–60 ms，涉及 Node 类型剥离的初始化，之后每个文件 3–8 ms。试点数据不足以推断全面迁移后的累计加载耗时，后续沿用同一基准测量。
- 干净副本：从工作区复制运行所需的文件（不含 `data/` 和 `node_modules`）到仓库外，冷启动测量就在这份副本里运行 `node server.js`，用临时生成的词典打开到第一张词条卡片，页面没有抛出错误。

#### 第二次试点（2026-12-13）

| 文件 | 行数 | 增／删 | `any` | `as` | `!` |
| --- | --- | --- | --- | --- | --- |
| `lib/api-contract.mts`（新增） | 53 | +53 | 0 | 0 | 0 |
| `lib/tag-registry-change.js` → `.mts` | 110 → 123 | +82／−69 | 0 | 1 | 0 |
| `lib/tag-registry-update.mts`（新增） | 40 | +40 | 0 | 0 | 2 |
| `lib/sqlite-dictionary-repository.js` | — | +13／−17 | — | — | — |
| `app/pages/tags-page.ts` | 954 → 931 | +12／−35 | 0 | 16（不变） | 20（不变） |

- 标签页删掉自己声明的登记表行、修改请求和响应，改为 `import type` 共用接口模块，行数反而减少。服务端的类型只用了 3 处断言：请求体在判断是对象之后按 `Record<string, unknown>` 读取字段；计算显示名是否改变时，修改前后的登记表里一定有这一行（修改找不到它就已经报错）。
- 标签修改模块拆成两步：`parseTagRegistryChange(body: unknown)` 只检查请求体的形状，返回共用请求类型；`applyTagRegistryChange()` 按类型处理业务判断。原来每种操作先查形状、再查业务，拆开后错误码和先后顺序不变，`check-tag-registry.js` 的 9 种非法请求体和全部错误码不改并通过。`lib/tag-registry-update.mts` 的 `planTagRegistryWrite()` 返回新登记表、要改写搜索记录的显示名和是否使查询会话失效，`tagRegistryChangeResponse()` 构造响应；写库用的时间戳是它的参数，仓储照旧在调用前取一次。
- 类型检查发现的问题：没有发现缺陷。`lib/api-error.js` 的 `apiError(message, status, code, details = undefined)` 让 TypeScript 把 `details` 推断为只能是 `undefined`，删除中带 `{ entryCount }` 的调用报错。与第一次试点的 `context-menu.js` 是同一类问题，这里去掉多余的默认值即可，行为和函数的 `length` 都不变。
- 服务端其余 `.js`（`server.js` 和 28 个 `lib/` 文件）纳入名字检查，没有报出任何问题。
- 破坏验证：在真实文件上各改一处，`check:types` 都失败：标签页添加时漏掉 `partOfSpeech`、响应漏掉 `updatedAt`、响应拼错 `tagRegistry`、标签页读取拼错的响应字段、计数回调换成数字（2.8 的四项），以及共用接口模块导入 `node:http`、服务端模块使用 `document`、标签页导入服务端模块。
- 检查耗时：`npm run check:types` 约 6.7 秒（29 个浏览器模块、33 个服务端模块、42 个用例），第一次试点后约 5 秒。服务端程序本身约 2.4 秒；各用例共用 Node 声明文件的语法树，否则约 8 秒。
- 冷启动（与提交 `1e15a14` 交替各 15 轮，两边都是没有 `node_modules` 的副本）：基线中位数 295.9 ms（四分位 278.8–305.0），试点 301.5 ms（274.4–308.4），配对差值中位数 −1.7 ms（−25.4–23.4）。
- 服务端启动到开始监听：基线 197.2 ms（184.3–203.0），试点 192.6 ms（185.4–203.6），配对差值中位数 −5.8 ms（−13.5–−1.8）。启动时多加载两个 `.mts`，没有可见的影响。
- 干净副本：同第一次试点，在副本里运行 `node server.js` 打开到第一张词条卡片，页面没有抛出错误。仓储在启动时 `require()` `tag-registry-update.mts`，后者导入 `tag-registry-change.mts`，再默认导入 CommonJS 的 `api-error.js` 和 `tag-model.js`，整条链在启动时就加载；`check-tag-registry.js` 实际执行了它。

### 2.10 全面迁移

开发者 2026-12-13 定：仓库自有的代码全部改用 TypeScript，不长期共存；检查脚本（`scripts/`）和浏览器测试（`e2e/`）也转换；液态玻璃 Lab、层叠亚克力 Lab 和控件对照页改为只经本地服务打开，不再支持从 `file://` 打开。

还要转换的约 6.6 万行：前端约 2.4 万行（其中 `app.js` 约 8600 行），`lib/` 的共享模型约 4900 行、只在浏览器用的约 2900 行，服务端约 1.14 万行（其中仓储约 5000 行），页面里的内联脚本约 2450 行，检查脚本约 1.7 万行，浏览器测试约 3800 行。

#### 终点

- 仓库自有的 JavaScript 只剩 `server.js` 一行入口（2.4，保留启动命令）。`lib/vendor/` 的第三方库照旧。
- 前端入口 `app.js` 改为 `app.ts`。页面里的内联脚本移进文件：`index.html` 首次绘制前的主题与皮肤恢复移进根目录的 `boot.ts`；两个 Lab 和控件对照页的脚本移进与页面同名的 `.ts` 模块。
- 自有代码中只有 `lib/layered-acrylic.ts` 和 `boot.ts` 以经典脚本在首次绘制前执行，按此顺序加载。两者不含模块导入或导出，静态服务剥离类型后返回 JavaScript，页面用普通 `<script>` 加载。滤镜工厂经 `window.ConlexiconAcrylic` 交给 `boot.ts` 和 Lab，这是唯一留下的 `window.Conlexicon*`，与第三方库的 `markdownit` 一起声明在 `scripts/browser-globals.d.ts`。
- `lib/` 其余自有模块使用 `.mts`，去掉 UMD 包装。液态玻璃的贴图 Worker 改为模块 Worker（`new Worker(url, { type: "module" })`），直接导入几何模块。
- 检查脚本是 `.mts`，浏览器测试和 Playwright 配置是 `.ts`（Playwright 自己转换测试文件里的 TypeScript）。
- 全部业务 API 都有请求和响应类型。常规请求、下载和退出补发共用接口契约（见下）。
- 配置关闭 `allowJs`，检查脚本删掉只针对 JavaScript 的名字规则。

#### 生产模块的归属

逐个读取浏览器和 Worker 配置的 `files` 清单，并与服务端配置的根文件集合核对。以下规则适用于 `lib/` 自有模块。工具和测试可引用被测模块，生产代码不能反向引用工具和测试。

| 归属 | 检查环境 | 依赖限制 |
| --- | --- | --- |
| 前后端共享模型、接口类型 | `browser` 和 `server` | 只引用其他共享模块。接口类型只用 `import type` 引用，不进入公开清单 |
| 页面专用模块 | 仅 `browser` | 可用 DOM，可引用共享模型、其他页面专用模块和几何模块 |
| 液态玻璃几何模块 | `browser` 和 `worker` | 页面、引擎和 Worker 共用，不能依赖页面 DOM 或 Worker 专属全局对象 |
| 贴图 Worker 入口 | 仅 `worker` | 经模块 Worker URL 启动，直接导入几何模块，不能导入页面代码 |
| 服务端专用模块 | 仅 `server` | 可引用服务端和共享模块，不能引用页面或 Worker 模块 |

浏览器和 Worker 清单都没有列出的 `lib/*.mts` 默认归入服务端。服务端配置明确排除页面和 Worker 专用文件以及几何模块。检查脚本读取各 HTML 页的 `<script>` 标签，核对入口、加载顺序和模块格式。经典脚本不能含模块导入或导出。

#### 接口类型和调用顺序

`lib/api-contract.mts` 只导出类型。`ApiEndpoints` 用 HTTP 方法和路径模式作键，描述查询参数、请求体和成功响应。路径参数从键里的 `:name` 推出，客户端统一编码，避免调用方重复编码。

```ts
export interface ApiEndpoints {
  "POST /api/dictionaries/:id/tag-registry/changes": {
    body: TagRegistryChange;
    response: TagRegistryChangeResponse;
  };
  // …
}
```

- **6A 前端客户端**。在 `app/core/api.ts` 增加 `request(endpoint, { params, query, body, keepalive })`。从端点键推断必填参数、允许的字段和返回值。先迁移已用 TS 的标签页，包括标签修改和显示偏好保存。保留 `api(path, options)` 供其余 JS 调用方使用，两种入口复用发送和错误处理逻辑。
- **6B 服务端**。按领域补齐接口表。沿用现有路由匹配和分派顺序，在校验请求和实际生成成功响应的位置引用对应端点的类型。外部输入先按 `unknown` 接收，保留运行时校验、请求体大小限制、状态码、响应头、错误码和校验顺序。不能仅在 `sendJson()` 转发处断言响应类型。
- **第 8～10 批**。部件、页面和壳层转成 TS 时同步迁移各自的调用点。每批核对必填路径参数、查询参数、请求体和响应字段。第 13 批确认没有旧调用后删除 `api()`。试点结束时 58 处 `api()` 调用中有 56 处仍在 JS 中，提前改写这些调用时名字检查无法发现传错参数或读错响应字段。

[接口契约](API_CONTRACT.md)中的导入、导出、整组 ExPex 和退出补发都使用 JSON。接口表记录它们的 JSON 形状，发送方式按现有行为区分：

| 操作 | 保留的行为 |
| --- | --- |
| 导入、整组 ExPex | 经 `request()` 调用。导入保留覆盖、重新生成 ID 和 profile 参数及导入大小上限。ExPex 保留必填但允许空串的 `group`，返回文本和计数对象 |
| 导出下载 | 用同一契约构造下载 URL，保留浏览器导航下载和服务端 `Content-Disposition` |
| 退出补发 | 文档和已有语料合并成 `POST /api/dictionaries/:id/autosave` 请求，保留 `sendBeacon` 和不可用或拒收时的 `fetch` 回退 |
| 首次创建语料 | 仍走 `POST /api/dictionaries/:id/corpus/items`。开启语料自动保存且实际发送的 JSON 不超过 64 KiB 时启用 `keepalive`，退出时复用在途请求，避免重复创建 |

第 6 批实施前单独复评接口表和路由方案。类型表在运行时被擦除，默认保留现有路由。若要引入运行时登记表，先说明如何检查漏登记、重复登记和方法与路径的对应关系，再对照现有匹配优先级、路径解码、未匹配请求、请求上限和错误响应验证等价性。

#### 页面注册表

第 9 批保留每个页面的字面量 `id` 及具体的 `init`、`commands` 签名，用 `satisfies` 核对公共钩子。第 10 批由壳层的 `PAGES` 推导 ID 到描述对象的映射，`appPages.get("tags")` 保留标签页实际的初始化参数和命令类型。按当前视图查询、遍历全部页面时仍使用公共钩子，保留登记顺序和重复 ID 检查。core 不反向导入页面，壳层不靠 `any`、宽泛的命令字典或调用处的类型断言绕过检查。

#### 批次

优先转换被调用的模块，调用方在自身接受严格检查时切换接口。6A 和 6B 同属第 6 批，分别验证。

| 批次 | 内容 | 约行数 | 要点 |
| --- | --- | --- | --- |
| 1 | 共享模型 | 4900 | `search-normalization`、`tag`、`orthography`、`gloss`、`ipa`、`entity-id`、`morphology`、`entry-search`、`entry-query`、`dictionary-data`、`morphology-draft` 这 11 个模型成组转换。`etymology-graph`、`exit-autosave` 独立转换：前者只有服务端使用，转换后归入服务端，不再公开；后者只声明注入的 `navigator.sendBeacon`（可选）和 `fetch` 能力。同步替换 HTML 和全局引用，更新前后端导入及共享清单 |
| 2 | 浏览器专用模块、Worker、首次绘制脚本、两个 Lab 和控件对照页 | 5350 | 转换列表导航条、词根组布局、词条工具栏菜单和排序控件、液态玻璃几何和引擎。加入 Worker 配置，按上文迁移入口。三个辅助页只经本地服务打开，删除液态玻璃 Lab 的 `file://` 提示和停用分支，更新 README 和液态玻璃规范 |
| 3 | 服务端底层与模型：错误、HTTP 工具、静态服务、游标与各级缓存、分析、质量、形态的查询与校验模型 | 3300 | 由底层往上逐个转 |
| 4 | 服务端服务与转换：分析、质量、语料质量服务，`dictionary-model`，旧格式迁移与转换服务 | 2300 | 旧格式转换的输入按 `unknown` 接收，校验后成为领域类型 |
| 5 | 仓储 `sqlite-dictionary-repository` | 5000 | 数据库行、领域对象和 DTO 各有类型 |
| 6 | 接口类型、客户端和服务端入口 | 1500 | 6A 接入带类型的客户端和标签页。6B 按领域检查服务端契约，转换 `api-routes.mts`、`http-server.mts`、`server.mts`，`server.js` 保留一行入口 |
| 7 | 前端 core：i18n、DOM 工具、对话框、右键菜单 | 2000 | 右键菜单转换后去掉标签页里的 `as unknown as null` |
| 8 | 部件（7 个） | 3500 | 随部件转换迁移其 API 调用 |
| 9 | 页面（其余 10 个） | 9600 | 分次提交，逐页迁移 API 调用，保留具体页面类型 |
| 10 | `app.ts` | 8600 | 迁移壳层请求，按页面 ID 检查 `init(shell)` 和 `commands`，更新入口和页面登记检查 |
| 11 | 检查、基准、迁移和辅助脚本 | 17000 | 加入工具配置。`check-all.mts` 收集 `check-*.mts`，开发依赖专用的 `scripts/typecheck.mts` 单独运行。同步所有命令和脚本入口，确保 `check-all` 仍无需安装 npm 依赖 |
| 12 | 浏览器测试和 Playwright 配置 | 3800 | 加入 E2E 配置，夹具、测试、配置都接入严格检查并由 Playwright 实际执行 |
| 13 | 收尾 | — | 删除旧 `api()`、JS 名字规则和过渡说明，关闭 `allowJs`。将一行 `server.js` 移出 TS 工程的根文件列表，启动测试继续覆盖它。同步 `AGENTS.md`、README 和各规范 |

#### 每一批的规则

- 维持界面、交互、数据和接口契约，两个 Lab 和控件对照页的打开方式按第 2 批调整。浏览器测试保留行为断言，Node 检查保留业务断言和覆盖范围。依赖模块格式、加载方式或源码形态的检查随对应实现改写，同批用反例确认原有保护仍然有效。
- 第 1 批把 `check-dictionary-data-model.js` 的经典脚本顺序检查换成真实模块加载检查，保留无 `crypto.randomUUID()`、只有 `getRandomValues()` 的局域网环境测试，覆盖词典和形态草稿 ID。
- 第 2 批让 `check-app-modules`、`check-style-contract` 和 `check-http-access` 检查新的入口、模块依赖和公开资源。Lab 和控件对照页的隔离检查要覆盖外移后的脚本，验证误用产品 API 或持久化存储会被发现。第 10 批更新页面登记和选择控件键盘检查，避免把带类型的源码切片直接交给 JS 虚拟机。
- 转换中发现的缺陷不在转换的提交里修：当场记入[审计清单](AUDIT_OPEN_ISSUES.md)，或另做一个提交并写进 `CHANGELOG.md`。为让类型成立而做的等价改写照常写进转换的提交；改变了行为的（如试点里 `requiredElement()` 提前到启动时报错）在 `CHANGELOG.md` 逐项写明。
- 每批提交前运行 `npm run check:types`、`node scripts/check-all.js`（第 11 批起用 `node scripts/check-all.mts`）、`npm run check:e2e` 和 `git diff --check`。第 1、2、6、10 批之后与全面迁移开始前的同一提交对比冷启动和服务端启动（2.9 的做法），持续、明显的变慢先调查。分批验收条件见第 5 节。
- 写法沿用[应用外壳规范](APP_SHELL_SPEC.md) 5.8；出现新的通用写法时补进去。TypeScript 必须调用还没转换的 JavaScript、推断出的类型又不对时，优先在 JavaScript 一侧做不改变行为的修正（如去掉多余的默认值），否则在调用点断言并写明原因，被调用方转换后删除。
- 一批进行中，它的文件不做功能改动和修复；其他工具的工作排在批次之间。另一个工具审查每一批的提交，核对没有未声明的行为变化。

## 3. 设计取舍

- **开发时按请求剥离类型**。源码可以直接运行，行列号保持不变，代价是静态服务要调用 Node 的剥离 API 并管理缓存。发布前构建可以把打包和转换留在发布环境，用户拿到的文件无需安装开发依赖，生成物也无需提交到源码仓库。等有分发需求时再引入。Node 的类型剥离 API 发生不兼容变化时，优先适配新版 API；原生能力不再满足运行要求时，改用独立的类型剥离工具或引入构建步骤。业务模块保持标准 ES modules 和可擦除语法，不依赖具体的转换工具。
- **只用可擦除语法**：这是剥离的前提，也让 TypeScript 文件去掉类型就是原来的 JavaScript，读写习惯不变，将来换成构建也不受限。
- **`.mts` 原地转换，不移目录、不给根目录设 `"type": "module"`**：移进带 `package.json` 的子目录也能避免警告，但要搬动文件、改全部路径和规范里的文件名；根目录设 `"type": "module"` 会把还没转换的 CommonJS 文件一起变成模块，只能一次全部转换。`.mts` 只改扩展名，可以逐个推进。
- **服务端改 ES modules，不用 `.cts`**：`.cts` 只换扩展名、保留 `require()`，改动最小，但跨文件全是 `any`，失去这次迁移最主要的收益（2.4）。
- **服务端纳入目标**：服务端的复杂度大多在数据结构和转换上，这正是类型擅长的；它的错误还会落到持久化的数据上。只转前端会留下从数据库到界面这条数据流上最大的盲区。
- **接口类型单独成模块**：见 2.5。放进共享模型会把 HTTP 的形状和领域对象绑在一起；放在前端或服务端任一侧，另一侧又只能抄一份。
- **共享模型去掉 `window.Conlexicon*`，不设临时兼容层**：转成模块后经典脚本那套全局名字没有意义，留着就要维持两种引用方式。代价是彼此依赖的模型只能成组转换（2.4）。
- **一个检查入口，按运行环境分项目**。脚本按文件类型筛选诊断，并从语法树检查依赖方向、环和实际导入路径。Worker 的 `self.postMessage()` 可以直接传转移列表，页面的 `window.postMessage()` 使用不同签名。分开检查还能发现 Worker 误用 `document`。工具和测试的环境不扩宽生产模块的全局类型。
- **TypeScript 6.0.3，不用 7.0**：一个包同时提供编译器 API 和命令行；7.0 更快，但 API 不稳定，现在的规模也用不到。7.0 的 API 稳定后再换。
- **`.ts`／`.mts` 从一开始就严格**：非严格模式下隐式 `any` 会从新写的类型代码里扩散；严格模式的代价只落在被转换的文件上，试点会测出有多大。
- **贯通试点在仓储生成响应的位置检查契约**。路由只转发结果，给转发的值标注类型可能漏掉对象生成时的错误。抽出变更计算和响应构造可以检查真实的跨模块调用，同时把数据库操作保留在现有仓储中。
- **全部迁移，不长期共存**（2026-12-13 开发者决定）：只迁收益最明确的接口和服务端、页面留作 JavaScript，转换的工作量少，但要永久维护两套写法和两套检查规则，TypeScript 调用 JavaScript 处的错误推断也一直在。转换由工具完成，一次性的工作量不是主要成本。类型抓不到审计发现最多的时序和口径一致性问题（2.9 之后的 A43–A57 没有一条能被类型发现），那些仍靠浏览器时序测试和契约测试。
- **接口类型和运行时路由分开**。共用端点类型能约束请求构造、响应生成和读取。保留现有路由可以单独验证这些类型，同时减少匹配顺序、错误响应和请求上限发生变化的风险。客户端在调用方转成 TS 时接入，旧入口只保留到全部调用方迁完。
- **首次绘制前的代码仍是经典脚本**：模块脚本延迟执行，改成模块后主题、皮肤和层叠亚克力的滤镜不能保证在首次绘制前生效，可能闪烁。经典脚本照样可以写成 TypeScript，只是不能 `import`。
- **Lab 和控件对照页只经本地服务打开**：`file://` 下没有剥离类型的服务。为它们单独加构建步骤会违反 2.1；README 本来写的就是本地服务的地址。
- **保留一行的 `server.js`**：启动命令、README 和开发者的习惯不变；它只加载 `server.mts`，没有逻辑。
- **不维护 Electron 外壳**：它被 Git 忽略、不再维护，自带的 Node 20 不能运行 `.mts`，也没有 `stripTypeScriptTypes`。

## 4. 待定事项

暂无。

## 5. 验收

第一次试点：

1. 2.6 表中的五个文件已转换，`index.html` 不再加载 `lib/source-reference-model.js` 和 `lib/query-page-cache.js`，静态文件清单、公开资源扫描和 `.ts`／`.mts` 的 `Content-Type` 同步。
2. `npm run check:types` 通过，反例全部报出；在真实文件上破坏验证各一次，都让它失败：`.ts` 里的类型错误、`enum`、没写 `import type` 的类型导入、`.mts` 导入 `app/` 的文件、把 `.ts` 写成 `.js` 的导入、省略扩展名的导入，以及 2.6 的四项接口破坏。
3. 静态服务由 `check-http-access.js` 检查：`GET` 返回剥离结果、行数与源文件相同；`HEAD` 返回同样的 `Content-Length`，没有响应体；修改文件后返回新的剥离结果；不支持的语法返回 500，改好后不重启服务即恢复。
4. 在仓库外建无 `node_modules` 的临时副本。提交前从当前工作区复制运行所需文件，包含本次新增和修改的文件，排除 `data/` 和开发依赖。仅当待测实现已提交时才可用 `git archive` 导出对应提交。将 `CONLEXICON_DATA_DIR` 指向独立的临时测试词典目录，按本地服务规则运行 `node server.js`，打开应用直到词条列表出现且无报错。
5. `node scripts/check-all.js` 和 `npm run check:e2e` 通过，浏览器测试不改。
6. 2.9 的结果写好，冷启动和服务端启动耗时都报告中位数、四分位区间和配对差值；持续、明显的变慢先调查。
7. 文档：[应用外壳规范](APP_SHELL_SPEC.md)第 5 节写上 2.1～2.3、2.7 的现行设计和试点定下的写法，[接口契约](API_CONTRACT.md)的静态资源一节、README 的运行要求和检查说明、`AGENTS.md` 的检查规则同步。

第二次试点：

1. 标签页和服务端使用 `lib/api-contract.mts` 中同一份请求、响应类型。`tag-registry-update.mts` 调用 `tag-registry-change.mts`，仓储返回前者构造的响应。接口类型和服务端专用模块均不进入公开静态文件清单。
2. 2.8 的四项破坏验证都让 `check:types` 失败，2.7 的服务端及分层反例按预期报出。共享模块在两套环境配置下通过，服务端其余 `.js` 的名字检查通过。
3. 接口的行为不变：[接口契约](API_CONTRACT.md)中标签修改接口的请求、响应和错误码不改，相关的 Node 检查和浏览器检查不改并通过；干净副本启动和 2.9 的测量重做一次。
4. [后端规范](SQLITE_BACKEND_SPEC.md)和[接口契约](API_CONTRACT.md)写上接口类型模块和服务端模块格式的现行设计。

全面迁移：

1. 第 1 批验证共享模型分组和局域网 ID 生成。第 2 批在浏览器检查首次绘制的主题和皮肤、两个 Lab 和控件对照页。用实际贴图请求验证模块 Worker 成功返回结果，再单独验证 Worker 失败时主线程回退。页面正常显示不能单独证明 Worker 在工作。
2. 第 6 批对照[接口契约](API_CONTRACT.md)核对端点表。6A 在标签页漏写路径参数、传错请求体、读取错误响应字段时各让 `check:types` 失败。6B 在服务端生成响应的位置漏掉必填字段时也应失败。接口测试覆盖路径解码、未匹配的方法和路径、请求体上限、状态码、错误码和下载头。
3. 第 8～10 批逐批验证已迁移的调用点。保留导入与下载、整组 ExPex、退出补发和首次创建语料期间的时序测试。第 10 批确认 `appPages.get("tags").commands.open(["noun"])` 通过，漏传 `init` 的必需能力、向 `open` 传数字、调用该页没有的 `openItem` 都应失败。
4. 第 13 批核对全部业务 API 都有共用类型。常规调用经 `request()`，下载和退出补发保留受契约约束的专用入口。检查脚本、浏览器测试和 Playwright 配置均接受严格检查。分别验证 Worker 使用 `document`、测试传错参数、遗漏一个自有 TS 文件时 `check:types` 失败。
5. 2.10 的终点全部达到。仓库自有的 JavaScript 只剩 `server.js`，`window.Conlexicon*` 只剩 `ConlexiconAcrylic`，自有经典脚本只剩 `boot.ts` 和 `lib/layered-acrylic.ts`。五套环境均关闭 `allowJs`，共享模块在指定环境各自通过。每批独立验证和提交，业务及行为断言的保护范围保持不变。
6. 迁移结束时与全面迁移开始前的提交对比冷启动和服务端启动。按第一次试点的做法在干净副本启动，并在无 `node_modules` 环境运行 `node scripts/check-all.mts`。两个 Lab 和控件对照页经本地服务打开正常。
7. [应用外壳规范](APP_SHELL_SPEC.md)、[后端规范](SQLITE_BACKEND_SPEC.md)、[接口契约](API_CONTRACT.md)、README 和 `AGENTS.md` 写的是迁移后的现行设计，删掉过渡期的说明；本计划随后删除。
