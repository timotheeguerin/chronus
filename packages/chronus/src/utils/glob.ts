import { matchesGlob } from "node:path";

import { normalizePath } from "./path-utils.js";

/** Whether the path matches any of the patterns. Like a glob search, `dir/**` and `dir/` also match a directory `dir`. */
export function matchesAnyGlob(path: string, patterns: readonly string[], isDirectory = false): boolean {
  return patterns.some((pattern) => matchesGlob(path, pattern) || (isDirectory && matchesGlob(`${path}/`, pattern)));
}

/**
 * Split patterns into included patterns and `!pattern` exclusions, adding the given ignore patterns to the exclusions.
 * Patterns are normalized, so `./dir/*` becomes `dir/*` and `./` becomes `.`.
 */
export function splitGlobPatterns(
  patterns: string | readonly string[],
  ignore: readonly string[] = [],
): { include: string[]; exclude: string[] } {
  const list = typeof patterns === "string" ? [patterns] : patterns;
  const normalize = (pattern: string) => normalizePath(pattern) || ".";
  return {
    include: list.filter((x) => !x.startsWith("!")).map(normalize),
    exclude: [...ignore, ...list.filter((x) => x.startsWith("!")).map((x) => normalize(x.slice(1)))],
  };
}

/**
 * Keep the paths matching an included pattern and no `!pattern` exclusion.
 * A list of only exclusions keeps every path they don't exclude; an empty list keeps none.
 */
export function filterByGlobs(
  paths: readonly string[],
  patterns: string | readonly string[],
  isDirectory: (path: string) => boolean = () => false,
): string[] {
  const { include, exclude } = splitGlobPatterns(patterns);
  if (include.length === 0 && exclude.length === 0) return [];
  return paths.filter((path) => {
    const dir = isDirectory(path);
    return (include.length === 0 || matchesAnyGlob(path, include, dir)) && !matchesAnyGlob(path, exclude, dir);
  });
}

/** Whether a directory-only glob includes its base directory, i.e. `.` is included and not excluded. */
export function includesBaseDirectory(include: readonly string[], exclude: readonly string[]): boolean {
  return include.includes(".") && !matchesAnyGlob(".", exclude, true);
}
