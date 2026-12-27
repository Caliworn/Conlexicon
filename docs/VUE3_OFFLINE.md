# 构典 · 离线运行

完整复制或解压离线目录，保持目录结构。使用 Node.js 22.18 或更新版本，建议 Node.js 26。目录已包含 Vue 生产构建、字体、辅助页和本地 Node 服务。启动无需联网安装依赖，也不需要构建工具。

## 日常使用

在目录内运行 `node server.js`，按终端打印的地址访问。默认端口为 4173，词典保存在该目录的 `data/`。如需指定已有数据目录，可设置 `CONLEXICON_DATA_DIR`。同一个数据目录只启动一个服务。

## 先试用

在解压目录打开 Git Bash 或 Linux Bash，运行下面的命令。

```bash
node -v
node scripts/demo.mts --entries 60
```

用浏览器打开终端打印的 `http://localhost:...`。每次演示都会在系统临时目录创建新的 SQLite 词典。端口由系统分配。也可以改为 `--entries 3000` 或 `--entries 10000` 体验大列表。

**按 Ctrl+C 正常停止会删除本次演示目录。** 如需保留编辑，先在“管理词典”中导出 JSON。不要把个人数据放进演示目录。

**覆盖导入前**，确认导入的词典 ID 与现有词典完全相同，包括大小写。请先导出备份，等所有窗口都保存完毕再导入。导入期间暂停编辑。服务器按词典与词条 ID 接收写入，之前发出但到达较晚的保存请求仍可能改变刚导入的数据。

## 同时打开原版对照

单独运行离线版不依赖 Git。若另有构典的完整 Git 克隆，可在**克隆根目录**执行下列命令，假定离线目录和克隆目录并排放置。

```bash
node ../offline/scripts/demo.mts --pair --entries 60
```

这时需要 Git 和 tar，无需安装 npm 依赖。命令仅读取本地历史中的 `5d49d83`，将原版程序导出到临时目录。分别打开终端列出的两个本机地址。两边使用不同端口和独立 SQLite 目录，同一批生成数据可直接对照。停止前分别导出需要的修改，Ctrl+C 正常退出会清理两份词典及导出的原版程序。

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

页面报告构建缺失或不完整时，请重新完整解压。源码检出可用 `npm ci` 和 `npm run package:local` 重新生成离线目录。第三方许可见同目录的 `THIRD_PARTY_NOTICES.md`、`lib/vendor/` 和 `assets/fonts/`。
