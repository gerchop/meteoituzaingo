import { createHash, timingSafeEqual } from "node:crypto";
import { open, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const digest = (value) => createHash("sha256").update(JSON.stringify(value),"utf8").digest("hex");

async function outsideRepository(filename) {
  if (!path.isAbsolute(filename)) throw new Error("SMN_SNAPSHOT_PATH_MUST_BE_ABSOLUTE");
  const root = await realpath(repoRoot);
  const parent = await realpath(path.dirname(filename));
  const relative = path.relative(root, parent);
  if (!relative || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) throw new Error("SMN_SNAPSHOT_MUST_BE_OUTSIDE_REPOSITORY");
  return path.join(parent,path.basename(filename));
}

export async function saveSnapshotFile(filename, snapshot) {
  const target=await outsideRepository(filename);
  const envelope={algorithm:"sha256",digest:digest(snapshot),snapshot};
  const file=await open(target,"wx",0o600);
  try { await file.writeFile(JSON.stringify(envelope,null,2)+"\n","utf8"); await file.sync(); }
  finally { await file.close(); }
  const verified=await readSnapshotFile(target);
  if (verified.batchId!==snapshot.batchId || digest(verified)!==envelope.digest) throw new Error("SMN_SNAPSHOT_VERIFY_FAILED");
  return { path:target, digest:envelope.digest };
}

export async function readSnapshotFile(filename) {
  const target=await outsideRepository(filename);
  const envelope=JSON.parse(await readFile(target,"utf8"));
  if (envelope?.algorithm!=="sha256" || !/^[0-9a-f]{64}$/.test(envelope.digest || "") || !envelope.snapshot) throw new Error("SMN_SNAPSHOT_INVALID");
  const expected=Buffer.from(envelope.digest,"hex"), actual=Buffer.from(digest(envelope.snapshot),"hex");
  if (!timingSafeEqual(expected,actual)) throw new Error("SMN_SNAPSHOT_INTEGRITY_FAILED");
  return envelope.snapshot;
}
