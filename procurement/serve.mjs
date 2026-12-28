import http from 'node:http';
import {readFile} from 'node:fs/promises';
const routes = new Map([
  ['/',['index.html','text/html']],['/index.html',['index.html','text/html']],
  ['/style.css',['style.css','text/css']],['/app.mjs',['app.mjs','text/javascript']],
  ['/graph.mjs',['graph.mjs','text/javascript']],['/monitor.mjs',['monitor.mjs','text/javascript']],['/data.json',['data.json','application/json']]
]);
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  const route=routes.get(new URL(req.url,'http://127.0.0.1').pathname);
  if(req.method!=='GET'||!route){res.writeHead(404);res.end('Not found');return}
  try{
    const body=await readFile(new URL('./web/'+route[0],import.meta.url));
    res.writeHead(200,{'Content-Type':route[1]+'; charset=utf-8'});res.end(body);
  }catch{res.writeHead(500);res.end('Unable to serve file')}
});
server.listen(Number(process.env.PORT??4179),'127.0.0.1',()=>console.log('EU AI Stack: http://127.0.0.1:'+server.address().port));
