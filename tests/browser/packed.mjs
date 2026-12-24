// Test both artifacts in the browser, including an isolated, network-disabled file: context.
import {chromium} from 'playwright-core';
import {readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {resolve,dirname,extname,sep} from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const out=resolve('out/test');
const remote=process.argv.includes('--azure');
const samples=readdirSync('src/frontend/samples').map(n=>n.replace('.uml.json',''));
assert.equal(samples.length,31);
const zip=await JSZip.loadAsync(readFileSync('out/Uml4Agent.zip'),{checkCRC32:true});
for(const f of Object.values(zip.files)){
    const dest=resolve(out,f.name);
    assert(dest.startsWith(out+sep)&&f.name===f.unsafeOriginalName);
    mkdirSync(dirname(dest),{recursive:true});
    writeFileSync(dest,await f.async('nodebuffer'));
}
const server=createServer((req,res)=>{
    const p=new URL(req.url,'http://localhost').pathname;
    if(p==='/health'){res.writeHead(200,{'Content-Type':'application/json'});res.end('{"status":"offline"}');return}
    const file=p==='/'?'index.html':p.slice(1);
    if(!['index.html','src/frontend/index.html','uml.css','uml.js'].includes(file)){res.writeHead(404);res.end();return}
    const type={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript'};
    const deliver=()=>{res.writeHead(200,{'Content-Type':type[extname(file)],'Cache-Control':'no-store'});res.end(readFileSync('out/web/'+file))};
    if(file==='uml.js')setTimeout(deliver,350);else deliver();
});
if(!remote)await new Promise(r=>server.listen(0,'127.0.0.1',r));
const home=remote?'https://bricks4agent.japaneast.cloudapp.azure.com/uml4agent/':'http://127.0.0.1:'+server.address().port+'/';
const results=[];
try{
for (const [channel,width,height] of [['chrome',1440,900],['msedge',1024,768],['chrome',768,1024],['msedge',390,844]]){
    const browser=await chromium.launch({channel});
    try{
    for (const offline of (remote?[false]:[true,false])){
        const ctx=await browser.newContext({offline,viewport:{width,height},hasTouch:width<=1024,isMobile:width<=1024});
        const p=await ctx.newPage(),errors=[],external=[];
        p.setDefaultTimeout(12000);
        const url=offline?pathToFileURL(resolve(out,'index.html')).href:home;
        p.on('pageerror',e=>errors.push(e.message));
        p.on('request',r=>{if(offline&&/^https?:/.test(r.url()))external.push(r.resourceType())});
        if(remote)await ctx.route(/^https?:/,route=>{
            const req=route.request(),u=new URL(req.url());
            if(req.method()==='GET'&&req.url().startsWith(home)&&['/uml4agent/','/uml4agent/index.html','/uml4agent/src/frontend/index.html','/uml4agent/uml.css','/uml4agent/uml.js'].includes(u.pathname))return route.continue();
            return route.abort();
        });
        await p.addInitScript(()=>{
            window.loadShifts=0;
            new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput)window.loadShifts+=e.value}).observe({type:'layout-shift',buffered:true});
        });
        const ready=async()=>{await p.waitForFunction(()=>window.__appReady||window.__umlBootError);assert.equal(await p.evaluate(()=>window.__umlBootError),undefined)};
        await p.goto(url);await ready();await p.waitForTimeout(650);
        const box=await p.locator('.uml-canvas-host canvas').first().boundingBox();
        assert(box.width>=Math.min(230,width/2)&&box.height>200);
        const cls=await p.evaluate(()=>window.loadShifts);
        assert(cls<=0.01);
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
        const opened=await p.evaluate(async names=>{
            const c=window.__umlStudio.controller,ok=[];
            for(const name of names)if(await c.loadSample(name)&&c.getDocument()?.meta?.name)ok.push(name);
            await c.loadSample('class-diagram');return ok;
        },samples);
        assert.deepEqual(opened,samples);
        const exports={};
        for(const ext of ['json','png','zip']){
            const control=p.locator('[data-tool-node="export-'+ext+'"] button');
            const [d]=await Promise.all([p.waitForEvent('download'),width<=1024?control.tap():control.click()]);
            const bytes=readFileSync(await d.path());
            if(ext==='json')assert.equal(JSON.parse(bytes).meta.name,'Order System');
            if(ext==='png')assert.equal(bytes.toString('hex',0,8),'89504e470d0a1a0a');
            if(ext==='zip')await JSZip.loadAsync(bytes,{checkCRC32:true});
            exports[ext]=bytes.length;
        }
        if(!offline){await p.goto(home+'src/frontend/index.html');await ready()}
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
        const row={channel,width,height,offline,cls,canvasWidth:box.width,opened:opened.length,exports};
        console.log(JSON.stringify(row));results.push(row);await ctx.close();
    }}finally{await browser.close()}
}
}finally{
    if(!remote)server.close();
    writeFileSync('out/'+(remote?'azure':'packed')+'-test.json',JSON.stringify(results,null,2));
}
