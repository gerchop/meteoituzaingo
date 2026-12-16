// Local feasibility test only; not a migration or a production barrier.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir=mkdtempSync(path.join(tmpdir(),'smn-barrier-test-'));
const file=path.join(dir,'local.sqlite');
const old=new DatabaseSync(file),control=new DatabaseSync(file);
try {
  old.exec(readFileSync(new URL('../migrations/0006_create_smn_cap_ingestion.sql',import.meta.url),'utf8'));
  old.exec("CREATE TABLE transition_guard(id INTEGER PRIMARY KEY CHECK(id=1),blocked INTEGER NOT NULL); INSERT INTO transition_guard VALUES(1,0); CREATE TABLE observation_fixture(id INTEGER PRIMARY KEY); INSERT INTO smn_ingestion_state(id,updated_at) VALUES(1,'2026-01-01');");
  for(const table of ['smn_ingestion_state','smn_cap_items','smn_cap_references']) for(const op of ['INSERT','UPDATE','DELETE']) old.exec(`CREATE TRIGGER guard_${table}_${op} BEFORE ${op} ON ${table} WHEN (SELECT blocked FROM transition_guard WHERE id=1)=1 BEGIN SELECT RAISE(ABORT,'SMN_TRANSITION_BLOCKED'); END;`);
  // SQLite serializes the barrier with an existing writer. A barrier must not
  // be reported active if that writer prevents its commit.
  old.exec("BEGIN IMMEDIATE; UPDATE smn_ingestion_state SET lease_until='2099-01-01' WHERE id=1");
  assert.throws(()=>control.exec('UPDATE transition_guard SET blocked=1 WHERE id=1'),/locked/i);
  old.exec('COMMIT');
  control.exec('UPDATE transition_guard SET blocked=1 WHERE id=1');
  for(const sql of ["UPDATE smn_ingestion_state SET lease_until=NULL WHERE id=1","INSERT INTO smn_ingestion_state(id,updated_at) VALUES(1,'x')","DELETE FROM smn_ingestion_state WHERE id=1","INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES('x','pending','x','x')","UPDATE smn_cap_items SET attempts=1","DELETE FROM smn_cap_items","INSERT INTO smn_cap_references VALUES('x','y','UPDATE','x')","UPDATE smn_cap_references SET created_at='x'","DELETE FROM smn_cap_references"]) {
    // UPDATE/DELETE triggers require a row to match; fixtures are inserted below.
    if(sql==='UPDATE smn_cap_items SET attempts=1'||sql==='DELETE FROM smn_cap_items'||sql==="UPDATE smn_cap_references SET created_at='x'"||sql==='DELETE FROM smn_cap_references') continue;
    assert.throws(()=>old.exec(sql),/SMN_TRANSITION_BLOCKED/);
  }
  old.exec('INSERT INTO observation_fixture VALUES(1)');
  control.exec('UPDATE transition_guard SET blocked=0 WHERE id=1');
  old.exec("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES('x','pending','x','x'); INSERT INTO smn_cap_references VALUES('x','y','UPDATE','x')");
  control.exec('UPDATE transition_guard SET blocked=1 WHERE id=1');
  for(const sql of ["UPDATE smn_cap_items SET attempts=1","DELETE FROM smn_cap_items","UPDATE smn_cap_references SET created_at='x'","DELETE FROM smn_cap_references"]) assert.throws(()=>old.exec(sql),/SMN_TRANSITION_BLOCKED/);
  assert.equal(old.prepare('SELECT count(*) AS n FROM observation_fixture').get().n,1);
  control.exec('UPDATE transition_guard SET blocked=0 WHERE id=1');
  old.exec('UPDATE smn_ingestion_state SET lease_until=NULL WHERE id=1');
  console.log('Local SMN barrier feasibility: PASS; old and new SMN writers both blocked while enabled');
} finally {old.close();control.close();}
