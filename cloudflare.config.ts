import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "anomalous-blog",
    compatibilityDate: "2026-12-19",
    // The built site (dist/) is a client-side React Router SPA, so unmatched
    // paths should serve index.html instead of a 404 page.
    assets: {
      notFoundHandling: "single-page-application",
    },
    domains: ["mirrir.net", "www.mirrir.net"],
    workersDev: true,
  },
});
