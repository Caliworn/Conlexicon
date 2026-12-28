# 构典 · 离线运行

完整复制或解压离线目录，保持目录结构。使用 Node.js 22.18 或更新版本，建议 Node.js 26。Node 需提供内置 SQLite。`dist/conlexicon/` 包含主站、主题、字体、辅助页和 Worker，`dist/server/` 包含本地服务、演示和词典生成器。应用和单独演示均可离线运行，无需 TypeScript 支持、npm 依赖或构建工具。

## 日常使用

在解压目录内运行 `node server.js` 或 `npm start`，按终端打印的地址访问。默认端口为 4173。也可从其他目录用带引号的完整路径启动。默认的 `data/` 始终在 `server.js` 旁。若设置 `CONLEXICON_DATA_DIR`，相对路径按服务进程的工作目录解析。同一个数据目录只启动一个服务。

## 先试用

在解压目录打开 Git Bash 或 Linux Bash，运行下面的命令。

```bash
node -v
node dist/server/demo.mjs --entries 60
```

在解压目录内也可使用 `npm run demo -- --entries 60`。用浏览器打开终端打印的 `http://localhost:...`。每次演示都会在系统临时目录创建新的 SQLite 词典。端口由系统分配。也可以改为 `--entries 3000` 或 `--entries 10000` 体验大列表。

**按 Ctrl+C 正常停止会删除本次演示目录。** 如需保留编辑，先在“管理词典”中导出 JSON。不要把个人数据放进演示目录。

**覆盖导入前**，确认导入的词典 ID 与现有词典完全相同，包括大小写。请先导出备份，等所有窗口都保存完毕再导入。导入期间暂停编辑。服务器按词典与词条 ID 接收写入，之前发出但到达较晚的保存请求仍可能改变刚导入的数据。

## 同时打开原版对照

单独运行离线版不依赖 Git。若另有构典的完整 Git 克隆，可在**克隆根目录**执行下列命令，假定离线目录和克隆目录并排放置。

```bash
node "../offline/dist/server/demo.mjs" --pair --entries 60
```

请把 `offline` 换成实际解压目录名。此模式需要 Git 和 tar，并为旧版保留 Node 原生 TypeScript 支持。命令仅读取本地历史中的 `5d49d83`，将原版程序及其生成器导出到临时目录。分别打开终端列出的两个本机地址。两边使用不同端口和独立 SQLite 目录，同一批生成数据可直接对照。停止前分别导出需要的修改，Ctrl+C 正常退出会清理两份词典及导出的原版程序。

## 希望重启后继续编辑

在同一个解压目录，使用下面的命令新建一个独立的测试目录并打印其位置。用浏览器打开终端打印的本机地址，在管理页新建词典或导入演示时导出的 JSON。

```bash
mkdir conlexicon-sandbox && (
  cd conlexicon-sandbox && pwd &&
    CONLEXICON_LAN_DEBUG="" CONLEXICON_DATA_DIR=. PORT=0 node ../server.js
)
```

按 Ctrl+C 后数据保留。下次从解压目录执行以下命令打开已有的测试目录。

```bash
(cd conlexicon-sandbox && CONLEXICON_LAN_DEBUG="" CONLEXICON_DATA_DIR=. PORT=0 node ../server.js)
```

终端或页面报告构建缺失或不完整时，请解压到新目录，保留原来的数据目录。源码检出可用 `npm ci` 和 `npm run package:local` 重新生成离线目录。第三方许可见同目录的 `THIRD_PARTY_NOTICES.md`、`dist/conlexicon/lib/vendor/` 和 `dist/conlexicon/assets/fonts/`。
