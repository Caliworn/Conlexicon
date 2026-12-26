# Conlexicon Documentation / 构典技术文档

本目录收纳 Conlexicon 的长期技术契约、当前架构说明和活跃专题计划。项目介绍、运行方式和用户可见功能见仓库根目录的 [README](../README.md)；长期协作规则与当前阶段交接分别见 [AGENTS.md](../AGENTS.md) 和 [NEXT_IMPLEMENTATION_HANDOFF.md](../NEXT_IMPLEMENTATION_HANDOFF.md)。

前端使用 Vue 3 和 TypeScript。安装和构建见[本地运行](../README.md#run-locally--本地运行)。排查页面行为时，可从[外壳规范第 5 节](APP_SHELL_SPEC.md#5-前端代码结构)找到组件、业务会话和写回入口。

## 文档索引

实施进度以各计划文首的“状态”为准，交接文档记录进行中和待验收的事项。

| 文档 | 类型 | 用途 |
| --- | --- | --- |
| [API Contract](API_CONTRACT.md) | 现行规范 | 前后端 HTTP API、本地访问与静态资源边界、LAN 调试开关、错误结构、读取与保存边界；列表窗口与前端缓存、EntryFilter 入口归属与前端筛选状态、feature result 与音系引擎边界、来源补全 controller、词根拓扑语义，质量检查规则集与 issue/summary 语义。 |
| [API Drafts](API_DRAFTS.md) | 非现行 | 从 API Contract 移出的未实装设想：启动索引拆分端点、共享查询上下文与功能服务分层、共享关系任务、诊断修复模块与对象级乐观锁；采用前须复评。 |
| [Audit Open Issues](AUDIT_OPEN_ISSUES.md) | 长期清单 | 审计、安全审计与技术债复查中所有未解决问题的唯一清单：保存一致性、规则执行与算法、无关全量工作、代码质量与待测风险，含处理顺序；不含皮肤与视觉问题。 |
| [SQLite Backend Specification](SQLITE_BACKEND_SPEC.md) | 现行规范 | SQLite 存储形态、索引串行与原子写入、repository 分层与能力边界、schema、搜索 projection、查询会话与结果缓存（身份、失效、cursor 重建、容量），以及基准前暂缓的优化。 |
| [Import and Export Specification](IMPORT_EXPORT_SPEC.md) | 现行规范 | 旧 JSON 导入与转换服务、目录迁移脚本、导出 profile、备份与回滚；未实装的 SQLite／XLSX 交换与产品内迁移入口。 |
| [Frontend Refactor Plan](FRONTEND_REFACTOR_PLAN.md) | 重构计划 | 导航与编辑会话、页面和外壳的职责边界、动态表单的节点寿命与时序验收。 |
| [TypeScript Plan](TYPESCRIPT_PLAN.md) | 迁移计划 | 前端、共享模型和服务端的类型边界，剩余迁移范围及严格检查的验收条件。 |
| [Entry Incremental Save Plan](ENTRY_INCREMENTAL_SAVE_PLAN.md) | 设计草案 | 审计 A20＋A05：词条写入只改动变化的主表列、子表和投影字段；`PUT` 基于 `updatedAt` 的条件保存与冲突确认。 |
| [Search Optimization Plan](SEARCH_OPTIMIZATION_PLAN.md) | 设计草案 | 词条搜索：匹配程度优先排序、以编辑距离取代子序列的模糊语义、命中显示与搜索性能，附基准与原型数据。 |
| [Definition Tag Specification](DEFINITION_TAG_SPEC.md) | 现行规范 | 释义标签与多词性词条的数据原则、编辑、显示、质量规则、词性统计及逐释义的自动形态输入。 |
| [Tag Manager Specification](TAG_MANAGER_SPEC.md) | 现行规范 | 标签管理页的布局、行内控件、搜索与添加、显示面板、压缩视图、键盘、窄屏、跳转和验收。数据语义见 API Contract 的标签登记表一节。 |
| [Morphology Specification](MORPHOLOGY_SPEC.md) | 现行规范 | 自动形态的模型（槽位与 elsewhere、逐释义匹配、行列 ID、格的状态、表继承、syncretism）、“形态表格”页的结构与表格视图、试算和保存前影响、词条侧的详情与编辑器，以及设计取舍和与规则引擎的边界。数据形状与端点见 API Contract。 |
| [List Navigator Specification](LIST_NAVIGATOR_SPEC.md) | 现行规范 | 词条列表普通模式与词根模式的自定义导航条：外观与交互、按结果下标与估算高度定位、窗口加载与缩放、拖动时的加载与立即测高、分段与排序单位、隐藏原生滚动条与滚轮转发、模块接口与设计取舍；概览接口见 API 契约“列表概览”。 |
| [App Shell Specification](APP_SHELL_SPEC.md) | 现行规范 | 响应式布局、未保存检查、导航与浮层。`ui/` 组件、`workbench.ts` 装配、`app/` 业务会话与工作区之间的分工和测试入口。 |
| [Offline Use](VUE3_OFFLINE.md) | 运行说明 | 随离线目录分发的启动、试用、数据保留和旧版对照说明。 |
| [Touch, Focus and Accessibility Plan](TOUCH_FOCUS_A11Y_PLAN.md) | 计划 | 触摸替代交互、输入能力判定、命中区域、焦点管理与无障碍验收。 |
| [Corpus Specification](CORPUS_SPEC.md) | 现行规范 | 语料库的范围、Gloss 格式与渲染、ExPex 复制、语料页（保存、分组、排序、在当前句后新建）、释义例句区、语料库质量、文本框快捷键与设计取舍。 |
| [Style Skin Plan](STYLE_SKIN_PLAN.md) | 现行规范 | 样式文件边界、皮肤 token 与材质角色；词条详情分区与编辑表单结构、控件颜色语义、焦点、工作页宽度、拖动排序与开关；控件对照页与待实施的视觉定稿。 |
| [Entry Editor Unboxing Plan](ENTRY_EDITOR_UNBOXING_PLAN.md) | 计划 | 词条编辑去框化 U4，涉及字段材质 token 与形态覆盖表单元格。 |
| [Laptop Density Plan](LAPTOP_DENSITY_PLAN.md) | 计划 | 矮窗口的界面密度偏好、密度 token、导航和各页紧凑布局。 |
| [Layered Glass Skin Specification](LAYERED_GLASS_SKIN_SPEC.md) | 现行规范 | 层叠玻璃的云母色、分层卡片、选中标记、临时亚克力和辅助模式。 |
| [Liquid Glass Skin Specification](LIQUID_GLASS_SKIN_SPEC.md) | 现行规范 | 液态玻璃的材质角色、生产光学引擎、正式表面覆盖、降级和性能边界；LQ-7 性能上限分析与待实测优化候选，Lab 整理方向，tint 与玻璃感的待验证方向。 |
| [Vue 3 Comparison](archive/VUE3_EXPERIMENT.md) | 历史归档 | Vue 3 合并前的功能对照、性能测量与测试方法。 |
| [Liquid Glass Web Research](archive/LIQUID_GLASS_RESEARCH.md) | 历史归档 | Apple 公开设计边界、开源实现/许可、早期三条 Lab 基线的对照结论；SDF 与 Reference 已于 2026-10-01 放弃并删除。 |
| [Handoff History](archive/HANDOFF_HISTORY.md) | 历史归档 | 2026-09-30 精简前的交接文档，含阶段 B 实施流水与当时的接手清单。 |

## 推荐阅读顺序

1. 修改前后端接口时先读 [API Contract](API_CONTRACT.md)。
2. 修改存储、查询、索引或缓存时再读 [SQLite Backend Specification](SQLITE_BACKEND_SPEC.md)。
3. 涉及旧 JSON、导入、导出或迁移时读 [Import and Export Specification](IMPORT_EXPORT_SPEC.md)。
4. 处理查询窗口、cursor、筛选或功能结果时，读 API Contract 的“读取 API”与“分析、功能结果与质量查询”两节。
5. 修改主题、材质或组件视觉时先读 [Style Skin Plan](STYLE_SKIN_PLAN.md)；实现层叠玻璃或液态玻璃时再读各自的皮肤规范。
6. 修改语料库、Gloss 解析或例句前读 [Corpus Specification](CORPUS_SPEC.md)。
7. 接手前端重构时，先读[前端重构计划](FRONTEND_REFACTOR_PLAN.md)和[应用外壳规范](APP_SHELL_SPEC.md)的未保存检查，再按涉及的模块查[TS 迁移计划](TYPESCRIPT_PLAN.md)。
8. 开始阶段 A+ 或其他计划前，先读对应计划文档并按 `AGENTS.md` 做独立复评。追溯历史决策背景时再查 [Handoff History](archive/HANDOFF_HISTORY.md)。

文档中以反引号标出的源码和脚本路径默认相对于仓库根目录；Markdown 链接则相对于当前文档解析。
