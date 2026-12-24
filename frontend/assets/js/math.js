/** Safe text + local KaTeX 0.16.11 math rendering helper. */

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MATH_TOKEN_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?:\\.|[^$\\])+\$)/g;

export function renderMathIntoElement(el, rawText) {
  if (!el) return;
  const text = String(rawText ?? "");
  if (!globalThis.katex || typeof globalThis.katex.renderToString !== "function") {
    el.textContent = text;
    return;
  }

  let html = "";
  let lastIndex = 0;
  MATH_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = MATH_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      html += escapeHtml(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    let expr = "";
    let displayMode = false;
    if (token.startsWith("$$") && token.endsWith("$$")) {
      expr = token.slice(2, -2);
      displayMode = true;
    } else if (token.startsWith("\\[") && token.endsWith("\\]")) {
      expr = token.slice(2, -2);
      displayMode = true;
    } else if (token.startsWith("\\(") && token.endsWith("\\)")) {
      expr = token.slice(2, -2);
      displayMode = false;
    } else if (token.startsWith("$") && token.endsWith("$")) {
      expr = token.slice(1, -1);
      displayMode = false;
    }
    try {
      html += globalThis.katex.renderToString(expr.trim(), {
        displayMode,
        throwOnError: false,
        strict: false,
      });
    } catch {
      html += escapeHtml(token);
    }
    lastIndex = MATH_TOKEN_RE.lastIndex;
  }
  if (lastIndex < text.length) {
    html += escapeHtml(text.slice(lastIndex));
  }
  el.innerHTML = html;
}
