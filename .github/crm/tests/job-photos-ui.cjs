// Isolated browser UI test. All requests are served by a synthetic localhost server.
const {chromium,webkit,devices}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const base=path.resolve(__dirname,'../../..'),id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let required=false,items=[],role='admin';
const src=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
const srv=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost');if(u.pathname==='/api/crm'){
 let str='';req.on('data',c=>str+=c);req.on('end',()=>{let b={};try{b=JSON.parse(str)}catch{}let act=b.action||u.searchParams.get('action');
 if(act==='job-photo-view'){res.setHeader('content-type','image/png');return res.end(src);}
 let answer={ok:true};if(act==='job-photo-state'){answer={job_id:id,title:'Zlecenie testowe',required,ready:!required||['before','during','after'].every(s=>items.filter(i=>i.stage===s).length>=2),can_upload:true,items};}
 if(act==='job-photo-enable')required=true;
 if(act==='job-photo-upload'){assert(b.image.length<1200001);items.push({stage:b.stage,file:crypto.randomBytes(32).toString('hex')+'.jpg',created_at:new Date().toISOString()});}
 res.setHeader('content-type','application/json');res.end(JSON.stringify(answer));});return;}
 try{const p=path.join(base,u.pathname),ext=path.extname(p);res.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css'}[ext]||'application/octet-stream'));res.end(fs.readFileSync(p));}catch{res.statusCode=404;res.end();}});
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));let browser;try{
 const ios=process.env.IOS_TEST==='1';
 browser=ios?await webkit.launch({headless:true}):await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
 const page=await browser.newPage(ios?{...devices['iPhone 13']}:{viewport:{width:390,height:844},isMobile:true,hasTouch:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const origin='http://127.0.0.1:'+srv.address().port;
 await page.goto(origin+'/mobile/admin/photos.html?job='+id);
 await page.getByText('Wymagaj dokumentacji w tym zleceniu').click();
 await page.getByText('Zakończenie zlecenia i zatwierdzenie godzin są zablokowane.',{exact:false}).waitFor();
 for(const stage of ['before','during','after']){
  for(let i=0;i<2;i++){
   // Generate a genuine distinct PNG in the browser so image decoding is exercised.
   const png=await page.evaluate(i=>{let c=document.createElement('canvas');c.width=640;c.height=480;let ctx=c.getContext('2d');ctx.fillStyle=i?'#225577':'#aa6622';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#fff';ctx.fillText('Test photo '+i,15,20);return c.toDataURL('image/png').split(',')[1]},i);
   if(ios)assert.equal(await page.locator('input[data-upload="'+stage+'"][capture="environment"]').count(),1);
   await page.locator('input[data-upload="'+stage+'"]'+(ios&&i===0?'[capture="environment"]':'[multiple]')).setInputFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
   await page.waitForFunction(({stage,n})=>document.querySelectorAll('button[data-stage="'+stage+'"]').length===n&&!!document.querySelector('input[data-upload="'+stage+'"]:not([disabled])'),{stage,n:i+1});
  }
 }
 await page.getByText('Komplet zdjęć. Dokumentacja nie blokuje zakończenia i zatwierdzenia godzin.').waitFor();
 await page.locator('button[data-stage="before"]').first().click();assert(await page.locator('#photo-dialog').isVisible());await page.locator('#close-photo').click();
 assert.equal(items.length,6);assert.deepEqual(errors,[]);
 await page.goto(origin+'/mobile/worker/photos.html?job='+id);await page.getByText('Komplet zdjęć. Dokumentacja nie blokuje zakończenia i zatwierdzenia godzin.').waitFor();
 assert.equal(await page.locator('#enable-required').count(),0);
 console.log('Gallery: admin activation, 2+2+2 upload, private viewer, shared worker status: passed.');
 }finally{if(browser)await browser.close();srv.close();}})().catch(e=>{console.error(e);process.exit(1)});
