/**
 * Lightweight language detection for code snippets that have no explicit
 * language (unlabelled fenced blocks and inline code spans). Shiki has no
 * auto-detect of its own, so we use a set of conservative heuristics and
 * fall back to plain text when nothing matches confidently.
 */
export function detectLanguage(
  code: string,
  options: { inline?: boolean } = {},
): string {
  const text = code.trim();
  if (!text) return "text";

  const lines = text.split(/\r?\n/);
  const firstLine = lines[0].trim();
  const hasNewline = lines.length > 1;

  // JSON — try parsing when it looks like a JSON container.
  if (
    (/^[{[]/.test(text) && /[}\]]$/.test(text)) ||
    /^"[^"\n]+"\s*:/.test(text)
  ) {
    try {
      JSON.parse(text);
      return "json";
    } catch {
      // Fall through to the other heuristics.
    }
  }

  // Diff
  if (/^(diff --git|@@ .* @@|[+-]{3} )/m.test(text)) return "diff";

  // Shell / command snippets
  const shellCommands =
    /^(?:\$ |sudo |npm |pnpm |yarn |npx |bun |deno |git |cd |ls\b|cat |echo |curl |wget |docker |kubectl |export |brew |python |node |chmod |mkdir |rm |cp |mv |grep |rg |sed |awk |ssh |make\b|just\b|cargo |go |rustc |tsc |vite |sh |bash )/;
  if (
    lines.every((l) => !l.trim() || shellCommands.test(l.trim()) || /^\s*#/.test(l)) &&
    (shellCommands.test(firstLine) || /^\$ /.test(firstLine))
  ) {
    return "bash";
  }
  if (
    !options.inline &&
    /\s(?:&&|\|\|)\s/.test(text) &&
    shellCommands.test(firstLine)
  ) {
    return "bash";
  }
  if (/^[\w./-]+\s+--?[a-zA-Z]/.test(firstLine)) return "bash";

  // SQL
  if (
    /\b(?:SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+(?:TABLE|INDEX|VIEW)|ALTER\s+TABLE|DROP\s+TABLE)\b/i.test(
      text,
    )
  ) {
    return "sql";
  }

  // Rust
  if (
    /\b(?:fn\s+\w+|let\s+mut\b|impl\b|use\s+std::|println!|eprintln!|pub\s+fn|#\[derive\()/.test(
      text,
    )
  ) {
    return "rust";
  }

  // Go
  if (
    /\b(?:package\s+main|func\s+\w+\s*\(|fmt\.|go\s+func|defer\s+)/.test(text)
  ) {
    return "go";
  }

  // Python
  if (
    /^(?:def |class |from .* import |import |@\w+|if __name__)/m.test(text) ||
    /\bprint\(/.test(text) && /:\s*$/m.test(text)
  ) {
    return "python";
  }

  // C / C++
  if (/^\s*#include\s*[<"]/.test(text) || /\b(?:std::|printf\(|cout\s*<<)/.test(text)) {
    return /\b(?:std::|cout\s*<<|vector<|string\b)/.test(text) ? "cpp" : "c";
  }

  // HTML / XML
  if (/^<\/?[a-zA-Z][\w:-]*(?:\s[^>]*)?>/.test(text) || /^<!--[\s\S]*-->$/.test(text)) {
    return /^<\?xml\b/i.test(text) ? "xml" : "html";
  }

  // CSS / SCSS
  if (
    /^[.#@]?[\w-]+(?:\s*,\s*[.#@]?[\w-]+)*\s*\{[\s\S]*:[^;]+;?[\s\S]*\}$/.test(
      text,
    ) &&
    /(?:color|background|display|margin|padding|font|width|height|flex|grid)\s*:/.test(
      text,
    )
  ) {
    return /\$[\w-]+\s*:/.test(text) || /@mixin|@include/.test(text)
      ? "scss"
      : "css";
  }

  // YAML
  if (
    !options.inline &&
    lines.length > 1 &&
    lines.every(
      (l) =>
        !l.trim() ||
        /^\s*(?:#.*|-\s|[A-Za-z0-9_.-]+\s*:)/.test(l) ||
        /^\s{2,}\S/.test(l),
    ) &&
    lines.some((l) => /^[A-Za-z0-9_.-]+\s*:/.test(l))
  ) {
    return "yaml";
  }

  // TypeScript vs JavaScript
  const looksTs =
    /\b(?:interface|type)\s+\w+\s*(?:=|\{|<)/.test(text) ||
    /:\s*(?:string|number|boolean|void|unknown|any|never)\b/.test(text) ||
    /\bas\s+const\b/.test(text) ||
    /\benum\s+\w+/.test(text);
  const looksJs =
    /\b(?:const|let|var|function|class|return|import|export|async|await|new)\b/.test(
      text,
    ) ||
    /=>/.test(text) ||
    /\bconsole\.\w+\(/.test(text) ||
    /\brequire\(/.test(text);

  if (looksTs) return /\b(?:JSX|<\/?[A-Z][\w.]*)/.test(text) ? "tsx" : "typescript";
  if (looksJs) return /<\/?[A-Z][\w.]*|return\s*\(?\s*</.test(text) ? "jsx" : "javascript";

  // Inline snippets: common shell-looking tokens (paths, flags, env vars).
  if (options.inline) {
    if (/^(?:\.{0,2}\/|~\/|--?[a-zA-Z]|[A-Z_]+=\S+)/.test(text)) return "bash";
    if (/^[a-z0-9_-]+\s+[a-z0-9_./-]+/i.test(text) && /\s--?/.test(text)) {
      return "bash";
    }
  }

  return "text";
}
