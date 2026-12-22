import { findChildren } from "@tiptap/core";
import CodeBlock from "@tiptap/extension-code-block";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { HighlighterCore } from "shiki/core";
import ShikiCodeBlockView from "./ShikiCodeBlockView";
import {
  getShikiHighlighter,
  resolveShikiLanguage,
  SHIKI_THEMES,
} from "~/lib/shiki";

const shikiPluginKey = new PluginKey<DecorationSet>("shikiCodeBlock");

/** Convert Shiki's dual-theme token style object into CSS custom properties. */
function tokenStyle(htmlStyle: Record<string, string>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(htmlStyle)) {
    // codeToTokens emits `color` for the light theme and `--shiki-dark` for
    // the dark theme. Normalize to CSS vars so app.css can switch themes.
    if (key === "color") parts.push(`--shiki-light:${value}`);
    else parts.push(`${key}:${value}`);
  }
  return parts.join(";");
}

function pushTokenDecorations(
  decorations: Decoration[],
  highlighter: HighlighterCore,
  code: string,
  lang: string,
  base: number,
  max: number,
) {
  let tokens;
  try {
    tokens = highlighter.codeToTokens(code, {
      lang,
      themes: SHIKI_THEMES,
    }).tokens;
  } catch {
    return;
  }

  for (const line of tokens) {
    for (const token of line) {
      const len = token.content.length;
      if (!len || !token.htmlStyle) continue;
      const from = token.offset;
      const to = from + len;
      if (from < 0 || to > max) continue;
      const style = tokenStyle(token.htmlStyle as Record<string, string>);
      if (!style) continue;
      decorations.push(
        Decoration.inline(base + from, base + to, {
          class: "shiki-token",
          style,
        }),
      );
    }
  }
}

function getDecorations(
  doc: ProseMirrorNode,
  name: string,
  highlighter: HighlighterCore,
): DecorationSet {
  const decorations: Decoration[] = [];

  // Fenced code blocks.
  for (const block of findChildren(doc, (node) => node.type.name === name)) {
    const code = block.node.textContent;
    if (!code) continue;
    const lang = resolveShikiLanguage(
      highlighter,
      block.node.attrs.language,
      code,
    );
    pushTokenDecorations(
      decorations,
      highlighter,
      code,
      lang,
      block.pos + 1,
      block.node.nodeSize - 2,
    );
  }

  // Inline code spans (text nodes carrying the `code` mark). Always
  // auto-detect the language from the snippet.
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const hasCodeMark = node.marks.some((mark) => mark.type.name === "code");
    if (!hasCodeMark) return;
    const code = node.text;
    const lang = resolveShikiLanguage(highlighter, null, code);
    pushTokenDecorations(
      decorations,
      highlighter,
      code,
      lang,
      pos,
      code.length,
    );
  });

  return DecorationSet.create(doc, decorations);
}

function createShikiPlugin(name: string): Plugin<DecorationSet> {
  let highlighter: HighlighterCore | null = null;

  const build = (doc: ProseMirrorNode) =>
    highlighter ? getDecorations(doc, name, highlighter) : DecorationSet.empty;

  const plugin: Plugin<DecorationSet> = new Plugin<DecorationSet>({
    key: shikiPluginKey,
    state: {
      init: (_config, state) => build(state.doc),
      apply: (tr, old, _oldState, newState) => {
        if (tr.getMeta(shikiPluginKey)?.refresh) return build(newState.doc);
        if (tr.docChanged && highlighter) return build(newState.doc);
        return old;
      },
    },
    props: {
      decorations(state) {
        return shikiPluginKey.getState(state) ?? DecorationSet.empty;
      },
    },
    view(editorView) {
      let destroyed = false;
      getShikiHighlighter()
        .then((h) => {
          if (destroyed) return;
          highlighter = h;
          editorView.dispatch(
            editorView.state.tr.setMeta(shikiPluginKey, { refresh: true }),
          );
        })
        .catch((err) => {
          console.error("[blog] Shiki highlighter failed to load", err);
        });

      return {
        destroy() {
          destroyed = true;
        },
      };
    },
  });

  return plugin;
}

export const ShikiCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(ShikiCodeBlockView);
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      createShikiPlugin(this.name),
    ];
  },
});
