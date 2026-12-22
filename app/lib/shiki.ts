import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import githubLightDefault from "@shikijs/themes/github-light-default";
import vitesseBlack from "@shikijs/themes/vitesse-black";
import langJavaScript from "@shikijs/langs/javascript";
import langTypeScript from "@shikijs/langs/typescript";
import langJsx from "@shikijs/langs/jsx";
import langTsx from "@shikijs/langs/tsx";
import langJson from "@shikijs/langs/json";
import langBash from "@shikijs/langs/bash";
import langShell from "@shikijs/langs/shell";
import langConsole from "@shikijs/langs/console";
import langPython from "@shikijs/langs/python";
import langRust from "@shikijs/langs/rust";
import langGo from "@shikijs/langs/go";
import langSql from "@shikijs/langs/sql";
import langHtml from "@shikijs/langs/html";
import langCss from "@shikijs/langs/css";
import langScss from "@shikijs/langs/scss";
import langMarkdown from "@shikijs/langs/markdown";
import langYaml from "@shikijs/langs/yaml";
import langToml from "@shikijs/langs/toml";
import langDiff from "@shikijs/langs/diff";
import langC from "@shikijs/langs/c";
import langCpp from "@shikijs/langs/cpp";
import langJava from "@shikijs/langs/java";
import langKotlin from "@shikijs/langs/kotlin";
import langSwift from "@shikijs/langs/swift";
import langRuby from "@shikijs/langs/ruby";
import langPhp from "@shikijs/langs/php";
import langLua from "@shikijs/langs/lua";
import langDockerfile from "@shikijs/langs/dockerfile";
import langGraphql from "@shikijs/langs/graphql";
import langXml from "@shikijs/langs/xml";
import langIni from "@shikijs/langs/ini";
import langZig from "@shikijs/langs/zig";
import langHcl from "@shikijs/langs/hcl";
import langPrisma from "@shikijs/langs/prisma";
import langSvelte from "@shikijs/langs/svelte";
import langVue from "@shikijs/langs/vue";
import { normalizeShikiLanguage, SHIKI_THEMES } from "./shiki-config";
import { detectLanguage } from "./shiki-detect";

let highlighterPromise: Promise<HighlighterCore> | null = null;

/** Lazily create the browser Shiki highlighter (JS regex engine — no wasm). */
export function getShikiHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [githubLightDefault, vitesseBlack],
      langs: [
        langJavaScript,
        langTypeScript,
        langJsx,
        langTsx,
        langJson,
        langBash,
        langShell,
        langConsole,
        langPython,
        langRust,
        langGo,
        langSql,
        langHtml,
        langCss,
        langScss,
        langMarkdown,
        langYaml,
        langToml,
        langDiff,
        langC,
        langCpp,
        langJava,
        langKotlin,
        langSwift,
        langRuby,
        langPhp,
        langLua,
        langDockerfile,
        langGraphql,
        langXml,
        langIni,
        langZig,
        langHcl,
        langPrisma,
        langSvelte,
        langVue,
      ],
      engine: createJavaScriptRegexEngine(),
    });
  }
  return highlighterPromise;
}

/** Resolve a fence language to one the highlighter can actually render. */
export function resolveShikiLanguage(
  highlighter: HighlighterCore,
  lang?: string | null,
  code?: string,
): string {
  const requested = lang?.trim().toLowerCase();
  const normalized =
    !requested || requested === "auto"
      ? detectLanguage(code ?? "")
      : normalizeShikiLanguage(requested);
  const loaded = highlighter.getLoadedLanguages();
  if (loaded.includes(normalized)) return normalized;
  // Shiki exposes some aliases via getLoadedLanguages; also handle the
  // common aliases not covered by a loaded grammar.
  const fallbackAliases: Record<string, string> = {
    sh: "bash",
    shell: "bash",
    zsh: "bash",
    js: "javascript",
    ts: "typescript",
    py: "python",
    rb: "ruby",
    rs: "rust",
    yml: "yaml",
    md: "markdown",
  };
  const mapped = fallbackAliases[normalized] ?? normalized;
  if (loaded.includes(mapped)) return mapped;
  return "text";
}

export { SHIKI_THEMES };
