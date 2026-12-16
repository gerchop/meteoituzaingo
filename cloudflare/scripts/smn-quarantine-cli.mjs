// Local operator CLI. Explicit flags do not authorize an operation by
// themselves; obtain the user's separate production authorization first.
import { getPlatformProxy } from "wrangler";
import { fileURLToPath } from "node:url";
import { preflightQuarantine, quarantineBatch, releaseQuarantineBatch } from "./smn-quarantine-plan.mjs";
import { readSnapshotFile, saveSnapshotFile } from "./smn-snapshot-store.mjs";

const DATABASE_ID="7cec06bd-da5d-4f6d-b04a-10df0e995579";
const argv=process.argv.slice(2);
const value=(flag)=>{const matches=argv.filter((item)=>item.startsWith(flag+"="));if(matches.length>1)throw new Error("SMN_DUPLICATE_OPTION");return matches[0]?.slice(flag.length+1);};

async function main() {
  if (argv.includes("--help")) {
    console.log("Preflight: node scripts/smn-quarantine-cli.mjs --remote --before=YYYY-MM-DDTHH:mm:ss.sssZ [--limit=50]");
    console.log("Apply or revert requires separate authorization, --remote, --old-worker-drained, --authorized-db=<id> and --snapshot=<absolute path outside Git>.");
    return;
  }
  if (argv.some(item=>!["--apply","--revert","--remote","--old-worker-drained"].includes(item) && !["--before=","--snapshot=","--limit=","--authorized-db="].some(prefix=>item.startsWith(prefix)))) throw new Error("SMN_UNKNOWN_OPTION");
  const apply=argv.includes("--apply"), revert=argv.includes("--revert");
  if (apply && revert) throw new Error("SMN_CONFLICTING_OPERATIONS");
  const remote=argv.includes("--remote");
  const before=value("--before"), snapshotPath=value("--snapshot"), limit=Number(value("--limit")||50);
  if ((apply || revert) && (!remote || !argv.includes("--old-worker-drained") || value("--authorized-db")!==DATABASE_ID)) throw new Error("SMN_EXPLICIT_AUTHORIZATION_REQUIRED");
  if ((apply || revert) && !snapshotPath) throw new Error("SMN_SNAPSHOT_REQUIRED");
  if (!revert && !before) throw new Error("SMN_BEFORE_REQUIRED");
  const proxy=await getPlatformProxy({configPath:fileURLToPath(new URL("./wrangler.smn-quarantine.jsonc",import.meta.url)),persist:false,remoteBindings:remote});
  try {
    const db=proxy.env.HISTORY_DB;
    const migration=await db.prepare("SELECT name FROM d1_migrations WHERE name=?").bind("0014_smn_recovery_control.sql").first();
    if (!migration) throw new Error("SMN_MIGRATION_0014_REQUIRED");
    if (revert) {
      const snapshot=await readSnapshotFile(snapshotPath);
      const result=await releaseQuarantineBatch(db,snapshot,{oldWorkerDrained:true});
      console.log(JSON.stringify({operation:"revert",...result}));
    } else {
      const preview=await preflightQuarantine(db,{before,limit});
      if (!apply) { console.log(JSON.stringify({operation:"preflight",remote,...preview})); return; }
      if (preview.leaseActive) throw new Error("SMN_LEASE_BUSY");
      let snapshotInfo;
      const result=await quarantineBatch(db,{before,limit,oldWorkerDrained:true,saveSnapshot:async(snapshot)=>{snapshotInfo=await saveSnapshotFile(snapshotPath,snapshot);}});
      console.log(JSON.stringify({operation:"apply",...result,snapshot:snapshotInfo}));
    }
  } finally { await proxy.dispose(); }
}

main().catch(error=>{const message=String(error?.message || "");console.error("SMN_QUARANTINE_STOP",/^SMN_[A-Z0-9_]+$/.test(message)?message:"OPERATION_FAILED_REVIEW_STATE");process.exitCode=1;});
