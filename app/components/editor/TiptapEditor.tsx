import { useEditor, EditorContent } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { Markdown } from "@tiptap/markdown";
import EditorToolbar from "./EditorToolbar";
import { useEffect, useState } from "react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { ShikiCodeBlock } from "./shiki-code-block";
import { BlogInlineMath, BlogBlockMath } from "./math-extensions";
import { MathDialog } from "./MathDialog";
import { PDFLinkNode } from "./pdf-node";
import { SlashCommands } from "./slash-commands";
import { SuggestionMark } from "./suggestions/suggestion-mark";
import { DocumentPicker } from "./document-picker";

interface TiptapEditorProps {
  content: string; // markdown content
  onChange: (content: string) => void;
  // Surfaces the editor instance so the route can drive it (agent edits,
  // accept/reject). Called with the instance on ready and null on teardown.
  onEditor?: (editor: Editor | null) => void;
  // Sticky offset for the toolbar within its scroll container. The standalone
  // route scrolls under a ~120px fixed page header; the MCP panel scrolls inside
  // its own body and passes "0px" to avoid a dead gap above the toolbar.
  toolbarTop?: string;
}

export default function TiptapEditor({ content, onChange, onEditor, toolbarTop = "120px" }: TiptapEditorProps) {
  const [isDocPickerOpen, setIsDocPickerOpen] = useState(false);
  const [docPickerTab, setDocPickerTab] = useState<'search' | 'upload'>('search');
  const [mathDialog, setMathDialog] = useState<{
    open: boolean;
    mode: "inline" | "block";
    latex: string;
    pos: number;
    editing: boolean;
  }>({ open: false, mode: "inline", latex: "", pos: 0, editing: false });

  const openMathEditor = (node: ProseMirrorNode, pos: number) => {
    const mode = node.type.name === "blockMath" ? "block" : "inline";
    setMathDialog({
      open: true,
      mode,
      latex: (node.attrs.latex as string) ?? "",
      pos,
      editing: true,
    });
  };

  const openMathInsert = (mode: "inline" | "block") => {
    if (!editor) return;
    setMathDialog({
      open: true,
      mode,
      latex: "",
      pos: editor.state.selection.from,
      editing: false,
    });
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false, // Disable default code block, use ShikiCodeBlock instead
        link: { openOnClick: false }, // v3: Link is bundled in StarterKit
      }),
      ShikiCodeBlock.configure({
        HTMLAttributes: {
          class: "shiki-block",
        },
      }),
      BlogInlineMath.configure({
        onClick: openMathEditor,
        katexOptions: { throwOnError: false },
      }),
      BlogBlockMath.configure({
        onClick: openMathEditor,
        katexOptions: { throwOnError: false },
      }),
      Image,
      PDFLinkNode,
      SlashCommands,
      SuggestionMark,
      Markdown,
    ],
    content, // Parsed as markdown (see contentType below)
    contentType: "markdown", // v3 @tiptap/markdown: treat `content` as markdown
    immediatelyRender: false, // Fix SSR hydration warning
    // v3 disables per-transaction rerenders by default; EditorToolbar reads
    // editor.isActive()/can() during render, so opt back in to keep it live.
    shouldRerenderOnTransaction: true,
    onUpdate: ({ editor }) => {
      // v3 native markdown: Editor.getMarkdown() replaces the old
      // editor.storage.markdown.getMarkdown() from tiptap-markdown.
      onChange(editor.getMarkdown());
    },
  });

  // Slash commands / other UI can request the math dialog via event.
  useEffect(() => {
    if (!editor) return;
    const handler = (e: CustomEvent) => {
      const mode = e.detail?.mode === "block" ? "block" : "inline";
      setMathDialog({
        open: true,
        mode,
        latex: "",
        pos: editor.state.selection.from,
        editing: false,
      });
    };
    window.addEventListener("editor:open-math-dialog", handler as EventListener);
    return () => window.removeEventListener("editor:open-math-dialog", handler as EventListener);
  }, [editor]);

  const handleMathSubmit = (latex: string) => {
    if (!editor) return;
    const { mode, pos, editing } = mathDialog;
    if (editing) {
      if (mode === "block") {
        editor.chain().focus().updateBlockMath({ latex, pos }).run();
      } else {
        editor.chain().focus().updateInlineMath({ latex, pos }).run();
      }
    } else if (mode === "block") {
      editor.chain().focus().insertBlockMath({ latex, pos }).run();
    } else {
      editor.chain().focus().insertInlineMath({ latex, pos }).run();
    }
    setMathDialog((prev) => ({ ...prev, open: false }));
  };

  // Listen for slash command events to open document picker
  useEffect(() => {
    const handler = (e: CustomEvent) => {
      setDocPickerTab(e.detail.type === 'upload' ? 'upload' : 'search');
      setIsDocPickerOpen(true);
    };
    window.addEventListener('editor:open-document-picker', handler as EventListener);
    return () => window.removeEventListener('editor:open-document-picker', handler as EventListener);
  }, []);

  // Update editor content when prop changes externally (e.g. agent push, SSE).
  // emitUpdate:false prevents this programmatic set from echoing back through
  // onUpdate -> onChange -> autosave. v3 setContent emits updates by default.
  useEffect(() => {
    if (editor && content !== editor.getMarkdown()) {
      editor.commands.setContent(content, { contentType: "markdown", emitUpdate: false });
    }
  }, [content, editor]);

  // Surface the editor instance to the route (for agent edits + accept/reject).
  useEffect(() => {
    onEditor?.(editor ?? null);
    return () => onEditor?.(null);
  }, [editor, onEditor]);

  return (
    // max-w-3xl mx-auto matches the public app's reading column (panel.tsx),
    // so the editing measure equals the published measure.
    <div className="flex flex-col max-w-3xl mx-auto w-full">
      <div
        className="sticky z-10"
        style={{ top: toolbarTop, background: "var(--color-background-primary, oklch(0.155 0 0))" }}
      >
        <EditorToolbar
          editor={editor}
          onOpenDocumentPicker={() => setIsDocPickerOpen(true)}
          onInsertMath={openMathInsert}
        />
      </div>
      <div className="flex-1">
        {/* prose max-w-none provides typography plugin structure;
            blog-editor scopes all color/theme rules via app.css */}
        <EditorContent
          editor={editor}
          className="blog-editor prose max-w-none"
        />
      </div>
      <MathDialog
        open={mathDialog.open}
        mode={mathDialog.mode}
        initialLatex={mathDialog.latex}
        editing={mathDialog.editing}
        onOpenChange={(open) =>
          setMathDialog((prev) => ({ ...prev, open }))
        }
        onSubmit={handleMathSubmit}
      />
      <DocumentPicker
        isOpen={isDocPickerOpen}
        onClose={() => setIsDocPickerOpen(false)}
        defaultTab={docPickerTab}
        onSelect={(file: string, page?: number) => {
          editor?.commands.setPDFLink({ file, page: page ?? 1 });
          setIsDocPickerOpen(false);
        }}
      />
    </div>
  );
}
