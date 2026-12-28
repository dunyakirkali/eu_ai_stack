// Graph traversal with evidence semantics. Model/software options must not
// become fabricated hardware supply chains through shared corporate nodes.
export const relation = {
  hardware: {label:'Listed hardware', group:'hardware', optional:false},
  hardware_option: {label:'Validated hardware option', group:'hardware', optional:true},
  model_option: {label:'Model catalog option', group:'optional', optional:true},
  software_option: {label:'Software integration option', group:'optional', optional:true},
  upstream: {label:'Disclosed corporate supplier', group:'upstream', optional:false}
};
const eu = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '));
const european = new Set(['CH','NO','IS','LI','GB','UK','UA']);
export function geography(country) {
  return eu.has(country)?'EU':european.has(country)?'Europe (non-EU)':country?'Outside Europe':'Unknown';
}
export const categoryLabels={compute:'GPU compute',inference:'Managed inference',platform:'Enterprise platform'};
export function createGraph(data) {
  const index=new Map(data.nodes.map(n=>[n.id,n]));
  const outgoing=new Map(data.nodes.map(n=>[n.id,[]]));
  for(const e of data.edges) outgoing.get(e.from).push(e);
  const offerings=data.nodes.filter(n=>n.kind==='offering');
  const suppliers=data.nodes.filter(n=>n.kind==='supplier');
  const title=id=>{
    const n=index.get(id);
    return n.kind==='offering'?data.companies[n.provider].name+' · '+n.name:n.name;
  };
  const country=id=>{
    const n=index.get(id);
    return n.kind==='offering'?data.companies[n.provider].country:n.country;
  };
  function paths(id,{includeOptions=true,maxDepth=5}={}) {
    if(!index.has(id)||index.get(id).kind!=='offering') return [];
    const queue=[{ids:[id],edges:[],optional:false}], found=[];
    for(let i=0;i<queue.length;i++){
      const path=queue[i];
      if(path.edges.length>=maxDepth)continue;
      for(const edge of outgoing.get(path.ids.at(-1))||[]){
        const r=relation[edge.type];
        if(path.ids.includes(edge.to))continue;
        if(!includeOptions&&r.optional)continue;
        // Only hardware supply chain edges may lead to upstream suppliers.
        if(path.edges.length && (!['hardware','hardware_option','upstream'].includes(path.edges[0].type)||edge.type!=='upstream'))continue;
        const next={ids:[...path.ids,edge.to],edges:[...path.edges,edge],optional:path.optional||r.optional};
        found.push(next);
        if(['hardware','hardware_option','upstream'].includes(edge.type))queue.push(next);
      }
    }
    return found;
  }
  function exposure(selected,supplier,options) {
    return [...new Set(selected)].flatMap(id=>paths(id,options).filter(p=>p.ids.at(-1)===supplier));
  }
  function visibleGraph(selected,options) {
    const ids=new Map([...new Set(selected)].filter(id=>index.get(id)?.kind==='offering').map(id=>[id,0]));
    const links=new Map();
    for(const id of ids.keys()){
      if(index.get(id).kind!=='offering')continue;
      for(const p of paths(id,options)){
        p.ids.forEach((v,i)=>ids.set(v,Math.min(ids.get(v)??Infinity,i)));
        for(const e of p.edges)links.set(e.from+'|'+e.to+'|'+e.type,e);
      }
    }
    return {nodes:[...ids].map(([id,depth])=>({id,depth})),edges:[...links.values()]};
  }
  function candidates(id,supplier,options) {
    const n=index.get(id);
    if(!n||n.kind!=='offering')return [];
    return offerings.filter(o=>o.id!==id&&o.category===n.category)
      .map(o=>({offering:o,paths:exposure([o.id],supplier,options)}))
      .sort((a,b)=>Number(a.offering.status!=='listed')-Number(b.offering.status!=='listed')||Number(a.paths.length>0)-Number(b.paths.length>0)||title(a.offering.id).localeCompare(title(b.offering.id)));
  }
  return {index,offerings,suppliers,title,country,paths,exposure,visibleGraph,candidates};
}
export function validateData(data,catalog=[]) {
  const fail=m=>{throw new Error(m)};
  const seen=new Set(), sources=data.sources;
  const hasSource=id=>typeof id==='string'&&Object.hasOwn(sources,id);
  for(const [id,s] of Object.entries(sources)){
    if(!s.title||!s.kind||!/^https:\/\//.test(s.url)||!/^\d{4}-\d{2}-\d{2}$/.test(s.checked))fail('Invalid source: '+id);
  }
  for(const [id,p] of Object.entries(data.companies)){
    if(!p.name||!/^[A-Z]{2}$/.test(p.country))fail('Invalid provider: '+id);
    if(p.countrySource==='root_catalog'&&catalog.length&&!catalog.some(c=>c.name===p.catalogName&&c.country===p.country))fail('Catalog mismatch: '+id);
    if(p.countrySource&&p.countrySource!=='root_catalog'&&!hasSource(p.countrySource))fail('Missing country evidence: '+id);
  }
  for(const n of data.nodes){
    if(!n.id||seen.has(n.id)||!n.name||!n.description)fail('Invalid or duplicate node: '+n.id);
    seen.add(n.id);
    if(n.kind==='offering'){
      if(!data.companies[n.provider]||!categoryLabels[n.category]||!hasSource(n.source)||!['listed','announced','preview'].includes(n.status))fail('Invalid offering: '+n.id);
      for(const field of ['regionSource','portabilitySource'])if(n[field]!==null&&!hasSource(n[field]))fail('Invalid evidence: '+n.id+' '+field);
    }else if(n.kind!=='supplier'||!/^[A-Z]{2}$/.test(n.country)||!n.category)fail('Invalid supplier: '+n.id);
  }
  const keys=new Set();
  for(const e of data.edges){
    const key=e.from+'|'+e.to+'|'+e.type;
    const from=data.nodes.find(n=>n.id===e.from),to=data.nodes.find(n=>n.id===e.to);
    if(!from||to?.kind!=='supplier'||e.from===e.to||!relation[e.type]||!hasSource(e.source)||!e.claim||keys.has(key))fail('Invalid edge: '+key);
    if((e.type==='upstream')!==(from.kind==='supplier'))fail('Incorrect edge scope: '+key);
    keys.add(key);
  }
  return true;
}
