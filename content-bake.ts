/**
 * content-bake.ts — Vite plugin that bakes static content into the build.
 *
 * Reads content/posts/*.md at dev-start and build-start, renders each
 * to HTML (via marked), and generates src/content-data.ts with all
 * baked post metadata + HTML.
 *
 * Content is always baked (dev and prod). The SPA never fetches
 * from an API at runtime — it reads bakedPosts directly.
 *
 * Uses gray-matter + marked directly (not @anomalous/blog-shared) because
 * vite.config.ts plugins run in Node.js and workspace .ts source exports
 * aren't resolvable via ESM before their own build step.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const __dirname = dirname(fileURLToPath(import.meta.url));
const POSTS_DIR = join(__dirname, "content", "posts");

async function bakeContent(): Promise<string> {
  const { default: matter } = await import("gray-matter");
  const { Marked } = await import("marked");
  const { createHighlighter, bundledLanguages } = await import("shiki");
  const katex = (await import("katex")).default;
  const { detectLanguage } = await import("./app/lib/shiki-detect.ts");
  const {
    normalizeShikiLanguage,
    SHIKI_COMMON_LANGUAGES,
    SHIKI_THEMES,
  } = await import("./app/lib/shiki-config.ts");

  if (!existsSync(POSTS_DIR)) {
    console.warn(`[blog-content-bake] No posts directory at ${POSTS_DIR}`);
    return generateModule([]);
  }

  const files = readdirSync(POSTS_DIR).filter((f) => f.endsWith(".md"));
  console.log(`[blog-content-bake] Baking ${files.length} posts...`);

  const rawPosts = files.map((file) => {
    const slug = file.replace(/\.md$/, "");
    const raw = readFileSync(join(POSTS_DIR, file), "utf-8");
    const { data, content } = matter(raw);
    return { slug, data, content };
  });

  // Collect fence languages up front so the highlighter is initialized once
  // with every language the published posts actually use (plus the common
  // auto-detect candidates).
  const fenceLangs = new Set<string>(SHIKI_COMMON_LANGUAGES);
  for (const post of rawPosts) {
    const re = /^ {0,3}(?:```|~~~)\s*([^\s`]+)/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(post.content))) {
      const lang = normalizeShikiLanguage(m[1]);
      if (lang === "text" || lang in bundledLanguages) fenceLangs.add(lang);
    }
  }

  const highlighter = await createHighlighter({
    themes: [SHIKI_THEMES.light, SHIKI_THEMES.dark],
    langs: [...fenceLangs],
  });

  const escapeHtml = (value: string) =>
    value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const tokenStyleAttr = (htmlStyle: Record<string, string>) => {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(htmlStyle)) {
      if (key === "color") parts.push(`--shiki-light:${value}`);
      else parts.push(`${key}:${value}`);
    }
    return parts.join(";");
  };

  const renderInlineTokens = (code: string, lang: string) => {
    const tokens = highlighter.codeToTokens(code, {
      lang: lang as never,
      themes: SHIKI_THEMES,
    }).tokens;
    return tokens
      .map((line) =>
        line
          .map((token) => {
            const style = tokenStyleAttr(
              (token.htmlStyle ?? {}) as Record<string, string>,
            );
            const content = escapeHtml(token.content);
            return style
              ? `<span class="shiki-token" style="${style}">${content}</span>`
              : content;
          })
          .join(""),
      )
      .join("\n");
  };

  const resolveBakeLang = (lang: string | null | undefined, code: string) => {
    const requested = lang?.trim();
    let resolved = requested
      ? normalizeShikiLanguage(requested)
      : detectLanguage(code);
    if (!(resolved === "text" || resolved in bundledLanguages)) {
      resolved = detectLanguage(code);
    }
    return resolved === "text" || resolved in bundledLanguages ? resolved : "text";
  };

  const blockMathExtension = {
    name: "blockMath",
    level: "block" as const,
    start(src: string) {
      const index = src.indexOf("$$");
      return index < 0 ? undefined : index;
    },
    tokenizer(src: string) {
      const match = /^[ \t]*\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src);
      if (!match) return undefined;
      return {
        type: "blockMath",
        raw: match[0],
        text: match[1].trim(),
      };
    },
    renderer(token: { text: string }) {
      return `<div class="math-block">${katex.renderToString(token.text, {
        displayMode: true,
        throwOnError: false,
      })}</div>`;
    },
  };

  const inlineMathExtension = {
    name: "inlineMath",
    level: "inline" as const,
    start(src: string) {
      const index = src.indexOf("$");
      return index < 0 ? undefined : index;
    },
    tokenizer(src: string) {
      const match = /^\$(?!\$)((?:\\.|[^$\\\n])+?)\$(?!\$)/.exec(src);
      if (!match) return undefined;
      return {
        type: "inlineMath",
        raw: match[0],
        text: match[1].trim(),
      };
    },
    renderer(token: { text: string }) {
      return `<span class="math-inline">${katex.renderToString(token.text, {
        displayMode: false,
        throwOnError: false,
      })}</span>`;
    },
  };

  const marked = new Marked({
    extensions: [blockMathExtension, inlineMathExtension],
    renderer: {
      code(token) {
        const lang = resolveBakeLang(token.lang, token.text);
        const html = highlighter.codeToHtml(token.text, {
          lang,
          themes: SHIKI_THEMES,
          defaultColor: false,
        });
        return `<div class="code-block-shell">${html}</div>`;
      },
      codespan(token) {
        const lang = resolveBakeLang(null, token.text);
        return `<code class="shiki-inline">${renderInlineTokens(token.text, lang)}</code>`;
      },
    },
  });

  const posts: Array<{
    slug: string; title: string; date: string; description: string; tags: string[]; content: string;
  }> = [];

  for (const { slug, data, content } of rawPosts) {
    const html = await marked.parse(content);

    posts.push({
      slug,
      title: (data.title as string) ?? slug,
      date: (data.date as string) ?? new Date().toISOString(),
      description: (data.description as string) ?? "",
      tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
      content: html,
    });

    console.log(`[blog-content-bake]   ${slug}`);
  }

  posts.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return generateModule(posts);
}

function generateModule(posts: Array<{
  slug: string; title: string; date: string; description: string; tags: string[]; content: string;
}>): string {
  const json = JSON.stringify(posts);
  return `// Auto-generated by blog-content-bake Vite plugin.
// Contains all published blog posts rendered to HTML.
// Re-generated on dev-start and build-start.

export interface BakedPost {
  slug: string;
  title: string;
  date: string;
  description: string;
  tags: string[];
  content: string; // rendered HTML
}

export const bakedPosts: BakedPost[] = ${json};
`;
}

export function contentBakePlugin(): Plugin {
  return {
    name: "blog-content-bake",
    enforce: "pre",

    async buildStart() {
      const outPath = join(__dirname, "src", "content-data.ts");
      mkdirSync(dirname(outPath), { recursive: true });

      try {
        const code = await bakeContent();
        writeFileSync(outPath, code, "utf-8");
      } catch (err) {
        console.error(`[blog-content-bake] Bake failed, using empty:`, err);
        writeFileSync(outPath, generateModule([]), "utf-8");
      }
    },

    configureServer() {
      // Also bake on dev start so the SPA has content immediately.
      // buildStart fires during dev's internal bundling too, but the
      // timing varies. configureServer gives a guaranteed first bake.
      const outPath = join(__dirname, "src", "content-data.ts");
      mkdirSync(dirname(outPath), { recursive: true });
      bakeContent()
        .then((code) => writeFileSync(outPath, code, "utf-8"))
        .catch((err) => {
          console.error(`[blog-content-bake] Dev bake failed:`, err);
          writeFileSync(outPath, generateModule([]), "utf-8");
        });
    },
  };
}
