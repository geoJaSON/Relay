/* Make a portable, self-contained HTML calculator with no network dependencies. */
const {readFileSync:read,writeFileSync:write}=require('node:fs');
const path=require('node:path');
const dir=path.join(__dirname,'dist');
// Keep Windows checkouts and the hosted build byte-identical, including the inline SVG.
const content=file=>read(path.join(dir,file),'utf8').replaceAll('\r\n','\n');
const uri=(file,type)=>{
  const bytes=type==='image/svg+xml'?Buffer.from(content(file)):read(path.join(dir,file));
  return 'data:'+type+';base64,'+bytes.toString('base64')
};
let html=content('index.html')
  .replaceAll('brand.svg',uri('brand.svg','image/svg+xml'))
  .replace(/<link rel="stylesheet" href="(.*?)">/g,(_,file)=>'<style>'+content(file)+'</style>')
  .replaceAll('url(inter.woff2)','url('+uri('inter.woff2','font/woff2')+')')
  .replaceAll('url(night.webp)','url('+uri('night.webp','image/webp')+')')
  .replaceAll('url(sources.webp)','url('+uri('sources.webp','image/webp')+')')
  .replace('</head>',()=>'<!--\n'+content('credits.txt').replaceAll('--','==')+'\n-->\n</head>')
  .replace('<script src="icons.js">','<script type="application/json" id="initialPlan">null</script>\n  <script src="icons.js">')
  .replace(/<script src="(.*?)"><\/script>/g,(_,file)=>{
    const js=content(file);
    if (/<\/script/i.test(js))throw new Error('Unescaped closing script tag in '+file);
    return '<script>\n'+js+'\n</script>'
  });
if(/(src|href)="(?!data:|https?:|\.\/)/.test(html))throw new Error('Unbundled file');
write(path.join(dir,'offline.html'),html);
console.log('Wrote dist/offline.html ('+Buffer.byteLength(html)+' bytes)');
