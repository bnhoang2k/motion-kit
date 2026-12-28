import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { serveFrom } from "../../src/gate/harness.ts";

const MODULES = path.resolve(import.meta.dirname, "../../node_modules");
/** A library on the CDN: `https://cdn.jsdelivr.net/npm/<name>@<version>/`. */
const CDN = /https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[\w.-]+\/)?[\w.-]+)@([\w.-]+)\//g;

/**
 * The libraries `html` loads from the CDN come from node_modules instead, so its gate needs no network. The page pins a
 * version, and the kit installs the same one: a page left behind by an upgrade throws here, by name.
 */
export function serveInstalled(html: string): void {
  for (const [url, name, version] of html.matchAll(CDN)) {
    const manifest = path.join(MODULES, name!, "package.json");
    const installed = existsSync(manifest) ? (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version : "none";
    if (installed !== version) throw new Error(`the page loads ${name}@${version} from the CDN, and node_modules has ${installed}; pin the page to the version the kit installs`);
    serveFrom(url, realpathSync(path.dirname(manifest)));
  }
}
