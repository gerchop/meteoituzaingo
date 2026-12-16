import assert from 'node:assert/strict';
import { CERTIFIED_RECORD_METRICS, planCheckpointReuse } from '../src/weather-certification-checkpoint.js';

const start='2023-01-01';
const next = date => new Date(Date.parse(`${date}T00:00:00Z`)+86_400_000).toISOString().slice(0,10);
function fixture(count) {
  const days=[];let date=start;
  for(let i=0;i<count;i++){days.push({date,status:'sealed',revision:7,fingerprint:'a'.repeat(64)});date=next(date);}
  const through=days.at(-1).date;
  const records=CERTIFIED_RECORD_METRICS.map(metric=>({metric,status:'sealed',revision:7,value:1,observedAt:metric==='precipitation_daily_max'?null:'2023-01-01T12:00:00Z',localDate:metric==='precipitation_daily_max'?start:null}));
  return {firstDate:start,frontier:date,state:{certifiedThrough:through,relevantRevision:7,dirtyFrom:null},checkpoint:{version:1,status:'sealed',firstDate:start,through,revision:7},days,records};
}
const sample=fixture(3);
assert.deepEqual(planCheckpointReuse(sample),{reuse:true,validationStart:'2023-01-04',reason:'sealed_contiguous_checkpoint'});
assert.deepEqual(planCheckpointReuse(structuredClone(sample)),planCheckpointReuse(sample),'pure planning is idempotent');
const newDayDirty=structuredClone(sample);newDayDirty.state.dirtyFrom='2023-01-04';assert.equal(planCheckpointReuse(newDayDirty).reuse,true);
const cases=[
  [x=>{x.checkpoint=null},'no_sealed_checkpoint'],
  [x=>{x.checkpoint.status='provisional'},'no_sealed_checkpoint'],
  [x=>{x.days.splice(1,1)},'incomplete_day_evidence'],
  [x=>{x.days[0].status='provisional'},'incomplete_day_evidence'],
  [x=>{x.state.relevantRevision++},'revision_changed'],
  [x=>{x.state.dirtyFrom='2023-01-02'},'historical_invalidation'],
  [x=>{x.state.activeFrontier=x.frontier},'active_attempt_requires_legacy_resume'],
  [x=>{x.records.pop()},'incomplete_records'],
  [x=>{x.records[0].revision++},'invalid_records'],
  [x=>{x.records[0].observedAt='2024-01-01T12:00:00Z'},'invalid_records'],
  [x=>{x.records[1].metric=x.records[0].metric},'invalid_records'],
];
for(const [change,reason] of cases){const data=structuredClone(sample);change(data);const result=planCheckpointReuse(data);assert.equal(result.reuse,false,reason);assert.equal(result.reason,reason);assert.equal(result.validationStart,start);}
for(const years of [1,2,3]){const days=years*365;const result=planCheckpointReuse(fixture(days));assert.equal(result.reuse,true);console.log(`planning model ${years}y: baseline=${days+1} day revalidations; new work=1; proof examined=${days} days; D1 reads unmeasured`);}
console.log('P1-C7 checkpoint eligibility unit tests: PASS (not integrated into runner)');
