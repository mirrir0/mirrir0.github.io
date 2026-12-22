import { useEffect, useRef, useState } from "react";
import katex from "katex";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";

interface MathDialogProps {
  open: boolean;
  mode: "inline" | "block";
  initialLatex?: string;
  editing?: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (latex: string) => void;
}

export function MathDialog({
  open,
  mode,
  initialLatex = "",
  editing = false,
  onOpenChange,
  onSubmit,
}: MathDialogProps) {
  const [latex, setLatex] = useState(initialLatex);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      setLatex(initialLatex);
      const timer = setTimeout(() => textareaRef.current?.focus(), 0);
      return () => clearTimeout(timer);
    }
  }, [open, initialLatex]);

  const trimmed = latex.trim();

  let preview = "";
  let previewError = false;
  if (trimmed) {
    try {
      preview = katex.renderToString(trimmed, {
        displayMode: mode === "block",
        throwOnError: true,
      });
    } catch {
      previewError = true;
    }
  }

  const handleSubmit = () => {
    if (!trimmed) return;
    onSubmit(trimmed);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {editing ? "Edit" : "Add"} {mode === "block" ? "Block" : "Inline"} Math
          </DialogTitle>
          <DialogDescription>
            Enter LaTeX. {mode === "block" ? "Use $$…$$ when editing markdown." : "Use $…$ when editing markdown."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
          className="space-y-3"
        >
          <textarea
            ref={textareaRef}
            value={latex}
            onChange={(e) => setLatex(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            rows={mode === "block" ? 4 : 2}
            placeholder={mode === "block" ? "\\sum_{i=1}^n i = \\frac{n(n+1)}{2}" : "\\alpha + \\beta"}
            spellCheck={false}
            className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-sm shadow-none transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          {trimmed && (
            <div className="overflow-x-auto rounded-md border border-border px-3 py-2 text-sm"
              style={{ background: "var(--color-background-secondary, oklch(0.205 0 0))" }}>
              {previewError ? (
                <span className="font-mono text-destructive">Invalid LaTeX</span>
              ) : (
                <span dangerouslySetInnerHTML={{ __html: preview }} />
              )}
            </div>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleSubmit} disabled={!trimmed}>
            {editing ? "Update" : "Insert"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
