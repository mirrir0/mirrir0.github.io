/**
 * api-helpers.ts — API fetch utility for the blog panel.
 *
 * Under ano-server, __ANO__.serveBase is injected and API calls go straight to
 * the backend process (server.http.ts) through the host proxy.
 *
 * Under a bare `pnpm run dev` there is no __ANO__, so BASE is "" and calls are
 * same-origin against vite, which forwards /api/* to server.http.ts (see the
 * proxy in vite.config.ts and dev-api.ts, which starts that process).
 */
const ANO = (window as any).__ANO__ || {};
const BASE = ANO.serveBase || "";

export async function callApi(path: string, opts?: { method?: string; body?: unknown }): Promise<unknown> {
  const url = BASE + path;
  const r = await fetch(url, {
    method: opts?.method ?? "GET",
    headers: opts?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await r.json();
  if (!r.ok) throw new Error(`API ${path}: ${r.status}`);
  return json;
}
