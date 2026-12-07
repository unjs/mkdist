import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "pathe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdist } from "../src/make";

describe("CommonJS exports", () => {
  let rootDir: string;
  const require = createRequire(import.meta.url);

  beforeAll(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "mkdist-cjs-"));
    const srcDir = join(rootDir, "src");
    await mkdir(srcDir);
    const files = {
      "mixed.ts": `export enum Type { Foo, Bar }
export default class Action {}`,
      "alias.js": `const value = () => "ok";
export { value as default };
export const version = 2;`,
      "scalar.js": `export default 42;
export const name = "answer";`,
      "named.js": `export const foo = () => "foo";
export const version = 1;`,
      "default-function.ts": `export default function driver(opts: { base: string }) {
  return { base: opts.base };
}`,
      "default-class.js": `export default class Action {}`,
      "default-string.js": `export default "export const fake = 1";`,
      "default-alias.js": `const value = () => "ok";
export { value as default };`,
      "default-namespace.js": `export * as default from "./named";`,
      "star.js": `export default function main() { return "main"; }
export * from "./named";`,
      "empty.js": `export {};`,
      "types-only.ts": `export interface Options { base: string }`,
      "empty-star.js": `export default function main() { return "empty"; }
export * from "./empty";`,
      "zero-star.js": `export default 0;
export * from "./empty";`,
      "undefined-star.js": `export default undefined;
export * from "./empty";`,
      "one-name.js": `export const version = 1;`,
      "named-only-star.js": `const marker = "exports.default";
export * from "./one-name";`,
      "types-star.ts": `export default function main() { return "types"; }
export * from "./types-only";`,
      "default-star.js": `export default function main() { return "default"; }
export * from "./default-function";`,
      "transitive-empty.js": `export * from "./empty";`,
      "transitive-empty-star.js": `const value = () => "transitive";
export { value as default };
export * from "./transitive-empty";`,
      "transitive-named.js": `export * from "./named";`,
      "transitive-named-star.js": `export default 42;
export * from "./transitive-named";
export * from "./empty";`,
      "explicit-and-empty-star.js": `export default 42;
export const name = "answer";
export * from "./empty";`,
      "empty-external-star.js": `export default function main() { return "external"; }
export * from "empty-star-target";`,
      "named-external-star.js": `export default function main() { return "external"; }
export * from "named-star-target";`,
      "namespace.js": `export default 42;
export * as ns from "./named";`,
      "named-reexport.js": `export default 42;
export { version } from "./named";`,
      "reexport.js": `export { default } from "./default-function";
export { version } from "./named";`,
      "plain.cjs": `module.exports = () => "plain";`,
    };
    await Promise.all(
      Object.entries(files).map(([name, contents]) =>
        writeFile(join(srcDir, name), contents),
      ),
    );
    await mkdist({ rootDir, format: "cjs", ext: "cjs", loaders: ["js"] });

    // These dependencies are not available when the files are transformed.
    for (const [name, contents] of [
      ["empty-star-target", "module.exports = () => {};"],
      ["named-star-target", "exports.version = 3;"],
    ]) {
      const packageDir = join(rootDir, "node_modules", name);
      await mkdir(packageDir, { recursive: true });
      await writeFile(join(packageDir, "index.js"), contents);
    }
  });

  afterAll(async () => {
    if (rootDir) {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  function load(name: string) {
    return require(join(rootDir, "dist", `${name}.cjs`));
  }

  it("preserves the named enum and default class", () => {
    const mixed = load("mixed");
    expect(mixed.Type).toMatchObject({ Foo: 0, Bar: 1 });
    expect(mixed.default.name).toBe("Action");
  });

  it("preserves a default alias and named declaration", () => {
    const alias = load("alias");
    expect(alias.version).toBe(2);
    expect(alias.default()).toBe("ok");
  });

  it("preserves a scalar default and named declaration", () => {
    expect(load("scalar")).toMatchObject({ default: 42, name: "answer" });
  });

  it("preserves named star reexports beside a default declaration", () => {
    const star = load("star");
    expect(star.version).toBe(1);
    expect(star.foo()).toBe("foo");
    expect(star.default()).toBe("main");
  });

  it("keeps a callable default beside an empty star reexport", () => {
    expect(load("empty-star")()).toBe("empty");
  });

  it("keeps falsy default values beside empty star reexports", () => {
    expect(load("zero-star")).toBe(0);
    expect(load("undefined-star")).toBeUndefined();
  });

  it("does not create a default export in a named-only star module", () => {
    const star = load("named-only-star");
    expect(star.version).toBe(1);
    expect(star).not.toHaveProperty("default");
  });

  it("keeps a callable default beside a types-only star reexport", () => {
    expect(load("types-star")()).toBe("types");
  });

  it("keeps a callable default when a star target only exports a default", () => {
    expect(load("default-star")()).toBe("default");
  });

  it("keeps a callable default through transitive empty star reexports", () => {
    expect(load("transitive-empty-star")()).toBe("transitive");
  });

  it("preserves named exports through transitive and explicit star reexports", () => {
    const star = load("transitive-named-star");
    expect(star).toMatchObject({ default: 42, version: 1 });
    expect(star.foo()).toBe("foo");
    expect(load("explicit-and-empty-star")).toMatchObject({
      default: 42,
      name: "answer",
    });
  });

  it("keeps a callable default beside an external star with no named exports", () => {
    expect(load("empty-external-star")()).toBe("external");
  });

  it("preserves named exports from an external star", () => {
    const star = load("named-external-star");
    expect(star.version).toBe(3);
    expect(star.default()).toBe("external");
  });

  it("preserves explicit reexports", () => {
    const reexport = load("reexport");
    expect(reexport.version).toBe(1);
    expect(reexport.default({ base: "test" })).toEqual({ base: "test" });
  });

  it("preserves named namespace and explicit reexports beside a default", () => {
    const namespace = load("namespace");
    expect(namespace.default).toBe(42);
    expect(namespace.ns.version).toBe(1);
    expect(namespace.ns.foo()).toBe("foo");
    expect(load("named-reexport")).toMatchObject({ default: 42, version: 1 });
  });

  it("keeps default-only exports directly requireable", () => {
    expect(load("default-function")({ base: "test" })).toEqual({
      base: "test",
    });
    expect(load("default-class").name).toBe("Action");
    expect(load("default-string")).toBe("export const fake = 1");
    expect(load("default-alias")()).toBe("ok");
    expect(load("default-namespace").version).toBe(1);
    expect(load("default-namespace").foo()).toBe("foo");
  });

  it("keeps named-only and handwritten CommonJS exports", () => {
    expect(load("named").version).toBe(1);
    expect(load("named").foo()).toBe("foo");
    expect(load("plain")()).toBe("plain");
  });
});
