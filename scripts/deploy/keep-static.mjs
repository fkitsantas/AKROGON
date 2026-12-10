// Keeps the previous releases' `.next/static` files in the web upload (no shell on the host).
//
// The deploy swaps the whole web tree (A/B slots), so the content-hashed chunks, stylesheets,
// fonts and media of the release before it would vanish at the swap, and a browser tab opened
// before the deploy would get 404s for a lazy chunk or a route's CSS until it reloads. Names are
// content hashes, so releases never collide: the files of the last few releases can simply sit
// next to the new build's in `.next/static`, and the hash-manifest upload carries them.
//
//   keep-static.mjs merge  <standaloneDir> <cacheDir> <sha>   snapshot the new build's static into
//                          <cacheDir>/<sha>.pending, then copy the kept releases' files into the build
//   keep-static.mjs commit <cacheDir> <sha>                   after a successful deploy: the snapshot
//                          becomes release <sha>; releases beyond the grace set are deleted
//   keep-static.mjs import <cacheDir> <staticDir> <name>      add a downloaded copy of the live static
//                          as a release (first run, empty cache)
//   keep-static.mjs count  <cacheDir>                         number of kept releases
//
// Grace set: the newest KEEP_RELEASES earlier releases (default 2) no older than KEEP_DAYS (default 7),
// at most KEEP_MB (default 150) in total, newest first. The newest one is always kept.
//
// Called by local.sh; it runs on the maintainer's computer and needs only Node. The cache holds public build files only, no configuration or secrets.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const STATIC_IN_BUILD = ".next/static";
const META = "released.json";
const DAY = 86_400_000;

/** Every file under dir as a posix path relative to it, sorted. */
export function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push(relative(dir, p).split(sep).join("/"));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.toSorted();
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const sizeOf = (dir) => listFiles(dir).reduce((n, f) => n + statSync(join(dir, f)).size, 0);
const writeMeta = (dir, name, at) => writeFileSync(join(dir, META), JSON.stringify({ name, at, bytes: sizeOf(join(dir, "static")) }));

/** The kept releases: [{ name, at, bytes }] newest first, from <cacheDir>/<name>/released.json. */
export function readReleases(cacheDir) {
  if (!existsSync(cacheDir)) return [];
  return readdirSync(cacheDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.endsWith(".pending") && existsSync(join(cacheDir, e.name, META)))
    .map((e) => JSON.parse(readFileSync(join(cacheDir, e.name, META), "utf8")))
    .toSorted((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

/** Which of the releases (newest first) stay: count, age and size limits; the newest always stays. */
export function selectKept(releases, { now, keep, days, maxBytes }) {
  const kept = [];
  let total = 0;
  for (const r of releases) {
    if (kept.length >= keep) break;
    if (kept.length > 0 && (now - r.at > days * DAY || total + r.bytes > maxBytes)) break;
    kept.push(r);
    total += r.bytes;
  }
  return kept;
}

export function limits(env = process.env) {
  return {
    keep: Number(env.KEEP_RELEASES ?? 2),
    days: Number(env.KEEP_DAYS ?? 7),
    maxBytes: Number(env.KEEP_MB ?? 150) * 1024 * 1024,
  };
}

/**
 * The build's own manifests (`<build id>/_buildManifest.js`, `_ssgManifest.js`, `_clientMiddlewareManifest.js`): the
 * build id is the same every release, so they sit at the same name and change whenever the pages do. They describe the
 * build that is live, so the new build's copy is the one served; a page of an earlier build doesn't need its own, as it
 * reloads when it meets a new deployment id (version skew protection).
 */
const BUILD_MANIFEST = /(^|\/)_[A-Za-z]+Manifest\.js$/;

/** Copies one release's files into target. The same name with different content is a real conflict (except the build's manifests: the new build's win). */
export function copyInto(source, target) {
  let added = 0;
  for (const f of listFiles(source)) {
    const to = join(target, f);
    if (existsSync(to)) {
      if (BUILD_MANIFEST.test(f)) continue;
      if (sha256(to) !== sha256(join(source, f))) throw new Error(`_next/static/${f} exists in the new build and in a kept release with different content`);
      continue;
    }
    mkdirSync(dirname(to), { recursive: true });
    cpSync(join(source, f), to);
    added++;
  }
  return added;
}

export function merge({ standalone, cacheDir, sha, now = Date.now(), env = process.env }) {
  const target = join(standalone, STATIC_IN_BUILD);
  if (!existsSync(target)) throw new Error(`${target} is missing: build the website first`);
  const pending = join(cacheDir, `${sha}.pending`);
  rmSync(pending, { recursive: true, force: true });
  mkdirSync(cacheDir, { recursive: true });
  // The new build's own files, snapshotted before anything is merged into the build.
  cpSync(target, join(pending, "static"), { recursive: true });
  writeMeta(pending, sha, now);
  const kept = selectKept(readReleases(cacheDir).filter((r) => r.name !== sha), { now, ...limits(env) });
  const added = kept.map((r) => ({ name: r.name, files: copyInto(join(cacheDir, r.name, "static"), target) }));
  return { kept: kept.map((r) => r.name), added };
}

export function commit({ cacheDir, sha, now = Date.now(), env = process.env }) {
  const pending = join(cacheDir, `${sha}.pending`);
  if (!existsSync(pending)) throw new Error(`No snapshot for ${sha}: run merge first`);
  const final = join(cacheDir, sha);
  rmSync(final, { recursive: true, force: true });
  renameSync(pending, final);
  writeMeta(final, sha, now);
  // The release just committed is live and counts too; the others are its fallbacks.
  const l = limits(env);
  const keep = selectKept(readReleases(cacheDir), { now, ...l, keep: l.keep + 1 }).map((r) => r.name);
  const removed = [];
  for (const e of readdirSync(cacheDir, { withFileTypes: true })) {
    if (!e.isDirectory() || keep.includes(e.name)) continue;
    rmSync(join(cacheDir, e.name), { recursive: true, force: true });
    removed.push(e.name);
  }
  return { kept: keep, removed };
}

export function importRelease({ cacheDir, staticDir, name, now = Date.now() }) {
  const dest = join(cacheDir, name);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  cpSync(staticDir, join(dest, "static"), { recursive: true });
  writeMeta(dest, name, now);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...a] = process.argv.slice(2);
  try {
    if (cmd === "merge") {
      const r = merge({ standalone: a[0], cacheDir: a[1], sha: a[2] });
      console.error(`static: kept ${r.kept.length} earlier release(s)${r.added.map((x) => `, ${x.files} files from ${x.name.slice(0, 8)}`).join("")}`);
    } else if (cmd === "commit") {
      const r = commit({ cacheDir: a[0], sha: a[1] });
      console.error(`static: ${r.kept.length} release(s) cached${r.removed.length ? `, pruned ${r.removed.map((n) => n.slice(0, 8)).join(" ")}` : ""}`);
    } else if (cmd === "import") {
      importRelease({ cacheDir: a[0], staticDir: a[1], name: a[2] });
    } else if (cmd === "count") {
      console.log(readReleases(a[0]).length);
    } else {
      console.error("usage: keep-static.mjs merge <standalone> <cache> <sha> | commit <cache> <sha> | import <cache> <static> <name> | count <cache>");
      process.exit(2);
    }
  } catch (e) {
    console.error(`keep-static: ${e.message}`);
    process.exit(1);
  }
}
