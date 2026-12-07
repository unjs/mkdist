import { transform } from "esbuild";
import jiti from "jiti";
import { parse, type Identifier, type Literal } from "acorn";

import type { Loader, LoaderResult } from "../loader";

const DECLARATION_RE = /\.d\.[cm]?ts$/;
const CM_LETTER_RE = /(?<=\.)(c|m)(?=[jt]s$)/;

const KNOWN_EXT_RE = /\.(c|m)?[jt]sx?$/;

const TS_EXTS = new Set([".ts", ".mts", ".cts"]);

function isNamedExport(exported: Identifier | Literal) {
  return exported.type === "Identifier"
    ? exported.name !== "default"
    : exported.value !== "default";
}

function getExportKind(contents: string) {
  try {
    const { body } = parse(contents, {
      ecmaVersion: "latest",
      sourceType: "module",
    });
    if (
      body.some(
        (node) =>
          (node.type === "ExportAllDeclaration" &&
            node.exported &&
            isNamedExport(node.exported)) ||
          (node.type === "ExportNamedDeclaration" &&
            (node.declaration ||
              node.specifiers.some(({ exported }) => isNamedExport(exported)))),
      )
    ) {
      return "named";
    }
    if (
      body.some(
        (node) => node.type === "ExportAllDeclaration" && !node.exported,
      )
    ) {
      return "star";
    }
  } catch {
    // For syntax only Jiti understands, retain its existing compatibility
    // behavior instead of adding a second parser error.
    return;
  }
}

export const jsLoader: Loader = async (input, { options }) => {
  if (!KNOWN_EXT_RE.test(input.path) || DECLARATION_RE.test(input.path)) {
    return;
  }

  const output: LoaderResult = [];

  let contents = await input.getContents();

  // declaration
  if (options.declaration && !input.srcPath?.match(DECLARATION_RE)) {
    const cm = input.srcPath?.match(CM_LETTER_RE)?.[0] || "";
    const extension = `.d.${cm}ts`;
    output.push({
      contents,
      srcPath: input.srcPath,
      path: input.path,
      extension,
      declaration: true,
    });
  }

  // typescript => js
  if (TS_EXTS.has(input.extension)) {
    contents = await transform(contents, {
      ...options.esbuild,
      loader: "ts",
    }).then((r) => r.code);
  } else if ([".tsx", ".jsx"].includes(input.extension)) {
    contents = await transform(contents, {
      loader: input.extension === ".tsx" ? "tsx" : "jsx",
      ...options.esbuild,
    }).then((r) => r.code);
  }

  // esm => cjs
  const isCjs = options.format === "cjs";
  if (isCjs) {
    const esm = contents;
    contents = jiti("").transform({ source: contents, retainLines: false });
    // Keep the default-only compatibility rewrite without discarding named
    // exports by replacing their shared exports object.
    const exportKind = contents.includes("exports.default")
      ? getExportKind(esm)
      : undefined;
    if (exportKind === "star") {
      // A bare star may forward no names, including from a dependency that
      // is only available at runtime. Decide after Jiti has populated exports.
      contents +=
        '\nif (Object.keys(exports).length === 1 && Object.prototype.hasOwnProperty.call(exports, "default")) {\n  module.exports = exports.default;\n}\n';
    } else if (exportKind !== "named") {
      contents = contents
        .replace(/^exports.default = /gm, "module.exports = ")
        .replace(/^var _default = exports.default = /gm, "module.exports = ")
        .replace("module.exports = void 0;", "");
    }
  }

  let extension = isCjs ? ".js" : ".mjs"; // TODO: Default to .cjs in next major version
  if (options.ext) {
    extension = options.ext.startsWith(".") ? options.ext : `.${options.ext}`;
  }

  output.push({
    contents,
    path: input.path,
    extension,
  });

  return output;
};
