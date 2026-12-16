import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { withSampledD1 } from "../src/d1-metrics.js";
function mock(){let prepares=0,executions=0;return{db:{prepare(){prepares++;return{bind(){return this},async all(){executions++;return{results:[],meta:{rows_read:1,rows_written:0}}}}}},counts:()=>({prepares,executions})};}
const iterations=10_000,direct=mock(),observed=mock();let observations=0;
let started=performance.now();for(let i=0;i<iterations;i++)await direct.db.prepare("SELECT 1").bind(i).all();const directMs=performance.now()-started;
started=performance.now();await withSampledD1(observed.db,"benchmark","local",async wrapped=>{for(let i=0;i<iterations;i++)await wrapped.prepare("SELECT 1").bind(i).all();},{rate:0,observer:()=>observations++});const observedMs=performance.now()-started;
assert.deepEqual(direct.counts(),{prepares:iterations,executions:iterations});assert.deepEqual(observed.counts(),direct.counts());assert.equal(observations,1);
let attempts=0;const failing={prepare(){return{async run(){attempts++;throw new Error("D1 quota exceeded")}}}};
await assert.rejects(()=>withSampledD1(failing,"benchmark","error",wrapped=>wrapped.prepare("UPDATE x").run(),{rate:0,observer:()=>{}}),/quota exceeded/);assert.equal(attempts,1,"no retry");
console.log(JSON.stringify({iterations,directMs:Number(directMs.toFixed(2)),observedMs:Number(observedMs.toFixed(2)),deltaMs:Number((observedMs-directMs).toFixed(2)),ratio:Number((observedMs/Math.max(directMs,.001)).toFixed(2)),extraD1Queries:0,extraD1Writes:0,note:"Node wall time, not Worker CPU or Cloudflare billing"}));
