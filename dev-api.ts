/**
 * dev-api.ts — Vite plugin that runs the draft backend alongside `vite dev`.
 *
 * The SPA's draft routes (/drafts, /draft/:slug) talk to the REST API + SSE
 * stream in server.http.ts. Vite only serves the SPA, so a bare `vite` left
 * every /api/* call and the /api/events EventSource with nothing to connect to.
 *
 * This plugin spawns `tsx server.http.ts` as a child of the dev server and
 * kills it on shutdown, so `pnpm run dev` is still one command. The companion
 * `server.proxy` entry in vite.config.ts forwards /api/* to it.
 *
 * Two cases where it deliberately does nothing:
 *   - Under ano-server (ANO_MODE set): ano-server runs server.http.ts itself as
 *     its serve block, and injects __ANO__.serveBase so the panel's API calls
 *     bypass vite entirely. Spawning here would just fight it for the port.
 *   - When API_PORT is already listening: someone is running the backend by
 *     hand (`pnpm serve:mcp:http`), so adopt it rather than crash on EADDRINUSE.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** server.http.ts's own default (PORT ?? 3001) — kept in sync by hand. */
export const API_PORT = 3001;

/** Resolves true if something is already accepting connections on `port`. */
function isListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    const done = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(300);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

export function devApiPlugin(): Plugin {
  let child: ChildProcess | undefined;

  const stop = () => {
    child?.kill("SIGTERM");
    child = undefined;
  };

  return {
    name: "blog-dev-api",
    apply: "serve",

    async configureServer(server) {
      if (process.env.ANO_MODE) return;

      if (await isListening(API_PORT)) {
        console.log(`[blog-dev-api] reusing backend already on :${API_PORT}`);
        return;
      }

      child = spawn("npx", ["tsx", "server.http.ts"], {
        cwd: __dirname,
        env: { ...process.env, PORT: String(API_PORT) },
        stdio: ["ignore", "inherit", "inherit"],
      });

      child.on("error", (err) => {
        console.error(`[blog-dev-api] failed to start backend:`, err);
        child = undefined;
      });
      child.on("exit", (code) => {
        if (code) console.error(`[blog-dev-api] backend exited with code ${code}`);
        child = undefined;
      });

      // Vite has no SIGINT handler of its own — it relies on node's default
      // "terminate" behaviour, which node disables as soon as *any* SIGINT
      // listener is registered. So reap the child, then re-raise: `once` has
      // already removed this listener, so the re-raised signal hits the
      // default and vite exits as it did before. Without the re-raise, Ctrl+C
      // stops the backend and leaves vite running.
      const onSignal = (signal: NodeJS.Signals) => {
        stop();
        process.kill(process.pid, signal);
      };
      server.httpServer?.once("close", stop);
      process.once("exit", stop);
      process.once("SIGINT", () => onSignal("SIGINT"));
      process.once("SIGTERM", () => onSignal("SIGTERM"));
    },
  };
}
