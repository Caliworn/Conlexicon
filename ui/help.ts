export const SHORTCUT_HELP_GROUPS = Object.freeze([
  {
    title: "shortcutGroupGeneral",
    rows: [
      ["Ctrl K", "shortcutSearch"],
      ["Ctrl Enter", "shortcutQuickEntry"],
      ["Ctrl Shift Enter", "shortcutNewFullEntry"],
      ["Shift Click", "shortcutShiftClickNew"],
      ["Ctrl S", "shortcutSave"],
      ["?", "shortcutHelp"],
      ["Esc", "shortcutClose"],
    ],
  },
  {
    title: "shortcutGroupEditing",
    rows: [
      ["Ctrl E", "shortcutEditEntry"],
      ["Ctrl Enter", "shortcutEditSave"],
      ["Esc", "shortcutEditCancel"],
      ["Enter", "shortcutSingleLineSave"],
    ],
  },
  {
    title: "shortcutGroupQuickEntry",
    rows: [
      ["Enter", "shortcutQuickNext"],
      ["Tab", "shortcutQuickFill"],
      ["↑ / ↓", "shortcutQuickMove"],
      ["Backspace", "shortcutQuickRemove"],
      ["Ctrl Enter", "shortcutQuickSubmit"],
      ["Ctrl S", "shortcutQuickSubmit"],
      ["Ctrl Shift Enter", "shortcutQuickTransfer"],
      ["Ctrl /", "shortcutQuickTags"],
      ["Esc", "shortcutQuickClose"],
    ],
  },
  {
    title: "shortcutGroupReorder",
    rows: [
      ["Alt ↑ / ↓", "shortcutReorderVertical"],
      ["Alt ← / →", "shortcutReorderHorizontal"],
    ],
  },
  {
    title: "shortcutGroupGlossFormat",
    rows: [
      ["Ctrl B", "shortcutGlossBold"],
      ["Ctrl I", "shortcutGlossItalic"],
      ["Ctrl K", "shortcutGlossSmallCaps"],
      ["Ctrl Click", "shortcutGlossJump"],
    ],
  },
  {
    title: "shortcutGroupSources",
    rows: [
      ["↑ / ↓", "shortcutSourceMove"],
      ["Enter", "shortcutSourceLink"],
      ["Esc", "shortcutSourceClose"],
    ],
  },
  {
    title: "tagManager",
    rows: [
      ["↑ / ↓", "shortcutTagMove"],
      ["Enter", "shortcutTagConfirm"],
      ["Esc", "shortcutTagCancel"],
    ],
  },
]);

// The corpus help is structured text with code, so each language keeps its
// sections here rather than as many separate i18n strings. Inline code is
// written between backticks.
export const CORPUS_SYNTAX_HELP = Object.freeze({
  zh: {
    intro: "每条语料写一句话。没有层标记的内容按纯文本逐行显示；写了层标记就按 Gloss 读取，写法与 ExPex 兼容。",
    sections: [
      {
        title: "层",
        items: [
          "`\\gla`（或 `\\a`）：原文，按空格切成对齐项。",
          "`\\glb`（或 `\\b`）、`\\glc`（或 `\\c`）：逐项注释，与 `\\gla` 的项依次对齐。",
          "`\\glft`（或 `\\ft`）：自由翻译。",
          "`\\glpreamble`：前言，显示在 Gloss 上方。第一个层标记之前的文字也算前言，纯文本语料整条使用前言样式。",
        ],
        code: ["Mary ist sicher.", "\\gla Mary ist sicher. //", "\\glb Mary is sure //", "\\glft Mary is sure. //"],
      },
      {
        title: "分层与换行",
        items: [
          "一层从层标记开始，到 `//`、下一个层标记或内容结尾为止。层内换行等同空格，太长的一层可以折成多行。",
          "`//` 可以省略。同一行写多层时，用 `//` 分隔或直接写下一个层标记都可以。",
          "`\\a`、`\\b`、`\\c` 只在行首或 `//` 之后识别，以免与 LaTeX 的重音命令 `\\b o`、`\\c c` 混淆；在行中间请写全名。",
        ],
        code: ["\\gla Mary ist sicher, dass es den Hans", "nicht stören würde //", "\\glb Mary is sure that it the Hans", "not annoy would //"],
      },
      {
        title: "对齐项",
        items: [
          "花括号把多个词合成一项，如 `{out to throw}`；`{}` 是空项。",
          "`\\gla` 里的特殊项不占下层的位置：`+` 从这里换行，`@` 去掉前后两项之间的间距，`\\nogloss{…}` 是下方不加注释的项。",
          "`\\glb` 的项数与 `\\gla` 不同时照常显示，并在质量检查中报告对齐数量不一致。",
        ],
        code: ["\\gla wiye kepi e- @ ca + \\nogloss{[} ni //", "\\glb two whitemen 1p:3d- found OBL //"],
      },
      {
        title: "行内格式",
        items: [
          "`\\textsc{…}` 小型大写，`\\textbf{…}` 粗体，`\\textit{…}` 斜体，`\\textnormal{…}` 清除所在层的粗体和斜体；也可以写 `{\\sc …}`。",
          "`\\%`、`\\&`、`\\#`、`\\_`、`\\$`、`\\{`、`\\}` 显示为对应的符号。层内的其他命令按原文显示。",
        ],
      },
      {
        title: "会被忽略的内容",
        items: [
          "`%` 开头的行是注释：不显示，但能被搜索到。",
          "ExPex 外壳 `\\ex`、`\\begingl`、`\\endgl`、`\\xe` 会被跳过。",
          "层外以命令开头的行（如 `\\lingset{…}`、`\\pex`）会被跳过，并在质量检查的“未识别的命令”中列出。",
        ],
      },
      {
        title: "会被报告的问题",
        items: [
          "`//` 结束一层之后、下一个层标记之前出现的文字。",
          "重复的层，例如第二个 `\\glb`。",
          "出现这两种问题时，语料按原文显示并说明原因，内容不会丢失。",
        ],
      },
    ],
  },
  en: {
    intro: "Write one sentence per corpus item. Content without level markers is shown as plain text, line by line; with level markers it is read as a gloss, in a syntax compatible with ExPex.",
    sections: [
      {
        title: "Levels",
        items: [
          "`\\gla` (or `\\a`): the original text, split into aligned items at spaces.",
          "`\\glb` (or `\\b`) and `\\glc` (or `\\c`): item-by-item glosses, aligned with the `\\gla` items in order.",
          "`\\glft` (or `\\ft`): the free translation.",
          "`\\glpreamble`: the preamble, shown above the gloss. Text before the first level marker and entire plain-text items use the preamble style.",
        ],
        code: ["Mary ist sicher.", "\\gla Mary ist sicher. //", "\\glb Mary is sure //", "\\glft Mary is sure. //"],
      },
      {
        title: "Levels and line breaks",
        items: [
          "A level runs from its marker to `//`, the next level marker or the end of the content. A line break inside a level counts as a space, so a long level can wrap over several lines.",
          "`//` is optional. To put several levels on one line, separate them with `//` or just write the next level marker.",
          "`\\a`, `\\b` and `\\c` are only read at the start of a line or after `//`, so they are not confused with the LaTeX accents `\\b o` and `\\c c`; mid-line, write the full name.",
        ],
        code: ["\\gla Mary ist sicher, dass es den Hans", "nicht stören würde //", "\\glb Mary is sure that it the Hans", "not annoy would //"],
      },
      {
        title: "Aligned items",
        items: [
          "Braces make several words one item, as in `{out to throw}`; `{}` is an empty item.",
          "Special items on `\\gla` take no item on the lower levels: `+` starts a new line, `@` removes the space between the items around it, and `\\nogloss{…}` is an item with no gloss below it.",
          "When `\\glb` has more or fewer items than `\\gla`, both are still shown, and the quality checks report the alignment mismatch.",
        ],
        code: ["\\gla wiye kepi e- @ ca + \\nogloss{[} ni //", "\\glb two whitemen 1p:3d- found OBL //"],
      },
      {
        title: "Inline formatting",
        items: [
          "`\\textsc{…}` for small caps, `\\textbf{…}` for bold, `\\textit{…}` for italic, and `\\textnormal{…}` to clear the level's bold and italic; `{\\sc …}` also works.",
          "`\\%`, `\\&`, `\\#`, `\\_`, `\\$`, `\\{` and `\\}` show as those characters. Other commands inside a level are shown as written.",
        ],
      },
      {
        title: "Skipped content",
        items: [
          "Lines starting with `%` are comments: not shown, but searchable.",
          "The ExPex wrappers `\\ex`, `\\begingl`, `\\endgl` and `\\xe` are skipped.",
          "Lines outside a level that start with a command, such as `\\lingset{…}` or `\\pex`, are skipped and listed under “Unrecognized Commands” in the quality checks.",
        ],
      },
      {
        title: "Reported problems",
        items: [
          "Text after a `//` that closed a level and before the next level marker.",
          "A repeated level, such as a second `\\glb`.",
          "With either problem the item is shown as written, with the reason, so nothing is lost.",
        ],
      },
    ],
  },
});
