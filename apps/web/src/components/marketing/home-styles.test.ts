import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The public home does not load the product stylesheet (src/app/globals.css).
 * Its Tailwind (home.css) only scans the files listed in its @source lines.
 * A component the home can render that is not scanned would show up
 * unstyled, so this walks the home's import graph and checks every component
 * with class names is covered.
 */
const WEB = resolve(__dirname, "../../..");
const HOME_CSS = join(WEB, "src/components/marketing/home.css");
const ENTRY_POINTS = ["src/app/page.tsx", "src/app/ar/page.tsx", "src/app/layout.tsx", "src/app/error.tsx", "src/app/not-found.tsx"];

function resolveImport(specifier: string, from: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = join(WEB, "src", specifier.slice(2));
  else if (specifier.startsWith(".")) base = normalize(join(dirname(from), specifier));
  else return null;
  for (const candidate of [base, `${base}.tsx`, `${base}.ts`, join(base, "index.tsx"), join(base, "index.ts")]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Every file the home can render; `initial` leaves out what it only fetches later with `import()`. */
function homeGraph({ initial = false } = {}): string[] {
  const seen = new Set<string>();
  const stack = ENTRY_POINTS.map((entry) => join(WEB, entry));
  const importPattern = initial
    ? /(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]()/g
    : /(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(importPattern)) {
      const target = resolveImport(match[1] || match[2]!, file);
      if (target && !target.includes(".test.")) stack.push(target);
    }
  }
  return [...seen];
}

function scannedSources(): string[] {
  const css = readFileSync(HOME_CSS, "utf8");
  return [...css.matchAll(/@source\s+"([^"]+)";/g)].map((match) => resolve(dirname(HOME_CSS), match[1]!));
}

describe("the public home's stylesheet", () => {
  it("scans every component the home can render", () => {
    const sources = scannedSources();
    const covered = (file: string) => sources.some((source) => file === source || file.startsWith(`${source}/`));
    const components = homeGraph().filter((file) => file.endsWith(".tsx") && readFileSync(file, "utf8").includes("className"));
    expect(components.length).toBeGreaterThan(10);
    const missing = components.filter((file) => !covered(file)).map((file) => relative(WEB, file));
    expect(missing, "add these to the @source lines in src/components/marketing/home.css").toEqual([]);
  });

  it("never pulls the product stylesheet into the home", () => {
    const offenders = homeGraph()
      .filter((file) => /import\s+["'](?:@\/app\/|\.\/|\.\.\/)*globals\.css["']/.test(readFileSync(file, "utf8")))
      .map((file) => relative(WEB, file));
    expect(offenders).toEqual([]);
  });

  // A CSS module the home imports before its first paint is a render-blocking
  // stylesheet, and Next merges it with other screens' CSS modules (the sheet's
  // used to bring the sign-in, document and workspace loader styles along).
  // Motion the home only shows after an interaction is fetched with `import()`
  // (see src/components/motion/deferred-page-sheet.tsx).
  it("loads no CSS module before the home's first paint", () => {
    const offenders = homeGraph({ initial: true })
      .filter((file) => /from\s+["'][^"']+\.module\.css["']/.test(readFileSync(file, "utf8")))
      .map((file) => relative(WEB, file));
    expect(offenders).toEqual([]);
  });

  // The Turnstile widget is fetched with next/dynamic only when a site key is
  // set and the visitor touches the demo form. The key check stays in a tiny
  // module so the home's first load carries none of the widget.
  it("keeps the Turnstile widget out of the home's first load", () => {
    const initial = homeGraph({ initial: true }).map((file) => relative(WEB, file));
    expect(initial).not.toContain("src/components/public/turnstile-challenge.tsx");
    expect(homeGraph().map((file) => relative(WEB, file))).toContain("src/components/public/turnstile-challenge.tsx");
  });
});
