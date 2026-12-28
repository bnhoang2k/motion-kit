import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

/**
 * A stand-in for Chromium, for a test of the gate that needs a page's own scripts but no pixels. It takes the place of the
 * `playwright` module (`vi.mock("playwright", () => import("./stand-in.ts"))`), so openPage and every rule run as they are:
 * the harness's init script and the page's classic scripts run in node:vm, in real time, over a small DOM. What a page draws
 * is not there (a box is 0 by 0, a screenshot throws), so `drawn` and a page that reads its layout belong in test/bars.
 */

const FRAME = 1000 / 60;

type Listener = (e: { type: string }) => void;

class Target {
  readonly listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, f: Listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(f));
  }
  removeEventListener(type: string, f: Listener) {
    this.listeners.get(type)?.delete(f);
  }
  dispatchEvent(e: { type: string }) {
    for (const f of [...(this.listeners.get(e.type) ?? [])]) f(e);
    return true;
  }
}

class Element extends Target {
  children: Element[] = [];
  className = "";
  readonly style: Record<string, string> = {};
  readonly tag: string;
  readonly attrs: Record<string, string>;
  id: string;
  content: string | undefined;
  constructor(tag: string, attrs: Record<string, string> = {}) {
    super();
    this.tag = tag;
    this.attrs = attrs;
    this.id = attrs.id ?? "";
    this.content = attrs.content;
  }
  appendChild(e: Element) {
    this.children.push(e);
    return e;
  }
  getBoundingClientRect() {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
}

class Document extends Target {
  readonly body = new Element("body");
  readonly elements: Element[] = [];
  // On the prototype, as in a browser: the gate hides a page by an own property over it, and deletes that to show it again.
  get hidden() {
    return false;
  }
  createElement(tag: string) {
    return new Element(tag);
  }
  getElementById(id: string) {
    return this.elements.find((e) => e.id === id) ?? null;
  }
  /** `.name`, the one form the built pages' scripts ask for. */
  querySelectorAll(selector: string) {
    return this.elements.filter((e) => e.attrs.class?.split(" ").includes(selector.slice(1)));
  }
  /** `tag[name="value"]`, the one form the fixtures' scripts ask for. */
  querySelector(selector: string) {
    const [, tag, name, value] = /^(\w+)\[([\w-]+)="([^"]*)"\]$/.exec(selector) ?? [];
    return this.elements.find((e) => e.tag === tag && e.attrs[name!] === value) ?? null;
  }
}

/** The elements a page's HTML opens, in order, with their attributes. */
const elementsIn = (html: string) =>
  [...html.matchAll(/<(\w+)((?:\s+[\w-]+="[^"]*")*)\s*\/?>/g)].map(([, tag, rest]) => {
    const attrs = Object.fromEntries([...rest!.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v] as const));
    return new Element(tag!, attrs);
  });

type Evaluated = string | ((arg: unknown) => unknown);

function newPage(inits: string[], reduce: boolean) {
  const handlers = new Map<string, ((x: unknown) => void)[]>();
  const emit = (event: string, x: unknown) => handlers.get(event)?.forEach((f) => f(x));
  const timers = new Set<NodeJS.Timeout>();
  const win = new Target();
  const document = new Document();
  let context: vm.Context | undefined;
  /** Runs a callback of the page's own: one that throws is a page error, as in a browser. */
  const own = (f: () => void) => {
    if (!context) return;
    try {
      f();
    } catch (e) {
      emit("pageerror", e);
    }
  };
  const after = (f: () => void, ms = 0) => {
    const t = setTimeout(() => (timers.delete(t), own(f)), ms);
    timers.add(t);
    return t;
  };
  const opened = performance.now();
  const now = () => performance.now() - opened;
  let frames = new Map<number, (ts: number) => void>();
  let lastId = 0;
  const frame = () => {
    const [due, ts] = [[...frames.values()], Math.floor(now() / FRAME) * FRAME];
    frames = new Map();
    for (const f of due) own(() => f(ts));
  };
  const globals = {
    document,
    innerWidth: 1280,
    innerHeight: 720,
    scrollY: 0,
    performance: { now },
    console: Object.fromEntries((["log", "error", "warn"] as const).map((k) => [k, (...args: unknown[]) => emit("console", { type: () => (k === "warn" ? "warning" : k), text: () => args.join(" ") })])),
    URLSearchParams,
    Event: class {
      readonly type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
    matchMedia: () => ({ matches: reduce }),
    reportError: (e: unknown) => emit("pageerror", e),
    setTimeout: after,
    clearTimeout: (t: NodeJS.Timeout) => clearTimeout(t),
    requestAnimationFrame: (f: (ts: number) => void) => {
      if (frames.size === 0) after(frame, FRAME - (now() % FRAME));
      frames.set(++lastId, f);
      return lastId;
    },
    cancelAnimationFrame: (id: number) => void frames.delete(id),
    addEventListener: (type: string, f: Listener) => win.addEventListener(type, f),
    /** The gate moves the body 200vh down to take the page off screen, and an observer is told within a frame or two. */
    IntersectionObserver: class {
      readonly seen: (entries: { isIntersecting: boolean }[]) => void;
      constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
        this.seen = seen;
      }
      observe() {
        let was: boolean | undefined;
        const look = () => {
          const isIntersecting = !document.body.style.translate;
          if (isIntersecting !== was) this.seen([{ isIntersecting }]);
          was = isIntersecting;
          after(look, FRAME);
        };
        look();
      }
    },
  };
  const spot = { x: 0, y: 0 };
  const pointer = async (type: string) => own(() => win.dispatchEvent({ type, clientX: spot.x, clientY: spot.y } as { type: string }));
  return {
    on: (event: string, f: (x: unknown) => void) => void handlers.set(event, [...(handlers.get(event) ?? []), f]),
    async goto(href: string) {
      const { pathname, search } = new URL(href);
      const file = fileURLToPath(new URL(pathname, "file://"));
      const html = readFileSync(file, "utf8");
      document.elements.push(...elementsIn(html));
      context = vm.createContext({ ...globals, location: { search } });
      vm.runInContext("var window = globalThis;", context);
      const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map(([, attrs, inline]) => {
        const src = /src="([^"]+)"/.exec(attrs!)?.[1];
        return src ? readFileSync(path.join(path.dirname(file), src), "utf8") : inline!;
      });
      for (const code of inits) vm.runInContext(code, context);
      for (const code of scripts) own(() => void vm.runInContext(code, context!));
    },
    async evaluate(f: Evaluated, arg?: unknown): Promise<unknown> {
      if (!context) throw new Error("the page is closed");
      const out = await (typeof f === "string" ? vm.runInContext(f, context) : (vm.runInContext(`(${String(f)})`, context) as (arg: unknown) => unknown)(arg));
      return out === undefined ? undefined : structuredClone(out);
    },
    mouse: {
      move: (x: number, y: number) => (Object.assign(spot, { x, y }), pointer("pointermove")),
      down: () => pointer("pointerdown"),
      up: () => pointer("pointerup"),
      wheel: () => pointer("wheel"),
    },
    close: () => {
      context = undefined;
      timers.forEach(clearTimeout);
    },
  };
}

function newContext({ reducedMotion }: { reducedMotion?: string }) {
  const inits: string[] = [];
  const pages: ReturnType<typeof newPage>[] = [];
  // There is no screen here: every screenshot is the same.
  const session = { send: async () => ({ data: "" }), detach: async () => {} };
  return {
    addInitScript: async ({ content }: { content: string }) => void inits.push(content),
    newPage: async () => {
      const page = newPage(inits, reducedMotion === "reduce");
      pages.push(page);
      return Object.assign(page, { context: () => ({ newCDPSession: async () => session, close: async () => page.close() }) });
    },
    close: async () => pages.forEach((p) => p.close()),
  };
}

/** The part of the `playwright` module the harness uses. */
export const chromium = { launch: async () => ({ newContext: async (options: { reducedMotion?: string }) => newContext(options), isConnected: () => true, close: async () => {} }) };
