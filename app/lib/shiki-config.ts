/**
 * Shared Shiki theme configuration used by the build-time published-post
 * renderer (content-bake.ts) and the browser editor highlighter.
 */
export const SHIKI_THEMES = {
  light: "github-light-default",
  dark: "vitesse-black",
} as const;

/** Background/foreground fallbacks matching the two Shiki themes. */
export const SHIKI_LIGHT_BG = "#ffffff";
export const SHIKI_DARK_BG = "#000000";
export const SHIKI_LIGHT_FG = "#1f2328";
export const SHIKI_DARK_FG = "#dbd7ca";

/** Normalize a markdown fence language to a Shiki language id/alias. */
export const SHIKI_LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  py: "python",
  rb: "ruby",
  rs: "rust",
  yml: "yaml",
  md: "markdown",
  dockerfile: "dockerfile",
  docker: "dockerfile",
  plaintext: "text",
  plain: "text",
  txt: "text",
};

export function normalizeShikiLanguage(lang?: string | null): string {
  if (!lang) return "text";
  const normalized = lang.toLowerCase().trim();
  return SHIKI_LANGUAGE_ALIASES[normalized] ?? normalized;
}


/** Languages the editor/bake highlighter preloads (also used for auto-detect). */
export const SHIKI_COMMON_LANGUAGES = [
  "javascript",
  "typescript",
  "jsx",
  "tsx",
  "json",
  "bash",
  "shell",
  "console",
  "python",
  "rust",
  "go",
  "sql",
  "html",
  "css",
  "scss",
  "markdown",
  "yaml",
  "toml",
  "diff",
  "c",
  "cpp",
  "java",
  "kotlin",
  "swift",
  "ruby",
  "php",
  "lua",
  "dockerfile",
  "graphql",
  "xml",
  "ini",
  "zig",
  "hcl",
  "prisma",
  "svelte",
  "vue",
];

/** Languages selectable from the editor's code-block dropdown. */
export const SHIKI_LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "auto", label: "auto" },
  { value: "text", label: "plain text" },
  { value: "typescript", label: "typescript" },
  { value: "javascript", label: "javascript" },
  { value: "tsx", label: "tsx" },
  { value: "jsx", label: "jsx" },
  { value: "json", label: "json" },
  { value: "bash", label: "bash" },
  { value: "shell", label: "shell" },
  { value: "console", label: "console" },
  { value: "python", label: "python" },
  { value: "rust", label: "rust" },
  { value: "go", label: "go" },
  { value: "sql", label: "sql" },
  { value: "html", label: "html" },
  { value: "css", label: "css" },
  { value: "scss", label: "scss" },
  { value: "markdown", label: "markdown" },
  { value: "yaml", label: "yaml" },
  { value: "toml", label: "toml" },
  { value: "diff", label: "diff" },
  { value: "c", label: "c" },
  { value: "cpp", label: "cpp" },
  { value: "java", label: "java" },
  { value: "kotlin", label: "kotlin" },
  { value: "swift", label: "swift" },
  { value: "ruby", label: "ruby" },
  { value: "php", label: "php" },
  { value: "lua", label: "lua" },
  { value: "dockerfile", label: "dockerfile" },
  { value: "graphql", label: "graphql" },
  { value: "xml", label: "xml" },
  { value: "ini", label: "ini" },
  { value: "zig", label: "zig" },
  { value: "hcl", label: "hcl" },
  { value: "prisma", label: "prisma" },
  { value: "svelte", label: "svelte" },
  { value: "vue", label: "vue" },
];
