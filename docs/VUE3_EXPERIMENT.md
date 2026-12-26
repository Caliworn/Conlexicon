# 构典 Vue 3 前端实验

仅适用于 `experiment/vue3-full-rewrite`。基线为 `5d49d83d623735b76a49775bd945eefed68ebaae`，主线的技术选型和审计状态保持原样。

## 设计与对照

首先考虑最坏的写入时序。服务端已经提交而浏览器没收到回执时，卸载组件不能撤销操作。重导相同 ID 也不能让旧回执接管新词典。因此保留 F5d 的业务会话和传输契约，Vue 只接管视图和交互。词典索引、实例令牌、编辑基准、提交快照、未确认结果分别由现有工作区模块维护。视图没有第二份词典缓存。页面切换保留输入节点，尤其是组字、原生撤销和滚动测量中的节点。顶层状态用浅响应式，只有小型表单使用深响应式。避免路由改变刷新语义，也不额外引入 Pinia。

| 功能 | 基线 | 实验归属与约束 | 重点复核 |
| --- | --- | --- | --- |
| 词条 | editor-page、外壳查询与选择 | EditorView、工作区编辑与查询会话。选择和定位分别失效 | editor、entry-list、entry-reads、unsaved-changes |
| 词典 | manager-page | DictionaryManagerView。列表、资料和未确认创建的核对列表分开 | manager、config-saves |
| 文档 | docs-page | DocsView。输入框保管原生编辑缓冲区，按行同步和 Markdown 块增量更新 | docs-scroll、autosave、saves |
| 语料 | corpus-page | CorpusView。按对象串行写入，保留独立虚拟窗口 | corpus、saves、virtual-lists |
| 标签 | tags-page | TagsView、TagZone。词典实例切换丢弃旧行，计数刷新复用节点 | tags、vue |
| IPA | ipa-page | IpaView。规则独立键，表单和沙盒读取同一草稿 | forms、config-saves |
| 形态函数 | morphology-functions-page | MorphologyFunctionsView。保存前校验引用 | config-saves |
| 形态表格 | morphology-template-page | MorphologyTablesView。表格和结构共用单一草稿 | morphology |
| 数据分析 | analysis-page | AnalysisView。按需读取、保留跳转上下文 | reports |
| 质量检查 | quality-page | QualityView。结果来源和返回位置分离 | reports |
| 其他设置 | settings-page | SettingsView。仅采集本页字段，提交时合并其余设置 | forms、config-saves |
| 公共交互 | app.js、components、core | App、Navigation、QuickEntry、NetworkOverlay、Overlays。浮层只响应一次 | smoke、overlays、quick-entry、filter-response、writebacks |

新组件不应向原页面广播刷新。新增写入先决定是否会结束编辑、何时允许离开、迟到的结果能更新何处。连续输入使用逐对象保存队列，短编辑复用一次提交并锁定当前表单。新入口须走离开检查。下层只发明确意图，草稿动态行用持久实体 ID 或本次编辑产生的稳定键。

## 静态资源

Vite 仅构建正式应用模块。配置禁用 publicDir，在专用输出目录生成入口、脚本及受限清单。Node 的静态服务按清单精确匹配哈希脚本。未构建时入口返回 503 并给出构建命令。开发监听重新生成清单后刷新页面即可。三套样式、本地字体、两段绘制前经典脚本、Markdown、液态玻璃模块 Worker 和三个独立辅助页仍走原先的按路径白名单。API 路由、Host/Origin 检查、存储、备份与导入导出契约不变。
