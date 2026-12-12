# 前端改用 TypeScript 计划

状态：已复评，待实施试点（Claude 实装）。本计划只定工具链、`lib/` 的模块格式和一次试点；全面引入的范围和节奏在试点结果出来后由开发者决定，再写进本计划。开发者 2026-12-12 定先 ES modules、再 TypeScript，JSDoc 加 `checkJs` 不作为长期方案；`app/` 和 `app.js` 已是 ES modules（[应用外壳规范](APP_SHELL_SPEC.md)第 5 节）。

## 1. 问题

- `app/` 的模块之间、页面和壳层之间的接口（页面描述对象、`init(shell)` 传入的能力、浮层的选项、API 的请求和响应）只写在注释和规范里。`npm run check:names` 只查名字和导入，传错参数、拼错属性、漏处理 `null` 都要等浏览器检查或日常使用才暴露。
- 按 TypeScript 检查现有的 `app/` 和 `app.js`（`checkJs`，2026-12-12 实测），非严格模式 358 条诊断，其中 320 条是属性不存在：`const dom = {}` 之后逐个赋值、`querySelector()` 返回的 `Element`、`window.Conlexicon*`。严格模式 4874 条，大部分是隐式 `any`。这些不全是缺陷，但说明现在没有任何地方写下这些类型。
- `lib/` 的共享模型是 UMD：Node 中 `require()` 互相引用，浏览器中经 `window.Conlexicon*` 互相引用，两套依赖写法要保持一致；浏览器里的加载顺序靠 `index.html` 的脚本顺序。

## 2. 方案

### 2.1 浏览器运行 TypeScript：服务端剥离类型

浏览器只认 JavaScript。不引入构建：本地服务在返回 `.ts`／`.mts` 文件时用 Node 自带的 `module.stripTypeScriptTypes(source, { mode: "strip" })` 去掉类型，以 `text/javascript` 返回。`strip` 模式把类型替换成等长的空白，行号和列号与源文件一致，浏览器控制台的报错位置和开发者工具里看到的代码都对得上源文件，不需要 source map。

- 剥离结果按文件路径缓存，文件的修改时间或大小变化时重新剥离。剥离 `app.js` 大小的文件（31 万字符）约 14 ms（2026-12-12 实测），全部前端文件第一次请求合计在百毫秒以内。
- 剥离只认可擦除的语法（2.2）。剥离失败（不支持的语法）时返回 500 并带上 Node 的错误信息，模块加载失败，浏览器检查会因此失败；失败的结果不缓存，改好文件后下一次请求即恢复，不用重启服务。
- `HEAD` 返回剥离结果的 `Content-Length`，不带响应体，与其他静态文件一致。[接口契约](API_CONTRACT.md)的静态资源一节写明：`.ts`／`.mts` 以 `text/javascript` 返回剥离后的内容，不是磁盘上的原文。
- 运行仍然不需要 `npm install`：剥离用的是 Node 自带的能力，TypeScript 包只用于检查。
- Node 26 运行 `.ts`／`.mts` 不需要任何参数，但 `stripTypeScriptTypes` 仍标为实验性：每个服务进程第一次调用时在服务端控制台打印一行 `ExperimentalWarning: stripTypeScriptTypes is an experimental feature`。这一行保留（2026-12-12 开发者决定）：Node 不能在运行中只关掉这一条，启动时加 `--disable-warning=ExperimentalWarning` 会把以后其他实验性功能的警告也一起关掉。
- 运行要求随之变为能直接运行 TypeScript 的 Node，README 写明版本。不另加版本检查：`server.js` 启动时经 `lib/dictionary-model.js` 加载共享模型的 `.mts`，不支持的 Node 在启动时就失败，不会等到请求时。

### 2.2 语法与编译选项

根目录新增 `tsconfig.json`，编辑器和检查脚本读同一份配置（检查脚本只改 `checkJs` 一项，见下）：

- `noEmit`：TypeScript 只做检查，不产出文件。
- `erasableSyntaxOnly`：只用剥离后即为合法 JavaScript 的语法。不用 `enum`、`namespace`、构造函数参数属性；枚举写成 `as const` 对象或字面量联合类型。
- `verbatimModuleSyntax`：只导入类型时必须写 `import type`。剥离逐个文件进行，不知道一个导入是不是只用于类型，没写 `import type` 的类型导入会留在剥离结果里，浏览器加载时报错。
- `allowImportingTsExtensions`：允许导入路径写 `.ts`／`.mts`。它只是允许，不强制：只有 `a.ts` 存在时，`./a.js` 和 `./a` 在 TypeScript 里也能解析到它（2026-12-12 实测），浏览器却按字面请求，得到 404。所以导入路径必须与真实文件名完全一致，由 2.4 的检查强制。
- `strict`：`.ts` 文件从转换起就是严格模式。
- `allowJs`、`noUnusedLocals`；`checkJs` 在 `tsconfig.json` 里关闭，编辑器不为现有 `.js` 文件显示上千条类型诊断。检查脚本把 `checkJs` 改为打开：关闭时 TypeScript 对 `.js` 文件一条语义诊断都不产生，找不到名字、导入的模块或名字不存在、导入未使用都会漏掉（2026-12-12 实测）。脚本再按扩展名筛选，`.js` 只报名字和导入。这是编辑器与检查唯一不同的地方。
- `module: "esnext"`、`moduleResolution: "bundler"`、`target: "es2022"`、`lib: ["es2023", "dom", "dom.iterable"]`、`types: []`：与现在的名字检查相同；共享模型不依赖 Node 的类型。

### 2.3 `lib/` 的模块格式

终态：浏览器用到的 `lib/` 模型改为 ES modules 写的 TypeScript，扩展名 `.mts`，留在原位置。

- 模型之间用 `import`；`app/` 的模块直接 `import` 它们，不再经 `window.Conlexicon*`；UMD 包装和 `index.html` 里对应的 `<script>` 删除，加载顺序由导入关系决定。
- 服务端和检查脚本仍是 CommonJS，改为 `require("./lib/tag-model.mts")`：Node 26 能同步 `require()` ES 模块，扩展名必须写出（Node 不会为 `require("./tag-model")` 去找 `.mts`）。拿到的是模块命名空间对象，`const { fn } = require(…)` 和 `model.fn` 的用法都不变。
- 用 `.mts` 而不是 `.ts`：`lib/` 里还有约 30 个服务端的 CommonJS 文件，根目录的 `package.json` 没有 `"type"` 字段。这时 `.ts` 和 `.js` 一样按语法猜测模块类型，导入另一个这样的文件时 Node 会打印 `MODULE_TYPELESS_PACKAGE_JSON` 警告并重新解析；`.mts` 总是 ES 模块，没有警告（2026-12-12 实测）。`app/` 已有 `"type": "module"` 的 `package.json`，所以用 `.ts`。
- 仍为经典脚本、不在本计划内转换的：`layered-acrylic.js`（要在首次绘制前运行，模块做不到）、液态玻璃的几何与引擎（Lab 可以从 `file://` 打开，那里没有服务端剥离；贴图 Worker 用 `importScripts()` 读几何）、`lib/vendor/` 的第三方库。只在浏览器用、也不在 Node 中测试的 `entry-toolbar-menus.js`、`entry-sort-control.js`（控件对照页也加载）随全面引入一起定。
- 服务端的 CommonJS 文件不在本计划内：它们可以照常 `require()` 转换后的模型，类型检查以后另议。

转换顺序受两头制约：浏览器里经典脚本没法 `import` 模块，所以一个模型转换时，读它的经典脚本也要一起转换；`.mts` 又只能导入 `.mts`，所以它依赖的模型也要已经转换。没有被其他 `lib/` 经典脚本读的独立模型可以逐个转换；彼此依赖的模型要按依赖关系成组转换，例如 `dictionary-data-model` → `entry-search-model` → `morphology-model` → `tag-model` → `search-normalization-model` 这一串（箭头指向被依赖的一方），其中任何一个转换都会牵动上下游。不为此设计临时的兼容层（例如转换后的模块再挂回 `window`）；成组转换的范围和工作量在全面引入前重新评估。试点选的两个模型都没有这种牵连。

### 2.4 检查入口

`scripts/check-names.mjs` 改名为 `scripts/check-types.mjs`，`npm run check:names` 改为 `npm run check:types`，`check:e2e` 先运行它。仍是一个 TypeScript 程序，读 `tsconfig.json`，覆盖 `app.js`、`app/` 和 `lib/` 的 `.mts`：

- `.js` 文件：现在名字检查的全部规则（找不到名字、导入不存在或未使用、语法、编译选项、文件读不进来）。程序打开 `checkJs` 才有这些诊断，其余类型诊断丢弃。
- `.ts`／`.mts` 文件：严格模式下的全部诊断。
- 全部文件：每条导入和重新导出的路径是相对路径，按所在文件的目录拼出后，与磁盘上的一个文件名完全一致，包括扩展名和大小写。依赖图用这个路径建立，所以写错扩展名的导入不会让环漏检。
- 全部文件：分层方向和循环依赖。`lib/` 的 `.mts` 只能导入 `lib/` 的 `.mts`；`app/` 可以导入它们。分层方向对 `import type` 也适用；环只看运行时的导入，`import type` 剥离后不存在，不会造成初始化顺序问题。
- 反例增加：`.ts` 里的类型错误、`enum`、没写 `import type` 的类型导入、把 `.ts` 写成 `.js` 的导入、省略扩展名的导入、大小写不符的导入，都要报出。

TypeScript 固定在 6.0.3：检查脚本要用 JavaScript 编译器 API，7.0 只提供不稳定的 API。全部前端现在约 2.5 万行，按 `checkJs` 整体检查约 3 秒，单线程的 6.0 足够。

`node --check` 不认识 TypeScript 语法，`.ts`／`.mts` 的语法由 `check:types` 检查；`AGENTS.md`“检查”一节随之补上这一条。按扩展名找前端源码的检查（`check-app-modules.js` 的文件形态、`check-style-contract.js` 的按钮语义扫描、`check-http-access.js` 的公开资源扫描）同时认 `.ts`／`.mts`。公开资源扫描把 `.mts` 里的相对导入按模块所在目录解析（与 `app/` 相同），`import type` 和 `export type` 不算加载：它们剥离后不存在，只被类型导入引用的文件也算没人加载。`check-http-access.js` 现在要求静态响应与磁盘文件逐字节相同，`.ts`／`.mts` 改为与 `stripTypeScriptTypes` 的结果相同。

### 2.5 试点

转换以下文件，界面和行为不变，浏览器检查不改：

| 文件 | 为什么选它 |
| --- | --- |
| `lib/source-reference-model.js` → `.mts` | 依赖图的叶子，前后端共用：`lib/dictionary-model.js` 在服务端 `require` 它，`app.js` 和编辑页在浏览器读它。验证 CommonJS 端 `require()` `.mts`、浏览器端直接导入和静态文件清单 |
| `lib/query-page-cache.js` → `.mts` | 自成一体的数据结构，只有 `app.js` 和它的检查用；类型参数（缓存的值）是否好写 |
| `app/core/page-registry.js` → `.ts` | 页面描述对象（5.4 的钩子表）成为一个类型，页面可以对照它写 |
| `app/core/overlays.js` → `.ts` | 浮层选项和快捷键规则成为类型；它的 Node 检查改为 `require()` `.ts` |
| `app/pages/tags-page.js` → `.ts` | 一个完整的页面：DOM 引用、事件、`init(shell)` 的能力、API 响应。与 React 试点改写的是同一页，可以对照 |

其余文件不变：`.js` 模块可以导入 `.ts`／`.mts`，反过来也可以，导入时类型从 JavaScript 推断。标签页仍经 `window.ConlexiconTags` 读标签模型（它被其他经典脚本读，试点不转），类型由声明文件里的 `interface Window { ConlexiconTags: typeof import("../lib/tag-model.js") }` 给出：TypeScript 能从 UMD 工厂推断出导出的形状，参数是 `any`。

试点同时定下几条写法，验收后写进[应用外壳规范](APP_SHELL_SPEC.md)：

- 页面和部件的 DOM 引用（现在是 `const dom = {}` 后逐个赋值）怎样声明类型。
- `querySelector()` 的结果怎样收窄到具体元素：泛型参数、`instanceof` 还是断言，以及找不到节点时是否抛错。
- `init(shell)` 的能力：每个页面在自己的文件里声明需要的 `shell` 形状，还是集中声明。
- API 响应的类型：`api()` 现在返回 `any`，严格模式的调用方访问拼错的响应字段也能通过检查。试点要让标签页用到的响应有类型（`api()` 加类型参数、不校验、信任服务端契约，或者在边界校验），并由下面的破坏验证确认。
- 允许 `any`、`as` 和非空断言 `!` 的地方。

试点只能验证 `.ts` 一侧的约束：`app.js` 和其余页面仍是 `.js`，不做类型检查，它们调用试点文件时是否遵守契约不在试点能证明的范围内。为确认类型确实在保护试点的接口，各做一次破坏验证，都要让 `check:types` 失败：

- 标签页读拼错的响应字段（如把 `saved.tagRegistry` 写错）；
- 标签页的描述对象里，钩子名写错或参数类型不符；
- 在标签页里加一处 `appOverlays.open()` 调用，传入不存在的快捷键规则（如 `shortcuts: { app: "pas" }`）：试点里现有的浮层调用方都还是 `.js`；
- 往查询缓存写入与声明类型不符的值。

试点结果写进本计划的“试点结果”一节：每个文件为类型增加和改动的行数，`any`、`as`、`!` 的数量，类型检查发现的问题，检查耗时，冷启动（`scripts/benchmark-cold-start.js`，与试点前的提交交替各 15 轮），以及服务端进程启动到开始监听的耗时：现有的冷启动从页面导航开始计时，Node 在启动时解析 `.mts` 的成本不在里面，脚本另记这一项。开发者据此决定全面引入的范围、顺序和是否保留 `.js` 文件长期共存。

## 3. 设计取舍

- **服务端剥离类型，不构建**：构建（`tsc` 或 esbuild 产出 JavaScript）要么让运行依赖 `npm install`，要么把生成的文件提交进仓库；还要 source map 才能在开发者工具里对上源文件。服务端剥离不产出文件，行列号不变，代价是静态服务多一项职责和依赖一个实验性 API。这个 API 一旦改变或移除，替代方案是在服务启动时用同样的方式批量剥离、或改为构建，页面代码不用改。
- **只用可擦除语法**：这是剥离的前提，也让 TypeScript 文件去掉类型就是原来的 JavaScript，读写习惯不变。
- **`lib/` 用 `.mts` 原地转换，不移目录、不给根目录设 `"type": "module"`**：移进带 `package.json` 的子目录也能避免警告，但要搬动文件、改全部路径和规范里的文件名；根目录设 `"type": "module"` 会把服务端的 CommonJS 文件一起变成模块。`.mts` 只改扩展名，服务端不动。
- **共享模型去掉 `window.Conlexicon*`，不设临时兼容层**：转成模块后经典脚本那套全局名字没有意义，留着就要维持两种引用方式。代价是彼此依赖的模型只能成组转换（2.3）。
- **一个检查脚本，不另跑 `tsc`**：`.js` 只查名字、`.ts` 查全部，规则按文件类型分，`tsc` 命令行做不到；依赖方向、环和导入路径的字面检查本来就要用语法树。`tsconfig.json` 仍然保留，给编辑器用，脚本也读它；只有 `checkJs` 不同，脚本打开它以得到 `.js` 的名字诊断，编辑器关着它以免满屏旧代码的类型错误。
- **TypeScript 6.0.3，不用 7.0**：一个包同时提供编译器 API 和命令行；7.0 更快，但 API 不稳定，现在的规模也用不到。7.0 的 API 稳定后再换。
- **`.ts` 从一开始就严格**：非严格模式下隐式 `any` 会从新写的类型代码里扩散；严格模式的代价只落在被转换的文件上，试点会测出有多大。
- **不转换服务端**：服务端是 CommonJS，与前端没有类型上的共享接口，除了共享模型；共享模型转换后服务端已经能用上它们的实现，类型检查另议。
- **不维护 Electron 外壳**：它被 Git 忽略、不再维护，自带的 Node 20 不能运行 `.mts`，也没有 `stripTypeScriptTypes`。

## 4. 待定事项

暂无。

## 5. 验收

试点：

1. 2.5 表中的五个文件已转换，`index.html` 不再加载 `lib/source-reference-model.js` 和 `lib/query-page-cache.js`，静态文件清单、公开资源扫描和 `.ts`／`.mts` 的 `Content-Type` 同步。
2. `npm run check:types` 通过，反例全部报出；在真实文件上破坏验证各一次，都让它失败：`.ts` 里的类型错误、`enum`、没写 `import type` 的类型导入、`.mts` 导入 `app/` 的文件、把 `.ts` 写成 `.js` 的导入、省略扩展名的导入，以及 2.5 的四项接口破坏。
3. 静态服务由 `check-http-access.js` 检查：`GET` 返回剥离结果、行数与源文件相同；`HEAD` 返回同样的 `Content-Length`，没有响应体；修改文件后返回新的剥离结果；不支持的语法返回 500，改好后不重启服务即恢复。
4. `node scripts/check-all.js` 和 `npm run check:e2e` 通过，浏览器测试不改。
5. “试点结果”一节按 2.5 写好，冷启动和服务端启动耗时都报告中位数、四分位区间和配对差值；持续、明显的变慢先调查。
6. 文档：[应用外壳规范](APP_SHELL_SPEC.md)第 5 节写上 2.1～2.4 的现行设计和试点定下的写法，[接口契约](API_CONTRACT.md)的静态资源一节、README 的运行要求和检查说明、`AGENTS.md` 的检查规则同步。
