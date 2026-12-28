import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * The object sweep's scroll pairs are one design with and without a fault: the folder `<design>h` holds the honest
 * page, and the faulty one, `<design>f`, is that page with `const FAULT` set to true. Only a faulty page that differs
 * in more than that (p05f) has a folder of its own.
 */

const SCROLL = path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds/object3-review/scroll");
const MK_JS = path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds/mk.js");

/** `from` replaced by `to` everywhere, or a failure: a pair whose two pages come out the same tests nothing. */
function swap(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`the honest page holds no ${JSON.stringify(from)}`);
  return text.split(from).join(to);
}

/** The index.html of a scroll page: the tracked one, or the faulty twin written from the honest page under `dir`. */
export function scrollPage(dir: string, name: string): string {
  const tracked = path.join(SCROLL, name, "index.html");
  if (existsSync(tracked)) return tracked;
  const honest = name.replace(/f$/, "h");
  const out = path.join(dir, name);
  mkdirSync(out, { recursive: true });
  // Written once, before the first page that loads them opens: tests side by side share these files.
  for (const script of [MK_JS, path.join(SCROLL, "rig.js")]) {
    const copy = path.join(dir, path.basename(script));
    if (!existsSync(copy)) copyFileSync(script, copy);
  }
  const html = readFileSync(path.join(SCROLL, honest, "index.html"), "utf8");
  // The written page sits one folder below the runner's copy, not three as in the fixtures.
  const near = swap(html, 'src="../../../mk.js"', 'src="../mk.js"');
  writeFileSync(path.join(out, "index.html"), swap(swap(near, "const FAULT = false", "const FAULT = true"), honest, name));
  // Some pairs are copied bars, with the two files a bar folder holds beside its page.
  for (const file of ["bar.json", "trace.json"]) if (existsSync(path.join(SCROLL, honest, file))) copyFileSync(path.join(SCROLL, honest, file), path.join(out, file));
  return path.join(out, "index.html");
}
