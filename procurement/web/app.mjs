import {createGraph, validateData, geography, categoryLabels, relation} from './graph.mjs';
import {mountMonitor} from './monitor.mjs';
const $=id=>document.getElementById(id);
const res=await fetch('./data.json');
if(!res.ok) throw new Error('Unable to load public snapshot');
const data=await res.json();
validateData(data);
const g=createGraph(data);
const state={selected:['scw-gpu','ovh-gpu','up-gpu'],supplier:'nvidia',focus:'scw-gpu',alternative:'scw-gpu',includeOptions:true};
const options=()=>({includeOptions:state.includeOptions});
const statusLabel=s=>({listed:'Listed offering',announced:'Announced · verify availability',preview:'Public preview'}[s]||s);
const el=(tag,cls,text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x};
const append=(p,...children)=>{p.append(...children);return p};
function source(id){
  const s=data.sources[id];
  if(!s)return el('span','source-meta','Not independently verified');
  const a=el('a','source',s.title);a.href=s.url;a.target='_blank';a.rel='noopener noreferrer';
  return append(el('span','source-wrap'),a,el('span','source-meta',' · '+s.kind+' · checked '+s.checked));
}
function btn(label,fn,cls='button subtle'){const b=el('button',cls,label);b.type='button';b.addEventListener('click',fn);return b}
function selectOptions(node,choices,value){
  node.replaceChildren(...choices.map(([id,label])=>{const el=document.createElement('option');el.value=id;el.textContent=label;return el}));
  node.value=value;
}
function setSelected(ids){
  state.selected=[...new Set(ids)].filter(id=>g.index.get(id)?.kind==='offering').slice(0,5);
  if(!state.selected.includes(state.alternative))state.alternative=state.selected[0]||'';
  if(!state.selected.includes(state.focus)&&g.index.get(state.focus)?.kind!=='supplier')state.focus=state.selected[0]||state.supplier;
  render();
}
function toggle(id,checked){
  if(checked&&state.selected.length>=5){$('selection-status').textContent='You can compare up to five offerings. Remove one first.';renderOfferings();return}
  if(checked){state.focus=id;state.alternative=id;setSelected([...state.selected,id])}
  else setSelected(state.selected.filter(x=>x!==id));
}
function focusNode(id){
  state.focus=id;
  if(g.index.get(id).kind==='supplier')state.supplier=id;
  else if(state.selected.includes(id))state.alternative=id;
  renderResults();
}
function renderOfferings(){
  const q=$('search').value.toLowerCase().trim(),category=$('category').value,eu=$('eu-only').checked;
  const list=g.offerings.filter(n=>(!category||category===n.category)&&(!eu||geography(g.country(n.id))==='EU')&&[g.title(n.id),g.country(n.id),categoryLabels[n.category],n.region].join(' ').toLowerCase().includes(q));
  $('catalog-count').textContent=list.length+' / '+g.offerings.length+' offerings';
  $('selected-count').textContent=state.selected.length+' / 5 selected';
  $('selected-chips').replaceChildren(...state.selected.map(id=>btn(g.title(id)+' ×',()=>toggle(id,false),'chip')));
  const rows=list.map(n=>{
    const checked=state.selected.includes(n.id),label=el('label','offering-row'+(checked?' selected':''));
    const input=el('input');input.type='checkbox';input.checked=checked;input.setAttribute('aria-label',g.title(n.id));input.disabled=!checked&&state.selected.length>=5;
    input.addEventListener('change',()=>toggle(n.id,input.checked));
    const details=append(el('div'),el('strong','',g.title(n.id)),el('small','',g.country(n.id)+' · '+categoryLabels[n.category]));
    if(n.status!=='listed')details.append(el('span','tag '+n.status,statusLabel(n.status)));
    label.append(input,details);
    return label;
  });
  $('offerings').replaceChildren(...(rows.length?rows:[el('p','muted','No offerings match these filters.')]));
}
function renderStats(){
  const v=g.visibleGraph(state.selected,options()),selected=state.selected;
  const supplierNodes=v.nodes.filter(n=>n.depth>0);
  const external=supplierNodes.filter(n=>geography(g.country(n.id))!=='EU');
  const shared=g.suppliers.filter(s=>new Set(g.exposure(selected,s.id,options()).map(p=>p.ids[0])).size>=2);
  const list=[[selected.length,'Selected offerings'],[external.length,'Non-EU supplier nodes'],[shared.length,'Shared supplier nodes']];
  $('stats').replaceChildren(...list.map(([n,label])=>append(el('div','stat'),el('strong','',n),el('span','',label))));
}
const NS='http://www.w3.org/2000/svg';
function sv(tag,attrs={},text){
  const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;return n;
}
function shorten(value,len){return value.length>len?value.slice(0,len-1)+'…':value}
function renderGraph(){
  const svg=$('graph'),v=g.visibleGraph(state.selected,options());
  const columns=[v.nodes.filter(n=>n.depth===0),v.nodes.filter(n=>n.depth===1),v.nodes.filter(n=>n.depth>=2)];
  const width=940,height=Math.max(210,...columns.map(c=>c.length*62+62)),positions=new Map(),xs=[15,330,645],nodeW=280,nodeH=49;
  svg.setAttribute('viewBox','0 0 '+width+' '+height);svg.replaceChildren();
  if(!state.selected.length){svg.append(sv('text',{x:width/2,y:height/2,'text-anchor':'middle',class:'col-title'},'Select offerings to reveal documented relationships.'));return}
  const defs=sv('defs');for(const [id,color] of [['hardware','#7597c2'],['option','#ad793e'],['upstream','#9b84b7']]){
    const marker=sv('marker',{id:'arrow-'+id,viewBox:'0 0 8 8',refX:7,refY:4,markerWidth:5,markerHeight:5,orient:'auto'});
    marker.append(sv('path',{d:'M0 0L8 4L0 8Z',fill:color}));defs.append(marker)
  }svg.append(defs);
  columns.forEach((list,col)=>{
    svg.append(sv('text',{x:xs[col]+4,y:23,class:'col-title'},['SELECTED OFFERINGS','DIRECT RELATIONSHIPS','UPSTREAM SUPPLIERS'][col]));
    list.forEach((n,i)=>positions.set(n.id,{x:xs[col],y:42+i*62}));
  });
  const marked=new Set(g.exposure(state.selected,state.supplier,options()).flatMap(p=>p.edges.map(e=>e.from+'|'+e.to+'|'+e.type)));
  for(const e of v.edges){
    const from=positions.get(e.from),to=positions.get(e.to);
    const x1=from.x+nodeW,y1=from.y+nodeH/2,x2=to.x,y2=to.y+nodeH/2,mid=(x1+x2)/2;
    const cls=e.type==='upstream'?'upstream':relation[e.type].optional?'option':'hardware';
    const line=sv('path',{d:'M '+x1+' '+y1+' C '+mid+' '+y1+', '+mid+' '+y2+', '+(x2-4)+' '+y2,class:'graph-link '+cls+(marked.has(e.from+'|'+e.to+'|'+e.type)?' highlight':''),'marker-end':'url(#arrow-'+cls+')'});
    line.append(sv('title',{},relation[e.type].label+': '+e.claim));svg.append(line);
  }
  for(const n of v.nodes){
    const p=positions.get(n.id),node=g.index.get(n.id),isOffering=node.kind==='offering',country=g.country(n.id),region=geography(country);
    const k=sv('g',{class:'graph-node '+(isOffering?'offering':region==='EU'?'eu':'non-eu')+((state.focus===n.id||state.supplier===n.id)?' active':''),role:'button',tabindex:'0','aria-label':'Inspect '+g.title(n.id),transform:'translate('+p.x+' '+p.y+')'});
    k.append(sv('rect',{width:nodeW,height:nodeH,rx:9}),sv('title',{},g.title(n.id)));
    k.append(sv('text',{x:12,y:19},shorten(isOffering?data.companies[node.provider].name+' · '+node.name:node.name,40)));
    k.append(sv('text',{x:12,y:35,class:'subtext'},shorten(country+' · '+region+' · '+(isOffering?categoryLabels[node.category]:node.category),48)));
    const action=()=>focusNode(n.id);k.addEventListener('click',action);k.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();action()}});svg.append(k);
  }
}
function pathType(p){return p.optional?'Optional configuration':p.edges.length>1?'Upstream corporate exposure':'Listed hardware relationship'}
function renderExposure(){
  selectOptions($('supplier'),g.suppliers.map(n=>[n.id,n.name+' · '+n.country]).sort((a,b)=>a[1].localeCompare(b[1])),state.supplier);
  const p=g.exposure(state.selected,state.supplier,options());
  const impacted=new Set(p.map(x=>x.ids[0]));
  const supplier=g.index.get(state.supplier);
  $('exposure-summary').textContent=impacted.size?impacted.size+' of '+state.selected.length+' selected offerings have a documented path to '+supplier.name+'. This is a review signal; it is not an outage prediction.':state.selected.length?'No documented path to '+supplier.name+' in the selected relationships. Absence of evidence is not independence.':'Select offerings to trace supplier relationships.';
  const rows=p.map(p=>{
    const row=append(el('div','path'),el('strong','',g.title(p.ids[0])),el('span','tag '+(p.optional?'optional':'linked'),pathType(p)));
    const trail=el('div','path-trail');p.ids.forEach((id,i)=>{if(i)trail.append(el('b','','›'));trail.append(el('span','',g.title(id)))});row.append(trail);
    const detail=el('details');detail.append(el('summary','','View source evidence'));const ul=el('ul');
    for(const edge of p.edges){const li=append(el('li'),el('span','',relation[edge.type].label+': '+edge.claim+' '),source(edge.source));ul.append(li)}detail.append(ul);row.append(detail);return row;
  });
  $('paths').replaceChildren(...rows);
}
function renderAlternatives(){
  if(!state.selected.length){selectOptions($('alternative'),[['','Select an offering first']],'');$('alternative').disabled=true;$('alternatives').replaceChildren();return}
  $('alternative').disabled=false;
  selectOptions($('alternative'),state.selected.map(id=>[id,g.title(id)]),state.alternative);
  const candidates=g.candidates(state.alternative,state.supplier,options());
  $('alternatives').replaceChildren(...(candidates.length?candidates.map(({offering:n,paths})=>{
    const wrap=el('div','alt'),left=append(el('div'),el('strong','',g.title(n.id)),el('small','',g.country(n.id)+' · '+n.region+' · '+statusLabel(n.status)),el('span','tag '+(paths.length?'linked':'unknown'),paths.length?(paths.some(p=>!p.optional)?'Documented path':'Optional path'):'No path in snapshot'));
    const action=btn(state.selected.includes(n.id)?'Selected':'Swap',()=>{const previous=state.alternative;state.focus=n.id;state.alternative=n.id;setSelected(state.selected.map(x=>x===previous?n.id:x))});action.disabled=state.selected.includes(n.id);
    return append(wrap,left,action);
  }):[el('p','muted','No same-category alternatives in this snapshot.')]));
}
function fact(label,value,id){
  const f=append(el('div','fact'),el('strong','',label),el('span','',value));if(id)f.append(source(id));return f;
}
function evidenceRow(edge){
  return append(el('div','evidence-row'),el('strong','',g.title(edge.from)+' › '+g.title(edge.to)),el('p','',relation[edge.type].label+': '+edge.claim),source(edge.source));
}
function renderDetail(){
  const n=g.index.get(state.focus);if(!n){$('detail').replaceChildren(el('p','muted','Select an offering or supplier.'));return}
  const detail=append(el('div'),append(el('div','detail-title'),el('h3','',g.title(n.id)),el('span','tag',n.kind==='offering'?statusLabel(n.status):n.category)),el('p','',n.description));
  const facts=el('div','facts');
  if(n.kind==='offering'){
    const c=data.companies[n.provider];
    facts.append(fact('Provider HQ / catalog geography',c.country+' · '+geography(c.country)+(c.countrySource==='root_catalog'?' (original catalog)':c.countrySource?'':' (research label; verify)'),c.countrySource==='root_catalog'?null:c.countrySource),
      fact('Documented hosting / deployment',n.region,n.regionSource),
      fact('Portability evidence',n.portability,n.portabilitySource),
      fact('Ultimate ownership / legal control','Not assessed; request entity ownership and contracting details'));
    detail.append(facts,source(n.source));
  } else {
    facts.append(fact('Supplier headquarters geography',n.country+' · '+geography(n.country)+' (not operating footprint)'),
      fact('Product or factory allocation','Not assessed; request part numbers and region-specific supply mapping'));
    detail.append(facts);
  }
  const rel=data.edges.filter(e=>e.from===n.id||e.to===n.id);
  if(rel.length)detail.append(append(el('div','evidence'),...rel.map(evidenceRow)));
  detail.append(el('p','muted','Ask for current contractual entity, subprocessors, processing regions, hardware/driver bills of materials, model license, exit plan, and verified replacement capacity.'));
  $('detail').replaceChildren(detail);
}
function renderResults(){renderStats();renderGraph();renderExposure();renderAlternatives();renderDetail();renderMonitor()}
function render(){$('selection-status').textContent='';renderOfferings();renderResults()}
$('search').addEventListener('input',renderOfferings);
$('category').addEventListener('change',renderOfferings);
$('eu-only').addEventListener('change',renderOfferings);
$('gpu-preset').addEventListener('click',()=>{state.supplier='nvidia';state.includeOptions=true;$('include-options').checked=true;state.focus='scw-gpu';state.alternative='scw-gpu';setSelected(['scw-gpu','ovh-gpu','up-gpu'])});
$('inference-preset').addEventListener('click',()=>{state.supplier='meta';state.includeOptions=true;$('include-options').checked=true;state.focus='ovh-infer';state.alternative='ovh-infer';setSelected(['ovh-infer','ion-infer','stack-infer'])});
$('reset').addEventListener('click',()=>setSelected([]));
$('include-options').addEventListener('change',e=>{state.includeOptions=e.target.checked;renderResults()});
$('supplier').addEventListener('change',e=>{state.supplier=e.target.value;state.focus=state.supplier;renderResults()});
$('alternative').addEventListener('change',e=>{state.alternative=e.target.value;state.focus=state.alternative;renderResults()});
$('export').addEventListener('click',()=>{
  const text=['# EU AI Stack — evidence brief','Snapshot: '+data.snapshot,'','Supplier query: '+g.title(state.supplier),'Options included: '+state.includeOptions,'',data.method,''];
  for(const id of state.selected){
    const n=g.index.get(id);text.push('## '+g.title(id),'- Provider HQ/catalog country: '+g.country(id),'- Status: '+statusLabel(n.status),'- Documented hosting/deployment: '+n.region+(n.regionSource?' ('+data.sources[n.regionSource].url+')':''),'- Portability: '+n.portability+(n.portabilitySource?' ('+data.sources[n.portabilitySource].url+')':''),'- Ownership / legal control: unassessed','- Offering source: '+data.sources[n.source].url,'','### Supplier paths');
    const paths=g.exposure([id],state.supplier,options());
    if(!paths.length)text.push('No path in this snapshot; not evidence of independence.');
    for(const p of paths){
      text.push('- '+p.ids.map(g.title).join(' > ')+' ('+pathType(p)+')');
      for(const e of p.edges)text.push('  - '+relation[e.type].label+': '+e.claim+' — '+data.sources[e.source].url);
    }text.push('');
  }
  text.push('### Procurement follow-up','Verify ownership, contracting entity, regions, subprocessors, exact component/model, licenses, and the practical exit plan with suppliers.');
  const url=URL.createObjectURL(new Blob([text.join('\n')],{type:'text/markdown;charset=utf-8'}));const a=el('a');a.href=url;a.download='eu-ai-stack-evidence.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
$('snapshot').textContent=data.snapshot;
$('footer-data').textContent=g.offerings.length+' offerings · '+data.edges.length+' sourced relationships · '+Object.keys(data.sources).length+' evidence sources';
const renderMonitor=mountMonitor(data,g,()=>state.selected,options);
render();
