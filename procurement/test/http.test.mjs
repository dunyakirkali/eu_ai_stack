import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
test('local launcher serves only browser assets',async()=>{
  const child=spawn(process.execPath,[fileURLToPath(new URL('../serve.mjs',import.meta.url))],{env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit']});
  try{
    const base=await new Promise((resolve,reject)=>{
      let output='';const timer=setTimeout(()=>reject(new Error('Server did not start')),10000);
      child.on('error',e=>{clearTimeout(timer);reject(e)});
      child.on('exit',code=>{clearTimeout(timer);reject(new Error('Exited: '+code))});
      child.stdout.on('data',chunk=>{output+=chunk;const url=output.match(/http:\/\/127\.0\.0\.1:\d+/);if(url){clearTimeout(timer);resolve(url[0])}});
    });
    const home=await fetch(base);
    assert.equal(home.status,200);
    assert.match(await home.text(),/Know what your AI stack depends on/);
    const data=await (await fetch(base+'/data.json')).json();
    assert.equal(data.nodes.filter(n=>n.kind==='offering').length,22);
    for(const asset of ['style.css','app.mjs','graph.mjs','monitor.mjs'])assert.equal((await fetch(base+'/'+asset)).status,200);
    assert.equal((await fetch(base+'/../companies.json')).status,404);
    assert.equal((await fetch(base+'/serve.mjs')).status,404);
  }finally{if(child.exitCode===null){child.kill();await once(child,'exit')}}
});
