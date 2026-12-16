import assert from 'node:assert/strict';
import {withSampledD1} from '../src/d1-metrics.js';
const statement={bind(){return this;},async all(){return{results:[{x:1}],meta:{rows_read:3,rows_written:0}}},async first(){return{x:1}},async run(){return{meta:{rows_read:0,rows_written:2}}}};
const db={prepare(){return statement;},async batch(items){assert.equal(items[0],statement);return[{meta:{rows_read:1,rows_written:1}}]}};
let event;const result=await withSampledD1(db,'test','test',async wrapped=>{await wrapped.prepare('a').bind(1).all();await wrapped.batch([wrapped.prepare('b')]);return wrapped.prepare('c').first();},{rate:1,random:()=>0,logger:(_tag,json)=>event=JSON.parse(json)});
assert.deepEqual(result,{x:1});assert.equal(event.queries,3);assert.equal(event.rowsRead,null);assert.equal(event.rowsWritten,null);assert.equal(event.reportedRowsRead,4);assert.equal(event.reportedRowsWritten,1);assert.equal(event.sampleRate,1);
let logged=false;assert.equal(await withSampledD1(db,'test','off',async actual=>actual===db,{rate:0,logger:()=>logged=true}),true);assert.equal(logged,false);
await withSampledD1(db,'test','unknown',wrapped=>wrapped.prepare('c').first(),{rate:1,random:()=>0,logger:(_tag,json)=>event=JSON.parse(json)});assert.equal(event.rowsRead,null);assert.equal(event.reportedRowsRead,null);assert.equal(event.rowsWritten,null);assert.equal(event.reportedRowsWritten,null);
console.log('D1 sampled instrumentation: PASS (unknown metadata and native batch identity)');
