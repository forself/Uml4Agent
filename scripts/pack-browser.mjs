// Build a browser entry from the real Bricks4Agent modules linked by dev:link.
// The server and file editions share all UI and samples. Only HTTP can use the API.
import {build,version} from 'esbuild';
import JSZip from 'jszip';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,readdirSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const read=f=>readFileSync(f,'utf8').replaceAll('\r\n','\n');
const sha=b=>createHash('sha256').update(b).digest('hex');
const write=(file,data)=>{mkdirSync(dirname(file),{recursive:true});writeFileSync(file,data)};
const source='src/frontend/',lib='lib/ui_components/';
const assets={};
for(const name of readdirSync(source,{recursive:true}).map(n=>n.replaceAll('\\','/')).sort()){
    if(name.endsWith('.json')) assets[name]=read(source+name);
}
assert.equal(Object.keys(assets).filter(k=>k.startsWith('samples/')).length,61);
const css=await build({stdin:{contents:[lib+'theme.css',lib+'layout/TabContainer/TabContainer.css',source+'styles/main.css']
    .map(file=>'@import "./'+file+'";').join('\n'),resolveDir:process.cwd(),loader:'css'},
    minify:true,bundle:true,write:false,legalComments:'inline'});
const shared={
    'uml.css':css.outputFiles[0].contents,
    'PrintLayout.css':read(lib+'layout/PrintLayout/PrintLayout.css'),
    'licenses/Apache-2.0.txt':read('scripts/pack/Apache-2.0.txt'),
    'licenses/Bricks4Agent-MIT.txt':read('scripts/pack/Bricks4Agent-MIT.txt'),
    'licenses/esbuild-MIT.txt':read('node_modules/esbuild/LICENSE.md'),
};
async function bundle(offline){
    const result=await build({
        entryPoints:[source+'app.js'],bundle:true,format:'iife',target:'es2022',
        minify:true,keepNames:true,charset:'utf8',write:false,metafile:true,legalComments:'inline',
        banner:{js:'/*! Uml4Agent + Bricks4Agent. Adapted Material Design Icons path data, Apache-2.0. See NOTICES.txt. */'},
        define:{'import.meta.url':'document.baseURI'},
        plugins:[{name:'studio-resources',setup(b){
            b.onLoad({filter:/[\\/]asset-text\.js$/},({path})=>{
                assert.equal(path,resolve(source+'asset-text.js'));
                return {loader:'js',contents:[
                    'const root=new URL(".",document.baseURI).href;',
                    'const resources='+JSON.stringify(assets)+';',
                    'export const serverEnabled='+!offline+';',
                    'export async function readAsset(url){',
                    '  const key=url.href.slice(root.length);',
                    '  if(!url.href.startsWith(root)||!Object.hasOwn(resources,key))throw Error("Missing UML resource: "+key);',
                    '  return resources[key];',
                    '}'
                ].join('\n')};
            });
        }}],
    });
    const inputs=Object.keys(result.metafile.inputs);
    for(const part of ['ui_components/binding/','page-generator/DynamicPageRenderer.js','UmlDiagram/']){
        assert(inputs.some(p=>p.includes(part)),part);
    }
    let html=read(source+'index.html').replace(/    <!-- 相對深度規則[\s\S]*?href="styles\/main\.css">/,'    <link rel="stylesheet" href="uml.css">')
        .replace('type="module" src="app.js"','defer src="uml.js"');
    assert(html.includes('href="uml.css"')&&html.includes('src="uml.js"'));
    if(offline)html=html.replace("connect-src 'self'","connect-src 'none'");
    const notices=read('scripts/pack/NOTICES.txt').replace(/esbuild [\d.]+ /,'esbuild '+version+' ');
    const files={...shared,'index.html':html,'uml.js':result.outputFiles[0].contents,
        'NOTICES.txt':offline?notices:('Uml4Agent 線上版 · Browser edition\n'+notices.slice(notices.indexOf('https://github.com/forself/Bricks4Agent')))};
    if(offline)files['README.txt']=read('scripts/pack/README.txt');
    else {
        // Bookmarks to the original frontend URL must use the same optimized build.
        files['src/frontend/index.html']=html.replace('href="uml.css"','href="../../uml.css"').replace('src="uml.js"','src="../../uml.js"');
        files['src/frontend/PrintLayout.css']=shared['PrintLayout.css'];
    }
    const archive=new JSZip();
    for(const [name,bytes] of Object.entries(files)){
        archive.file(name,bytes,{createFolders:false,date:new Date('2000-01-01T00:00:00Z')});
        if(!offline)write('out/web/'+name,bytes);
    }
    const bytes=await archive.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:9}});
    const checked=await JSZip.loadAsync(bytes,{checkCRC32:true});
    for(const [name,data] of Object.entries(files))assert.equal(sha(await checked.file(name).async('nodebuffer')),sha(data));
    const name=offline?'Uml4Agent.zip':'Uml4Agent-web.zip';
    write('out/'+name,bytes);write('out/'+name+'.sha256',sha(bytes)+'  '+name+'\n');
    console.log(name,bytes.length,sha(bytes),inputs.length+' modules',Object.keys(assets).length+' resources');
}
await bundle(true);
await bundle(false);
