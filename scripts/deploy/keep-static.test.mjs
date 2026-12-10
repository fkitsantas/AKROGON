// Tests of keep-static.mjs with fake builds in a temporary folder: merge, commit, import, and the grace set (count, age, size). Run with: node --test scripts/deploy/keep-static.test.mjs
// Needs only Node: no release, database, network or FTP.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { commit, importRelease, listFiles, merge, readReleases, selectKept, STATIC_IN_BUILD } from "./keep-static.mjs";

const root = mkdtempSync(join(tmpdir(), "keep-static-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(root, String(n++));
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 1);

/** A fake standalone build whose static holds the given files ({ path: content }). */
function build(files) {
  const standalone = fresh();
  for (const [f, c] of Object.entries(files)) {
    const p = join(standalone, STATIC_IN_BUILD, f);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, c);
  }
  return standalone;
}
const tree = (standalone) => listFiles(join(standalone, STATIC_IN_BUILD));

test("selectKept honours count, age and size, and always keeps the newest", () => {
  const r = (name, daysAgo, bytes = 10) => ({ name, at: T0 - daysAgo * DAY, bytes });
  const lim = { now: T0, keep: 2, days: 7, maxBytes: 100 };
  assert.deepEqual(selectKept([r("a", 1), r("b", 2), r("c", 3)], lim).map((x) => x.name), ["a", "b"]);
  assert.deepEqual(selectKept([r("a", 1), r("b", 9)], lim).map((x) => x.name), ["a"]);
  assert.deepEqual(selectKept([r("old", 30)], lim).map((x) => x.name), ["old"]);
  assert.deepEqual(selectKept([r("a", 1, 60), r("b", 2, 60)], lim).map((x) => x.name), ["a"]);
  assert.deepEqual(selectKept([r("a", 1, 500)], lim).map((x) => x.name), ["a"]);
  assert.deepEqual(selectKept([], lim), []);
});

test("an empty cache merges nothing and snapshots the build", () => {
  const cache = fresh();
  const b = build({ "chunks/a-1.js": "a1" });
  assert.deepEqual(merge({ standalone: b, cacheDir: cache, sha: "s1", now: T0 }), { kept: [], added: [] });
  assert.deepEqual(tree(b), ["chunks/a-1.js"]);
  assert.equal(readReleases(cache).length, 0, "not a release until committed");
  commit({ cacheDir: cache, sha: "s1", now: T0 });
  assert.deepEqual(readReleases(cache).map((x) => x.name), ["s1"]);
});

test("previous releases' files end up next to the new build's, and are pruned later", () => {
  const cache = fresh();
  const releases = [
    ["s1", { "chunks/a-1.js": "a1", "css/x-1.css": "x1", "B1/_buildManifest.js": "m1" }],
    ["s2", { "chunks/a-2.js": "a2", "css/x-1.css": "x1", "B2/_buildManifest.js": "m2" }],
    ["s3", { "chunks/a-3.js": "a3", "B3/_buildManifest.js": "m3" }],
    ["s4", { "chunks/a-4.js": "a4", "B4/_buildManifest.js": "m4" }],
  ];
  const uploads = [];
  releases.forEach(([sha, files], i) => {
    const b = build(files);
    const now = T0 + i * DAY;
    merge({ standalone: b, cacheDir: cache, sha, now });
    uploads.push(tree(b));
    commit({ cacheDir: cache, sha, now });
  });
  assert.deepEqual(uploads[0], ["chunks/a-1.js", "css/x-1.css", "B1/_buildManifest.js"].toSorted());
  assert.deepEqual(uploads[1], ["B1/_buildManifest.js", "B2/_buildManifest.js", "chunks/a-1.js", "chunks/a-2.js", "css/x-1.css"]);
  // s4 carries s3 and s2 but no longer s1.
  assert.deepEqual(uploads[3], ["B2/_buildManifest.js", "B3/_buildManifest.js", "B4/_buildManifest.js", "chunks/a-2.js", "chunks/a-3.js", "chunks/a-4.js", "css/x-1.css"]);
  // The cache keeps the live release and its two fallbacks; s1 was pruned.
  assert.deepEqual(readReleases(cache).map((x) => x.name), ["s4", "s3", "s2"]);
  assert.equal(existsSync(join(cache, "s1")), false);
  // Only a release's own files are cached, never what was merged in.
  assert.deepEqual(listFiles(join(cache, "s4", "static")), ["B4/_buildManifest.js", "chunks/a-4.js"]);
});

test("releases older than the grace period are not carried over", () => {
  const cache = fresh();
  const b1 = build({ "a-1.js": "1" });
  merge({ standalone: b1, cacheDir: cache, sha: "s1", now: T0 });
  commit({ cacheDir: cache, sha: "s1", now: T0 });
  const b2 = build({ "a-2.js": "2" });
  const r = merge({ standalone: b2, cacheDir: cache, sha: "s2", now: T0 + 8 * DAY });
  assert.deepEqual(r.kept, ["s1"], "the newest earlier release is always the fallback");
  const b3 = build({ "a-3.js": "3" });
  commit({ cacheDir: cache, sha: "s2", now: T0 + 8 * DAY });
  assert.deepEqual(merge({ standalone: b3, cacheDir: cache, sha: "s3", now: T0 + 9 * DAY }).kept, ["s2"]);
  assert.deepEqual(tree(b3), ["a-2.js", "a-3.js"]);
});

test("the same name with the same content is fine; different content fails loudly", () => {
  const cache = fresh();
  const b1 = build({ "a.js": "same" });
  merge({ standalone: b1, cacheDir: cache, sha: "s1", now: T0 });
  commit({ cacheDir: cache, sha: "s1", now: T0 });
  const b2 = build({ "a.js": "same" });
  assert.equal(merge({ standalone: b2, cacheDir: cache, sha: "s2", now: T0 }).added[0].files, 0);
  const b3 = build({ "a.js": "different" });
  assert.throws(() => merge({ standalone: b3, cacheDir: cache, sha: "s3", now: T0 }), /a\.js .* different content/);
});

/** One release's files: the build's manifests (the same build id every time) and a content-hashed chunk. */
const files = (v) => ({ "build-X/_ssgManifest.js": `ssg ${v}`, "build-X/_buildManifest.js": `build ${v}`, "build-X/_clientMiddlewareManifest.js": `mw ${v}`, [`chunks/${v}.js`]: v });

test("the build's own manifests (same build id every release) are the new build's: they change with the pages, and old pages reload on a new deployment id", () => {
  const cache = fresh();
  merge({ standalone: build(files("old")), cacheDir: cache, sha: "s1", now: T0 });
  commit({ cacheDir: cache, sha: "s1", now: T0 });
  const b2 = build(files("new"));
  assert.equal(merge({ standalone: b2, cacheDir: cache, sha: "s2", now: T0 }).added[0].files, 1);
  const read = (f) => readFileSync(join(b2, STATIC_IN_BUILD, f), "utf8");
  assert.equal(read("build-X/_ssgManifest.js"), "ssg new");
  assert.equal(read("build-X/_buildManifest.js"), "build new");
  assert.equal(read("build-X/_clientMiddlewareManifest.js"), "mw new");
  assert.equal(read("chunks/old.js"), "old");
  // Anything else at the same name with other content still stops the deploy, inside the build folder too.
  const b3 = build({ ...files("new"), "build-X/other.js": "b" });
  merge({ standalone: build({ ...files("old"), "build-X/other.js": "a" }), cacheDir: cache, sha: "s3", now: T0 });
  commit({ cacheDir: cache, sha: "s3", now: T0 });
  assert.throws(() => merge({ standalone: b3, cacheDir: cache, sha: "s4", now: T0 }), /build-X\/other\.js .* different content/);
});

test("redeploying the same commit does not merge its own earlier snapshot", () => {
  const cache = fresh();
  const b1 = build({ "a-1.js": "1" });
  merge({ standalone: b1, cacheDir: cache, sha: "s1", now: T0 });
  commit({ cacheDir: cache, sha: "s1", now: T0 });
  const again = build({ "a-1.js": "1" });
  assert.deepEqual(merge({ standalone: again, cacheDir: cache, sha: "s1", now: T0 }).kept, []);
  commit({ cacheDir: cache, sha: "s1", now: T0 });
  assert.deepEqual(readReleases(cache).map((x) => x.name), ["s1"]);
});

test("an imported copy of the live static counts as a release", () => {
  const cache = fresh();
  const live = join(fresh(), "static");
  mkdirSync(join(live, "chunks"), { recursive: true });
  writeFileSync(join(live, "chunks", "old-9.js"), "old");
  importRelease({ cacheDir: cache, staticDir: live, name: "live-first", now: T0 });
  const b = build({ "chunks/new-1.js": "new" });
  assert.deepEqual(merge({ standalone: b, cacheDir: cache, sha: "s1", now: T0 + DAY }).kept, ["live-first"]);
  assert.deepEqual(tree(b), ["chunks/new-1.js", "chunks/old-9.js"]);
});

test("merge needs a built website; commit needs a merge first", () => {
  assert.throws(() => merge({ standalone: fresh(), cacheDir: fresh(), sha: "s" }), /build the website first/);
  assert.throws(() => commit({ cacheDir: fresh(), sha: "s" }), /run merge first/);
});

test("command line", () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), "keep-static.mjs");
  const cache = fresh();
  const b = build({ "a-1.js": "1" });
  const run = (...args) => spawnSync("node", [script, ...args], { encoding: "utf8" });
  assert.equal(run("count", cache).stdout.trim(), "0");
  assert.match(run("merge", b, cache, "s1").stderr, /kept 0 earlier release/);
  assert.match(run("commit", cache, "s1").stderr, /1 release\(s\) cached/);
  assert.equal(run("count", cache).stdout.trim(), "1");
  const live = join(fresh(), "static");
  mkdirSync(live, { recursive: true });
  writeFileSync(join(live, "z.js"), "z");
  assert.equal(run("import", cache, live, "live-x").status, 0);
  const b2 = build({ "a-2.js": "2" });
  assert.match(run("merge", b2, cache, "s2").stderr, /kept 2 earlier release.*from live-x/);
  assert.equal(readFileSync(join(b2, STATIC_IN_BUILD, "a-1.js"), "utf8"), "1");
  const bad = run("merge", join(root, "nope"), cache, "s3");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /keep-static: .* missing/);
  assert.equal(run("bogus").status, 2);
  assert.equal(execFileSync("node", [script, "count", cache], { encoding: "utf8" }).trim(), "2");
});
