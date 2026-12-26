import { preview } from "vite";
import { chromium } from "playwright-core";
/** Serves the built prototype on localhost and opens the installed Edge or Chrome. Nothing is downloaded. */
export async function start() {
  const server = await preview({ preview: { host: "127.0.0.1", port: 4199, open: false }, logLevel: "error" });
  let browser;
  for (const channel of ["msedge", "chrome"]) { try { browser = await chromium.launch({ channel }); break; } catch { /* try next */ } }
  if (!browser) throw new Error("Install Microsoft Edge or Google Chrome to run the tests.");
  return { url: server.resolvedUrls.local[0], browser, stop: async () => { await browser.close(); server.httpServer.closeAllConnections?.(); await server.close(); } };
}
export const sample = async (p, name) => { await p.getByRole("button", { name: "Prototype", exact: true }).click(); await p.getByRole("dialog", { name: "Prototype controls" }).getByRole("button", { name }).click(); };
export const tool = async (p, name) => { await p.getByRole("navigation").getByRole("button", { name: /^Tools/ }).click(); await p.getByRole("main").getByRole("button", { name }).first().click(); };
