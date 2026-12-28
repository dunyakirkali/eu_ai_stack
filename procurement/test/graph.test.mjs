import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createGraph,validateData,geography} from '../web/graph.mjs';
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const data=read('../web/data.json'),catalog=read('../../companies.json'),g=createGraph(data);
test('all nodes, catalog references, and relationships have valid source references',()=>{
  assert.equal(validateData(data,catalog),true);
  assert.equal(g.offerings.length,22);
  assert.ok(data.edges.every(e=>new URL(data.sources[e.source].url).protocol==='https:'));
  assert.throws(()=>validateData({...data,edges:[...data.edges,{...data.edges[0],source:'missing'}]}));
});
test('GPU concentration and direct vs corporate upstream exposure',()=>{
  const selected=['scw-gpu','ovh-gpu','up-gpu'];
  assert.equal(g.exposure(selected,'nvidia').length,3);
  assert.deepEqual(g.exposure(['scw-gpu'],'tsmc')[0].ids,['scw-gpu','nvidia','tsmc']);
  assert.ok(g.exposure(selected,'tsmc').every(p=>p.edges.at(-1).type==='upstream'));
});
test('model options do not imply hardware supplier exposure',()=>{
  assert.equal(g.exposure(['ovh-infer'],'nvidia').length,1);
  assert.equal(g.exposure(['ovh-infer'],'nvidia')[0].optional,true);
  assert.equal(g.exposure(['ovh-infer'],'tsmc').length,0);
  assert.equal(g.exposure(['ovh-infer'],'nvidia',{includeOptions:false}).length,0);
});
test('validated optional hardware can be traced but remains optional',()=>{
  assert.equal(g.exposure(['lighton-platform'],'tsmc')[0].optional,true);
  assert.equal(g.exposure(['lighton-platform'],'tsmc',{includeOptions:false}).length,0);
});
test('same-category alternatives preserve status and missing path',()=>{
  const alternatives=g.candidates('scw-gpu','nvidia');
  assert.ok(alternatives.every(a=>a.offering.category==='compute'));
  const amd=alternatives.find(a=>a.offering.id==='scw-amd');
  assert.equal(amd.offering.status,'announced');
  assert.equal(amd.paths.length,0);
  assert.equal(g.candidates('scw-gpu','amd').find(a=>a.offering.id==='scw-amd').paths.length,1);
});
test('EU is distinct from Europe and HQ is distinct from processing geography',()=>{
  assert.equal(geography('CH'),'Europe (non-EU)');
  assert.equal(geography('FR'),'EU');
  assert.equal(geography('US'),'Outside Europe');
  assert.equal(g.country('aws-infer'),'US');
  assert.match(g.index.get('aws-infer').region,/EU regions/);
});
test('cycles terminate without inventing repeated paths and graph deduplicates nodes',()=>{
  const altered={...data,edges:[...data.edges,{from:'tsmc',to:'nvidia',type:'upstream',source:'nv-filing',claim:'synthetic test only'}]};
  const cyclic=createGraph(altered);
  assert.ok(cyclic.paths('scw-gpu').every(p=>new Set(p.ids).size===p.ids.length));
  const visible=g.visibleGraph(['scw-gpu','ovh-gpu','scw-gpu']);
  assert.equal(visible.nodes.filter(n=>n.id==='nvidia').length,1);
  assert.equal(visible.nodes.filter(n=>n.id==='tsmc').length,1);
  assert.deepEqual(g.visibleGraph([]),{nodes:[],edges:[]});
});
