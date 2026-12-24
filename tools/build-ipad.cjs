/* Crea la versione per iPad vecchi (iOS 9) in sito/ipad/index.html.
   Uso: npm install @babel/core @babel/preset-env @babel/plugin-transform-template-literals core-js-bundle@3 regenerator-runtime whatwg-fetch terser
        node tools/build-ipad.cjs   (dopo ogni modifica di sito/index.html) */
const fs=require('fs'),path=require('path'),babel=require('@babel/core'),{minify}=require('terser');
const ROOT=path.join(__dirname,'..'),SITO=path.join(ROOT,'sito'),OUT=path.join(SITO,'ipad');
const mod=n=>require.resolve(n,{paths:[process.cwd(),ROOT]});
(async()=>{
 fs.mkdirSync(OUT,{recursive:true});
 let html=fs.readFileSync(path.join(SITO,'index.html'),'utf8');
 const poly=[fs.readFileSync(mod('core-js-bundle/minified.js'),'utf8'),fs.readFileSync(mod('regenerator-runtime/runtime.js'),'utf8'),fs.readFileSync(mod('whatwg-fetch/dist/fetch.umd.js'),'utf8'),
  /* piccole funzioni che a iOS 9 mancano */
  `if(window.NodeList&&!NodeList.prototype.forEach)NodeList.prototype.forEach=Array.prototype.forEach;
   if(!Element.prototype.matches)Element.prototype.matches=Element.prototype.webkitMatchesSelector;
   if(!Element.prototype.closest)Element.prototype.closest=function(s){var e=this;while(e&&e.nodeType===1){if(e.matches(s))return e;e=e.parentNode}return null};
   if(!Element.prototype.remove)Element.prototype.remove=function(){this.parentNode&&this.parentNode.removeChild(this)};
   if(!window.AudioContext&&window.webkitAudioContext)window.AudioContext=window.webkitAudioContext;
   if(!window.requestAnimationFrame)window.requestAnimationFrame=function(f){return setTimeout(function(){f(Date.now())},16)},window.cancelAnimationFrame=clearTimeout;`].join('\n;\n');
 const polyMin=(await minify(poly,{ecma:5,safari10:true})).code;
 const scripts=[];
 html=html.replace(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g,(m,code)=>{scripts.push(code);return '<!--SCRIPT'+(scripts.length-1)+'-->'});
 for(let i=0;i<scripts.length;i++){
  const src=scripts[i].replace(/\bimport\(/g,'__imp(');
  const r0=await babel.transformAsync(src,{sourceType:'script',babelrc:false,configFile:false,plugins:[mod('@babel/plugin-transform-template-literals')]});
  const r=await babel.transformAsync(r0.code,{sourceType:'script',babelrc:false,configFile:false,comments:false,presets:[[mod('@babel/preset-env'),{targets:{ios:'9'},forceAllTransforms:true,modules:false,useBuiltIns:false}]]});
  const m=await minify(r.code,{ecma:5,safari10:true,mangle:true});
  html=html.replace('<!--SCRIPT'+i+'-->',()=>'<script>'+m.code+'</script>');
 }
 html=html.replace('<head>','<head>\n<base href="../">').replace(/<script[^>]*src="[^"]*mediapipe[^"]*"[^>]*><\/script>/g,'')
  .replace('<script>',()=>'<script>'+polyMin+'</script>\n<script>window.IPAD_VECCHIO=true;window.__imp=function(){return Promise.reject(new Error("La fotocamera non funziona su questo iPad"))};</script>\n<script>')
  .replace('</style>',()=>fs.readFileSync(path.join(__dirname,'ipad.css'),'utf8')+'\n</style>');
 fs.writeFileSync(path.join(OUT,'index.html'),html);
 console.log('Versione iPad creata:',Math.round(html.length/1024)+' KB');
})().catch(e=>{console.error(e);process.exit(1)});
