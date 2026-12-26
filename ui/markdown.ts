// Only output of this fixed renderer may enter the preview template.
export function createMarkdown() {
  // CommonMark with tables and strikethrough. Raw HTML shows as text; links and images take
  // http or https addresses only, and links open in a new window. Built on first use.
  let markdownRenderer: ReturnType<typeof markdownit> | null = null;

  function createMarkdownRenderer() {
    const renderer = markdownit({ html: false, linkify: false, typographer: false });
    renderer.validateLink = (url) => /^https?:\/\//i.test(url.trim());
    renderer.renderer.rules.link_open = (tokens, index, options, env, self) => {
      tokens[index].attrSet("target", "_blank");
      tokens[index].attrSet("rel", "noreferrer");
      return self.renderToken(tokens, index, options);
    };
    return renderer;
  }

  // Rendered blocks carry the line they start on as an offset from their top-level block's first
  // line, so inserting a line changes only the HTML of the block it is in. The paragraph a tight
  // list leaves out is carried by its list item, and blocks nested on the same line share the
  // outer anchor.
  const ANCHORED_TOKENS = new Set([
    "paragraph_open", "heading_open", "list_item_open", "blockquote_open", "tr_open", "fence", "code_block", "hr",
  ]);

  function annotateLineOffsets(tokens: MarkdownToken[], blockLine: number) {
    let lastLine = -1;
    tokens.forEach((token) => {
      if (!token.map || token.hidden || !ANCHORED_TOKENS.has(token.type) || token.map[0] === lastLine) {
        return;
      }
      lastLine = token.map[0];
      token.attrSet("data-line-offset", String(lastLine - blockLine));
    });
  }

  // The document as top-level blocks: from a level-0 opening token to its closing token, or a
  // single level-0 token such as a code block or a rule.
  function renderMarkdownBlocks(markdown: string) {
    markdownRenderer ??= createMarkdownRenderer();
    const env = {};
    const tokens = markdownRenderer.parse(String(markdown || ""), env);
    const blocks = [];
    for (let start = 0; start < tokens.length;) {
      let end = start;
      if (tokens[start].nesting === 1) {
        while (tokens[end].level !== 0 || tokens[end].nesting !== -1) {
          end += 1;
        }
      }
      const blockTokens = tokens.slice(start, end + 1);
      const line = tokens[start].map?.[0] ?? 0;
      annotateLineOffsets(blockTokens, line);
      blocks.push({ line, html: markdownRenderer.renderer.render(blockTokens, markdownRenderer.options, env).trimEnd() });
      start = end + 1;
    }
    return blocks;
  }

  return renderMarkdownBlocks;
}
