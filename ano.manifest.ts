/**
 * ano.manifest.ts — app descriptor read by ano-server.
 *
 * Declared as a plain object against a local type rather than
 * @anomalous/sdk/manifest's defineApp: the SDK is not a dependency of this
 * repo, so importing it broke `pnpm typecheck` (and any bare `tsx`/vite load of
 * this file). The shape is the contract; the helper was only an identity
 * function over it.
 */
interface AnoManifest {
  version: number;
  type: string;
  label: string;
  devPort: number;
  dev: { command: string; installCommand?: string };
  mode: "panel" | "fullscreen";
  services?: Record<string, { type: string; tools?: string[] }>;
  needs?: string[];
  build?: { command: string; outputDir: string };
}

export default {
  version: 1,
  type: "blog",
  label: "Blog",
  devPort: 3040,

  dev: {
    command: "vite --port 3040",
    installCommand: "pnpm install",
  },

  mode: "panel",

  services: {
    mcp: {
      type: "mcp",
      tools: [
        "list_posts", "get_post", "list_tags", "get_posts_by_tag",
        "list_drafts", "get_draft", "save_draft", "create_draft",
        "delete_draft", "rename_draft", "publish_draft",
      ],
    },
  },

  needs: ["rpc", "theme", "navigation", "toasts"],

  build: {
    command: "pnpm build",
    outputDir: "dist",
  },
} satisfies AnoManifest;
