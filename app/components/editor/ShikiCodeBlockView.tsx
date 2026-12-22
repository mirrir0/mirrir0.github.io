import {
  NodeViewWrapper,
  NodeViewContent,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { normalizeShikiLanguage, SHIKI_LANGUAGE_OPTIONS } from "~/lib/shiki-config";

export default function ShikiCodeBlockView({
  node,
  updateAttributes,
}: ReactNodeViewProps) {
  const hasLanguage = Boolean(node.attrs.language);
  const normalized = hasLanguage ? normalizeShikiLanguage(node.attrs.language) : "auto";
  const value = SHIKI_LANGUAGE_OPTIONS.some((o) => o.value === normalized)
    ? normalized
    : "auto";

  return (
    <NodeViewWrapper className="code-block-shell">
      <pre className="shiki-block">
        <NodeViewContent<"code"> as="code" />
      </pre>
      <select
        className="shiki-language-select"
        contentEditable={false}
        value={value}
        aria-label="Code block language"
        onChange={(e) =>
          updateAttributes({
            language: e.target.value === "auto" ? null : e.target.value,
          })
        }
        onMouseDown={(e) => e.stopPropagation()}
      >
        {SHIKI_LANGUAGE_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </NodeViewWrapper>
  );
}
