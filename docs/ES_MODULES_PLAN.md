# 前端改用 ES modules 计划

状态：草案，待复评（实装方和审查方按 `AGENTS.md` 分开）。开发者 2026-12-12 定先 ES modules、再 TypeScript；本计划把 `app/` 和 `app.js` 改为 ES modules；`lib/` 的模块格式随 TypeScript 计划一起定（理由见第 3 节）。

## 1. 问题

前端按[应用外壳规范](APP_SHELL_SPEC.md) 5.1 的分层组织，但依赖靠全局名字和 `index.html` 的加载顺序表达：

- core 的接口是全局名字，部件和页面直接使用，看不出一个文件用了哪些；`lib/` 的模型经 `window.Conlexicon*` 取用。
- 文件形态靠约定和 `scripts/check-app-modules.js` 维持：部件只声明一个命名空间、页面不声明顶层名字、`app.js` 包在 IIFE 里；检查在没有 DOM 的 VM 中把脚本按顺序加载一遍来确认。
- 有几项检查在 VM 中拼接或切片源码运行（5 个脚本），对文件形态和函数位置敏感。
- TypeScript 的跨文件类型依赖 `import`，全局脚本只能另写声明文件（React 试点的 `globals.d.ts` 就是这样，而且声明和实现不同步时类型检查照样通过）。core、部件和页面之间的接口占了这类全局名字的绝大多数。

改用 ES modules 后，依赖写在每个文件开头的 `import` 里，由浏览器和 Node 在加载时校验导出名是否存在，名字不再进入全局作用域，文件形态的大部分约定由语言本身保证。

## 2. 方案

浏览器原生加载模块，不引入构建步骤。分两批，每批单独提交、单独验证，界面和行为不变。

### 2.1 第 1 批：剩余的 VM 编辑检查迁到浏览器

`scripts/check-editor-saves.js` 仍在 VM 中运行文档和语料的保存队列、退出补发和退出提示：它把 `page-registry`、`gloss-view` 和三个页面拼成一段源码运行，在语料页登记前拼入一行取出内部函数，并从 `app.js` 切出两段退出代码。模块不能这样拼接，所以先把这些场景改由浏览器检查覆盖，再删掉对应的 VM 代码。

- 文档和语料的保存队列：连续输入、保存中继续输入、保存失败后重试，断言写入次数和最终内容（经 API 读回）。
- 退出补发：在页面里派发 `pagehide` 和 `visibilitychange`，拦截 `/autosave` 和未首次保存语料的 `POST`，断言请求体和只发一次。新建语料用 `keepalive` 的 64 KiB 界限经它对用户看得见的结果（之后是否仍提示未保存）来断言；浏览器里观察不到的部分提取为 `lib/` 的纯函数，在 Node 中测试。
- 退出提示：`page.close({ runBeforeUnload: true })`，断言有未保存的文档、语料或快速录入草稿时出现提示，配置表单和词条编辑有改动时不提示。

这一批仍在经典脚本上进行，测试先在现有实现上通过；每迁一组，用临时破坏对应行为的方式确认新测试会失败。VM 中留下的只有不依赖拼接或切片的部分；全部能迁走时删除这个脚本。

### 2.2 第 2 批：`app/` 和 `app.js` 改为模块

`index.html` 页尾的 `app/` 脚本和 `app.js` 换成一行 `<script type="module" src="app.js"></script>`，由 `app.js` 导入其余文件。`lib/` 的脚本、`lib/vendor/` 和页头的预着色脚本仍是经典脚本，排在模块之前（模块延后执行，经典脚本先跑完），`app/` 继续经 `window.Conlexicon*` 取用模型。这些经典脚本都不引用 core 的名字，core 不再是全局的也不影响它们。

文件形态，按改动最小来定：

- **core**：给 5.2 表中的接口加 `export`，彼此要用的名字互相 `import`。`currentLanguage` 是唯一被别的文件重新赋值的全局量（`app.js` 有 5 处），导入方拿到的绑定只读，所以 `i18n.js` 另导出 `setCurrentLanguage()`，`app.js` 改为调用它；读取的地方不变，导入的绑定会随赋值更新。
- **部件**：保留 `const 命名空间 = (() => { … })();`，前面加 `export`，文件开头导入用到的 core 接口。正文不改缩进。
- **页面**：IIFE 末尾的 `appPages.register({ … })` 改为 `return { … }`，文件改为 `export default (() => { … })();`。页面不再自己登记，由 `app.js` 按现在的顺序导入并登记，导入本身没有副作用。
- **`app.js`**：删去包裹全文的 IIFE 首尾两行（正文本来不缩进），开头导入 core、部件和页面，在启动代码之前依次 `appPages.register()`。它的顶层变量只在本文件内使用，模块作用域里照旧，不需要包成对象。

导入语句由一次性的迁移脚本按 5.2 和 5.3 的接口表生成，脚本不入库。生成结果由下面的名字检查兜底。

模块的语义差别：总是严格模式（给未声明的变量赋值会抛错）、顶层 `this` 是 `undefined`、任何一个文件加载失败整个应用都不启动。这些都由浏览器检查在第一次打开页面时暴露。

检查随之改写：

- **`scripts/check-app-modules.js`**：
  1. `index.html` 只用经典脚本加载 `lib/`、`lib/vendor/` 和页头脚本，最后一个脚本是 `app.js` 模块；`app/` 下每个文件都能从 `app.js` 沿 `import` 到达，并在静态文件清单中。
  2. 分层：按每个文件的 `import … from "…"` 和 `import "…"` 说明符检查依赖方向，core 只导入 core，部件只导入 core 和部件，页面只导入 core 和部件（页面之间经 `shell` 调用，现在也没有互相引用），没有文件导入 `app.js`。导入说明符是语法上固定的字符串，按行匹配就能可靠判断，不需要分辨同名的局部变量。
  3. 在 Node 中用 `import()` 加载除 `app.js` 以外的全部 `app/` 模块（`globalThis` 上只放 `window` 自身和 `lib/` 的模型对象，没有 `document`）：加载不访问 DOM；每个页面模块默认导出带 `id` 和 `render` 的描述对象，`id` 不重复；部件模块导出以文件名命名的命名空间。
- **名字检查（新增 `npm run check:names`）**：用 TypeScript 编译器对 `app.js` 和 `app/` 做 JavaScript 检查，只把“找不到名字”和“导入未使用”两类错误当作失败，其余类型错误忽略；经典脚本留下的全局名字（如 `markdownit`）写在一个声明文件里。它在运行前找出漏掉的导入和多余的导入，覆盖浏览器检查走不到的分支。TypeScript 和 Playwright 一样是开发依赖；`npm run check:e2e` 先运行它，`node scripts/check-all.js` 仍不需要 `npm install`。
- **`check-overlay-stack.js`** 和 **`check-style-contract.js`** 中加载 `dialogs.js` 的部分：VM 加载改为 `import()`，桩放在 `globalThis` 上；同一文件需要独立实例时在 URL 后加查询串。**`check-dictionary-data-model.js`** 的浏览器加载检查仍在 VM 中加载 `lib/` 的经典脚本，只改为从新的 `index.html` 取脚本列表（模块脚本带 `type` 属性，现在的匹配会漏掉 `app.js`）。`check-style-contract.js` 从 `app.js` 切出 `handleSelectionKeydown` 的部分不依赖全局名字，保持不变。

## 3. 设计取舍

- **分两批，不一次换完**：测试改写和前端模块化是两类风险，分开后出问题能定位到一类。测试迁移先做，模块化那一批就不用同时改写测试工具。
- **`app/` 一次换完，不逐个文件迁移**：经典脚本和模块之间只能经 `window` 传递名字，逐个迁移要为每个已迁走的 core 接口临时挂回 `window`，迁完再拆掉。`app/` 的改动是机械的，一次完成、由浏览器检查和名字检查把关更省事。
- **`lib/` 不在本计划中改格式**：前后端共用的模型被服务端约 20 个 CommonJS 文件 `require`。Node 26 能 `require()` ES 模块，但没有 `"type"` 字段的 `.js` 模块再导入另一个这样的模块时，Node 会打印 `MODULE_TYPELESS_PACKAGE_JSON` 警告并重新解析（2026-12-12 实测）；根目录或 `lib/` 设 `"type": "module"` 会把服务端的 CommonJS 文件一起变成模块。所以 `lib/` 改格式要么改扩展名为 `.mjs`，要么移进带自己 `package.json` 的子目录，两种都要改全部引用路径、静态清单和规范里的文件名。TypeScript 计划还会再改这些文件的扩展名，现在改等于改两次。`app/` 先成为模块不受影响：模块读 `window` 上的经典脚本没有障碍，到时类型也能从实现推出（`typeof import("…/tag-model.js")`），不必手写。
- **保留 IIFE 和缩进**：去掉部件和页面的 IIFE 要整份文件改缩进，diff 和 blame 都失去可读性，收益只是少一层包裹。以后改写某个文件时再顺手去掉。
- **页面由 `app.js` 登记，不在导入时登记**：导入时登记要靠副作用导入，加载顺序又成了隐含约定；默认导出描述对象后，页面清单就是 `app.js` 的导入列表，“恰好登记一次”不必再检查。
- **以后可能仍留作经典脚本的 `lib/` 文件**（供 TypeScript 计划参考）：液态玻璃的几何与引擎还被 Lab 和控件对照页加载，贴图 Worker 用 `importScripts()` 读几何，改成模块要换成模块 Worker，Lab 也不能再以 `file://` 打开；`layered-acrylic.js` 要在首次绘制前运行，模块做不到；第三方库按 5.1 用上游的浏览器单文件。
- **名字检查用 TypeScript 编译器，不自己写扫描器**：外壳规范第 6 节说过，文本扫描分不清全局名字和同名局部变量。编译器有真正的作用域分析，而且下一步的 TypeScript 计划本来就要引入它。只看两类错误，避免在这一步处理类型问题。
- **不引入构建和打包**：浏览器原生支持模块，本地服务也不在乎请求数；构建随 TypeScript 计划再定。

## 4. 待定事项

暂无。

## 5. 验收

1. **第 1 批**：迁走的场景在浏览器检查中通过，每组都用临时破坏确认会失败；`check-editor-saves.js` 不再拼接页面源码、不再从 `app.js` 切片（全部迁走时删除）。
2. **第 2 批**：`index.html` 只剩一个模块脚本；`app/` 和 `app.js` 不再声明全局名字、`app.js` 没有 IIFE；改写后的 `check-app-modules.js` 和 `npm run check:names` 通过，并分别确认删掉一行导入、加一条违反分层的导入、让页面在加载时访问 `document` 时会失败；`node scripts/check-all.js` 和 `npm run check:e2e` 通过，浏览器测试不改。冷启动到词条列表出现的中位数没有超出波动范围的变慢：沿用试点的测法（无头 Edge、1280×800、1000 条的生成词典、每轮新数据和新浏览器上下文、两版交替各 15 轮），测量脚本实施时写。
3. **文档**：[应用外壳规范](APP_SHELL_SPEC.md)第 5 节开头、5.1、5.2（`setCurrentLanguage`）、5.4（登记方式）、5.7 和第 6 节“不改用 ES modules”按现行设计改写；README 的检查说明加上 `npm run check:names`；本计划随后删除。
