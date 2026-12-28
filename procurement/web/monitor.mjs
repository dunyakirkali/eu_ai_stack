// Connect evidence-document review signals to the existing typed graph.
// Report files are data, not instructions. URLs always come from the catalog.
const STATUSES=new Set(['baseline','changed','unchanged','unavailable']);
const digestOk=s=>s===null||typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
export function validateReport(report,data) {
  if(!report||report.schema!==1||report.kind!=='evidence-monitor'||!Array.isArray(report.sources)||
     typeof report.generated_at!=='string'||!Number.isFinite(Date.parse(report.generated_at))||
     report.sources.length>500)throw new Error('Unsupported evidence report');
  const seen=new Set(),rows=[];
  for(const row of report.sources){
    if(!row||typeof row.source_id!=='string'||seen.has(row.source_id)||!STATUSES.has(row.status)||
       typeof row.pending_review!=='boolean'||!Number.isInteger(row.consecutive_failures)||row.consecutive_failures<0||
       !digestOk(row.baseline_digest)||!digestOk(row.observed_digest))throw new Error('Invalid evidence report row');
    seen.add(row.source_id);
    const canonical=data.sources[row.source_id];
    // Reports from a different catalog revision can contain retired sources.
    // Unknown or URL-mismatched sources must not be interpreted on this graph.
    if(!canonical||canonical.url!==row.url)continue;
    rows.push({source_id:row.source_id,status:row.status,pending_review:row.pending_review,
      consecutive_failures:row.consecutive_failures,baseline_digest:row.baseline_digest,observed_digest:row.observed_digest,
      last_success_at:typeof row.last_success_at==='string'?row.last_success_at.slice(0,40):null,
      note:typeof row.note==='string'?row.note.slice(0,160):null,
      review_pin_present:row.review_pin_present===true});
  }
  return {generated_at:report.generated_at,baseline_missing:report.baseline_missing===true,
    catalog_snapshot:report.catalog_snapshot,synthetic:report.synthetic===true,rows,omitted:report.sources.length-rows.length};
}
export function impactForSource(data,graph,sourceId,selected,options={includeOptions:true}) {
  const relevant=[];
  for(const id of new Set(selected)){
    const offering=graph.index.get(id);
    if(offering?.kind!=='offering')continue;
    const reasons=[];
    const provider=data.companies[offering.provider];
    if([offering.source,offering.regionSource,offering.portabilitySource,provider.countrySource].includes(sourceId))reasons.push({kind:'offering',optional:false,label:'Offering / deployment evidence'});
    for(const p of graph.paths(id,options)){
      // Only a path ending at the sourced edge is necessary, rather than
      // listing every longer continuation through the same edge.
      if(p.edges.at(-1)?.source!==sourceId)continue;
      reasons.push({kind:p.edges.length>1?'upstream':'direct',optional:p.optional,
        label:p.ids.map(graph.title).join(' › ')});
    }
    if(reasons.length)relevant.push({id,reasons});
  }
  return relevant;
}
export function reviewSignals(report,data,graph,selected,options={includeOptions:true}) {
  return report.rows.filter(row=>row.pending_review||row.status==='unavailable'||row.note)
    .map(row=>({...row,impact:impactForSource(data,graph,row.source_id,selected,options)}))
    .sort((a,b)=>Number(b.pending_review)-Number(a.pending_review)||b.consecutive_failures-a.consecutive_failures||a.source_id.localeCompare(b.source_id));
}
export function sampleReport(data) {
  // Synthetic, explicitly labelled. Never treated as an actual observation.
  const row=(id,status,extra={})=>({source_id:id,url:data.sources[id].url,status,
    pending_review:status==='changed',consecutive_failures:0,
    baseline_digest:'a'.repeat(64),observed_digest:status==='changed'?'b'.repeat(64):'a'.repeat(64),last_success_at:'2026-12-23T00:00:00Z',...extra});
  return {schema:1,kind:'evidence-monitor',generated_at:'2026-12-23T00:00:00Z',catalog_snapshot:data.snapshot,
    synthetic:true,baseline_missing:false,sources:[
      row('nv-filing','changed'),
      row('scw-gpu','unavailable',{consecutive_failures:3}),
      row('ovh-models','changed'),
      row('ion-gpu','unchanged')
    ]};
}
export function mountMonitor(data,graph,getSelected,getOptions) {
  const $=id=>document.getElementById(id);
  const el=(tag,cls,text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x};
  let saved=null,report=null;
  try {
    const value=JSON.parse(localStorage.getItem('eu-ai-stack.watchlist.v1')||'null');
    if(Array.isArray(value))saved=[...new Set(value)].filter(id=>graph.index.get(id)?.kind==='offering').slice(0,5);
  } catch {}
  const watch=()=>saved??getSelected();
  const status=row=>row.pending_review?'Content changed · review':row.status==='unavailable'?(row.consecutive_failures>=3?'Persistent fetch failure':'Fetch unavailable'):row.note?'New baseline · review':'Baseline';
  const date=value=>value?value.replace('T',' ').slice(0,16)+' UTC':'No successful observation';
  function render(){
    const ids=watch();
    $('watch-summary').textContent=(saved?'Saved watchlist: ':'Current stack: ')+(ids.length?ids.map(graph.title).join(' · '):'No offerings selected');
    $('watch-clear').disabled=saved===null;
    $('watch-save').disabled=!getSelected().length;
    $('monitor-results').replaceChildren();
    $('monitor-status').textContent=report?(report.synthetic?'SIMULATED EXAMPLE — not live changes. ':'Evidence report: '+date(report.generated_at)+'. ')+(report.baseline_missing?'Previous cache/local state was missing; the monitor used available committed baselines. ':'')+(report.omitted?report.omitted+' report sources omitted because the catalog URL did not match. ':'')+(report.catalog_snapshot!==data.snapshot?'Catalog snapshot differs; verify current mappings. ':''):'No report loaded. Import an evidence monitor report or try the synthetic example.';
    $('watch-stats').replaceChildren();
    if(!report)return;
    const rows=reviewSignals(report,data,graph,ids,getOptions()), matched=rows.filter(r=>r.impact.length);
    const stats=[[matched.filter(r=>r.pending_review).length,'Watched content reviews'],[matched.filter(r=>r.status==='unavailable').length,'Watched fetch failures'],[rows.length,'All review signals']];
    for(const [number,label] of stats){const stat=el('div','watch-stat');stat.append(el('strong','',number),el('span','',label));$('watch-stats').append(stat)}
    const visible=$('watch-only').checked?matched:rows;
    if(!visible.length){$('monitor-results').append(el('p','muted','No matching review signals in the loaded report. Unknown dependencies remain unknown.'));return}
    for(const row of visible){
      const s=data.sources[row.source_id];
      const card=el('article','monitor-row');
      const header=el('div','monitor-row-head');header.append(el('strong','',s.title),el('span','tag '+(row.pending_review?'linked':'optional'),status(row)));
      const a=el('a','source','Open original source');a.href=s.url;a.target='_blank';a.rel='noopener noreferrer';
      card.append(header,a,el('p','muted','Last success: '+date(row.last_success_at)+(row.consecutive_failures?' · '+row.consecutive_failures+' consecutive failures':'')+(row.note?' · '+row.note:'')));
      if(row.pending_review&&row.observed_digest){const d=el('details','monitor-fingerprints');d.append(el('summary','','Review fingerprints'),el('code','', 'Baseline: '+(row.baseline_digest??'unknown')),el('code','','Latest observation: '+row.observed_digest));card.append(d)}
      if(row.impact.length){
        const list=el('ul','monitor-impacts');
        for(const impact of row.impact){const li=el('li');li.append(el('strong','',graph.title(impact.id)));const reason=el('small','',impact.reasons.map(x=>(x.optional?'Optional · ':'')+x.label).join(' | '));li.append(reason);list.append(li)}card.append(list)
      }else card.append(el('p','muted','No mapped path to watched offerings in this snapshot.'));
      $('monitor-results').append(card);
    }
  }
  $('watch-save').addEventListener('click',()=>{
    saved=[...getSelected()];
    try{localStorage.setItem('eu-ai-stack.watchlist.v1',JSON.stringify(saved))}catch{}
    render();
  });
  $('watch-clear').addEventListener('click',()=>{
    saved=null;try{localStorage.removeItem('eu-ai-stack.watchlist.v1')}catch{}render();
  });
  $('watch-only').addEventListener('change',render);
  $('monitor-demo').addEventListener('click',()=>{report=validateReport(sampleReport(data),data);render()});
  $('monitor-file').addEventListener('change',async e=>{
    const f=e.target.files?.[0];if(!f)return;
    try{
      if(f.size>2*1024*1024)throw new Error('Report exceeds 2 MiB');
      const candidate=validateReport(JSON.parse(await f.text()),data);
      report=candidate;render();
    }catch(error){$('monitor-status').textContent='Report not loaded: '+error.message}
    finally{e.target.value=''}
  });
  render();return render;
}
