import * as fs from "node:fs/promises";
import * as path from "node:path";

// Development tools live in scripts/. All generated entries and their
// shared chunks live in dist/server/, even in a relocated offline copy.
export const ROOT = path.resolve(import.meta.dirname, import.meta.filename.endsWith(".mjs") ? "../.." : "..");

function missing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

// The destination may not exist yet. Resolve the nearest existing parent
// through junctions and symlinks before comparing the full destination.
async function physicalPath(directory: string) {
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

function contains(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

export async function directoryEntries(target: string) {
  try {
    return await fs.readdir(target, { withFileTypes: true });
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function assertEmptyDirectory(target: string) {
  if ((await directoryEntries(target)).length) {
    throw new Error("Target data directory must be empty or not exist");
  }
}

function assertSeparate(source: string, target: string) {
  if (path.relative(source, target) === "") {
    throw new Error("Target data directory must be different from source data directory");
  }
  if (contains(source, target) || contains(target, source)) {
    throw new Error("Source and target data directories must not be nested inside each other");
  }
}

export async function assertMigrationTarget(source: string, target: string) {
  assertSeparate(source, target);
  assertSeparate(await fs.realpath(source), await physicalPath(target));
  await assertEmptyDirectory(target);
}

export async function generatedDataTarget(projectRoot: string, dataDir: string) {
  const protectedDirectory = path.resolve(projectRoot, "data");
  const target = path.resolve(dataDir);
  if (contains(protectedDirectory, target)
    || contains(await physicalPath(protectedDirectory), await physicalPath(target))) {
    throw new Error("Target data directory cannot be the project's real data directory");
  }
  return target;
}

// Check aliases as well as lexical paths, including missing output folders.
export async function assertBuildTarget(output: string, data: string) {
  const target = await physicalPath(output);
  const protectedPath = await physicalPath(data);
  if (contains(output, data) || contains(data, output) || contains(target, protectedPath) || contains(protectedPath, target)) {
    throw new Error("Build output must be separate from the dictionary data directory: " + output);
  }
}
