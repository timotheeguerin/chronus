import { access, glob, mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { createTextFile } from "../file/create-file.js";
import type { TextFile } from "../file/index.js";
import { includesBaseDirectory, matchesAnyGlob, splitGlobPatterns } from "./glob.js";
import type { ChronusHost, GlobOptions, MkdirOptions, RmOptions } from "./host.js";
import { normalizePath } from "./path-utils.js";

/**
 * Implementation of chronus host using node apis.
 */
export const NodeChronusHost: ChronusHost = {
  async readFile(path): Promise<TextFile> {
    const normalizedPath = normalizePath(path);
    const buffer = await doIO(() => readFile(normalizedPath));
    return createTextFile(buffer.toString(), normalizedPath);
  },

  async writeFile(path: string, content: string): Promise<void> {
    const normalizedPath = normalizePath(path);
    await doIO(() => writeFile(normalizedPath, content));
  },

  async rm(path: string, options: RmOptions): Promise<void> {
    const normalizedPath = normalizePath(path);
    await doIO(() => rm(normalizedPath, options));
  },

  async mkdir(path: string, options?: MkdirOptions): Promise<void> {
    const normalizedPath = normalizePath(path);
    await doIO(() => mkdir(normalizedPath, options));
  },

  async access(path: string): Promise<void> {
    const normalizedPath = normalizePath(path);
    await doIO(() => access(normalizedPath));
  },

  async glob(pattern: string | string[], options?: GlobOptions): Promise<string[]> {
    const cwd = options?.baseDir ?? process.cwd();
    if (
      !(await stat(cwd).then(
        (x) => x.isDirectory(),
        () => false,
      ))
    )
      return [];
    const { include, exclude } = splitGlobPatterns(pattern, options?.ignore);
    const results = options?.onlyDirectories && includesBaseDirectory(include, exclude) ? ["."] : [];
    const realCwd = await realpath(cwd);
    // Symbolic links are neither directories nor files here, so globs don't match or follow them.
    for await (const entry of glob(include, { cwd, exclude, withFileTypes: true })) {
      const fullPath = join(entry.parentPath, entry.name);
      const path = normalizePath(relative(cwd, fullPath));
      const kindMatches = options?.onlyDirectories ? entry.isDirectory() : entry.isFile();
      if (
        path &&
        kindMatches &&
        !matchesAnyGlob(path, exclude, entry.isDirectory()) &&
        // A literal pattern prefix like `alias/*` can still reach entries through a linked directory.
        normalizePath(relative(realCwd, await realpath(fullPath))) === path
      ) {
        results.push(path);
      }
    }
    return results;
  },
};

async function doIO<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (typeof e === "object" && e !== null && "code" in e && "message" in e) {
      throw new NodeIOError(e.code as any, e.message as any);
    } else {
      throw e;
    }
  }
}

export type NodeIOErrorCode = "ENOENT" | "EEXIST" | "EISDIR" | "EACCES" | "EPERM" | "ELOOP" | "ENOTDIR" | "ENOTEMPTY";
export class NodeIOError extends Error {
  readonly code: NodeIOErrorCode;
  constructor(code: string, message: string) {
    super(message);
    this.code = code as any;
  }
}
