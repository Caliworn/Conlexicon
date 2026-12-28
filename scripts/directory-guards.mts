import * as fs from "node:fs/promises";
import * as path from "node:path";

export function missing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

// The destination may not exist yet. Resolve the nearest existing parent
// through junctions and symlinks before comparing the full destination.
export async function physicalPath(directory: string) {
  let parent = directory;
  const suffix: string[] = [];
  for (;;) {
    try {
      return path.join(await fs.realpath(parent), ...suffix.reverse());
    } catch (error) {
      const next = path.dirname(parent);
      if (!missing(error) || next === parent) throw error;
      suffix.push(path.basename(parent));
      parent = next;
    }
  }
}

export function contains(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

// Check aliases as well as lexical paths, including missing output folders.
export async function assertBuildTarget(output: string, data: string) {
  const target = await physicalPath(output);
  const protectedPath = await physicalPath(data);
  if (contains(output, data) || contains(data, output) || contains(target, protectedPath) || contains(protectedPath, target)) {
    throw new Error("Build output must be separate from the dictionary data directory: " + output);
  }
}
