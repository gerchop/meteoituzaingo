export const QUOTA_STATES = Object.freeze({ NORMAL:"NORMAL", PREVENTIVE:"PREVENTIVE", WARNING:"WARNING", CRITICAL:"CRITICAL", UNKNOWN:"UNKNOWN" });
export const D1_FREE_DAILY = Object.freeze({ rowsRead:5_000_000, rowsWritten:100_000 });
export const DEFAULT_THRESHOLDS = Object.freeze({read:{preventive:2_500_000,warning:3_500_000,critical:4_500_000,release:250_000},write:{preventive:50_000,warning:70_000,critical:90_000,release:5_000},maxAgeMs:20*60*1000});

const rank={NORMAL:0,PREVENTIVE:1,WARNING:2,CRITICAL:3,UNKNOWN:4};
function level(value,t){return value>=t.critical?QUOTA_STATES.CRITICAL:value>=t.warning?QUOTA_STATES.WARNING:value>=t.preventive?QUOTA_STATES.PREVENTIVE:QUOTA_STATES.NORMAL;}
export function classifyQuota(snapshot,previous=QUOTA_STATES.UNKNOWN,now=Date.now(),thresholds=DEFAULT_THRESHOLDS){
  if(!snapshot||!Number.isFinite(snapshot.measuredAt)||now-snapshot.measuredAt>thresholds.maxAgeMs||!Number.isFinite(snapshot.rowsRead)||!Number.isFinite(snapshot.rowsWritten))return QUOTA_STATES.UNKNOWN;
  const readLevel=level(snapshot.rowsRead,thresholds.read),writeLevel=level(snapshot.rowsWritten,thresholds.write);const candidate=rank[readLevel]>=rank[writeLevel]?readLevel:writeLevel;
  if(previous===QUOTA_STATES.UNKNOWN)return candidate;
  if(!rank[previous]||rank[candidate]>=rank[previous])return candidate;
  const name=previous===QUOTA_STATES.CRITICAL?"critical":previous===QUOTA_STATES.WARNING?"warning":"preventive";
  return snapshot.rowsRead>=thresholds.read[name]-thresholds.read.release||snapshot.rowsWritten>=thresholds.write[name]-thresholds.write.release?previous:candidate;
}

export function quotaMode(env){const value=String(env?.D1_QUOTA_PROTECTION_MODE||"observe");return ["off","observe","enforce"].includes(value)?value:"observe";}
export function isEssentialWork(component){return ["capture","incremental","ema","smn"].includes(component);}
export function quotaDecision({mode="observe",state=QUOTA_STATES.UNKNOWN,component="api",expensive=false}={}){
  if(mode!=="enforce"||isEssentialWork(component))return {allowed:true,observed:mode==="observe",reason:null};
  // UNKNOWN is lack of global evidence, not proof of exhaustion. Component-level
  // budgets remain active, but UNKNOWN alone must not create an indefinite ban.
  if(expensive&&[QUOTA_STATES.WARNING,QUOTA_STATES.CRITICAL].includes(state))return {allowed:false,observed:false,reason:`d1_quota_${state.toLowerCase()}`};
  if(expensive&&state===QUOTA_STATES.UNKNOWN)return {allowed:true,observed:false,reason:"d1_quota_unknown_unconfirmed"};
  return {allowed:true,observed:false,reason:null};
}

let meter={utcDay:null,rowsRead:0,rowsWritten:0,queries:0,unknownReports:0,updatedAt:0,state:QUOTA_STATES.UNKNOWN,components:{}};
function utcDay(now){return new Date(now).toISOString().slice(0,10);}
export function resetQuotaMeter(){meter={utcDay:null,rowsRead:0,rowsWritten:0,queries:0,unknownReports:0,updatedAt:0,state:QUOTA_STATES.UNKNOWN,components:{}};}
export function observeD1Summary(summary,now=Date.now()){
  const day=utcDay(now);if(meter.utcDay!==day)meter={utcDay:day,rowsRead:0,rowsWritten:0,queries:0,unknownReports:0,updatedAt:0,state:QUOTA_STATES.UNKNOWN,components:{}};
  const name=String(summary?.component||"unknown");const component=meter.components[name]??={queries:0,rowsRead:0,rowsWritten:0,unknownReports:0};component.queries+=Number(summary?.queries)||0;
  meter.queries+=Number(summary?.queries)||0;
  if(Number.isFinite(summary?.rowsRead)){meter.rowsRead+=summary.rowsRead;component.rowsRead+=summary.rowsRead;}else{meter.unknownReports++;component.unknownReports++;}
  if(Number.isFinite(summary?.rowsWritten)){meter.rowsWritten+=summary.rowsWritten;component.rowsWritten+=summary.rowsWritten;}else{meter.unknownReports++;component.unknownReports++;}
  meter.updatedAt=now;
  const exact=meter.unknownReports===0;
  meter.state=exact?classifyQuota({rowsRead:meter.rowsRead,rowsWritten:meter.rowsWritten,measuredAt:now},meter.state,now):QUOTA_STATES.UNKNOWN;
  return quotaSnapshot(now);
}
export function quotaSnapshot(now=Date.now()){return {...meter,components:structuredClone(meter.components),source:meter.unknownReports?"runtime_lower_bound":"runtime_reported",ageMs:meter.updatedAt?now-meter.updatedAt:null};}
export function runtimeQuotaState(){return meter.state;}

export function quotaObserver(component,logger=console.log){return(summary)=>{const before=meter.state;const snapshot=observeD1Summary(summary);if(snapshot.state!==before)try{logger("[d1-quota]",JSON.stringify({component,state:snapshot.state,source:snapshot.source,rowsRead:snapshot.rowsRead,rowsWritten:snapshot.rowsWritten,utcDay:snapshot.utcDay}));}catch{/* logging is isolated */}};}
