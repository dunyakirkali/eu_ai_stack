import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createGraph} from '../web/graph.mjs';
import {validateReport,impactForSource,reviewSignals,sampleReport} from '../web/monitor.mjs';
const data=JSON.parse(readFileSync(new URL('../web/data.json',import.meta.url),'utf8')), graph=createGraph(data);
test('upstream source affects hardware offerings but not optional model usage',()=>{
  const results=impactForSource(data,graph,'nv-filing',['scw-gpu','ovh-gpu','ovh-infer']);
  assert.deepEqual(results.map(x=>x.id),['scw-gpu','ovh-gpu']);
  assert.ok(results[0].reasons.every(r=>r.kind==='upstream'));
});
test('direct model catalog source impact respects optional paths but offering source survives',()=>{
  assert.equal(impactForSource(data,graph,'ovh-models',['ovh-infer']).length,1);
  assert.ok(impactForSource(data,graph,'ovh-models',['ovh-infer'])[0].reasons.some(r=>r.optional));
  assert.ok(impactForSource(data,graph,'ovh-models',['ovh-infer'],{includeOptions:false})[0].reasons.every(r=>!r.optional));
});
test('sample is explicitly synthetic and only relevant source review signals are matched',()=>{
  const report=validateReport(sampleReport(data),data);
  assert.equal(report.synthetic,true);
  const rows=reviewSignals(report,data,graph,['scw-gpu','ovh-gpu','up-gpu']);
  assert.equal(rows.length,3);
  assert.equal(rows.filter(r=>r.impact.length).length,2);
});
test('report imports reject malformed rows and omit unknown or URL-mismatched sources',()=>{
  const sample=sampleReport(data);
  const changed=structuredClone(sample);changed.sources[0].url='https://unverified.example/';
  assert.equal(validateReport(changed,data).omitted,1);
  const invalid=structuredClone(sample);invalid.sources[0].status='anything';
  assert.throws(()=>validateReport(invalid,data));
  const duplicate=structuredClone(sample);duplicate.sources.push(duplicate.sources[0]);
  assert.throws(()=>validateReport(duplicate,data));
});
