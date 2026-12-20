// Device API simulation only: exercises the actual tap and enrollment code, not delivery to a phone.
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const base=path.resolve(__dirname,'../../..'),keyPair=crypto.createECDH('prime256v1');keyPair.generateKeys();const key=keyPair.getPublicKey().toString('base64url');
const staff={id:'s',name:'Test Worker',active:true},availability=[],calls=[];
let role='worker';const srv=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost');if(u.pathname==='/api/crm'){let payload='';req.on('data',c=>payload+=c);req.on('end',()=>{let b={};try{b=JSON.parse(payload)}catch{}let act=b.action||u.searchParams.get('action'),out={ok:true};calls.push([act,b]);if(act==='mobile-data')out={role,name:staff.name,staff_id:role==='worker'?'s':null,server_time:new Date().toISOString(),data:{staff:[staff],assignments:[],entries:[],rates:[],costs:[],completions:[],availability,jobs:[],clients:[],payments:[],leads:[]}};if(act==='mobile-push-key')out={key};if(act==='availability-set'){const r={staff_id:'s',entry_date:b.date,available:b.available,start_time:b.start_time,end_time:b.end_time};const i=availability.findIndex(x=>x.entry_date===r.entry_date);if(i<0)availability.push(r);else availability[i]=r;out={ok:true,record:r};}res.setHeader('content-type','application/json');res.end(JSON.stringify(out));});return;}try{const p=path.join(base,u.pathname);res.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.webmanifest':'application/manifest+json'})[path.extname(p)]||'application/octet-stream');res.end(fs.readFileSync(p));}catch{res.statusCode=404;res.end();}});
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port;let browser;try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{let permission='default',sub=null;window.testPush={permissionClicks:0,subscribeClicks:0,local:0};
  Object.defineProperty(window,'Notification',{configurable:true,value:{get permission(){return permission},requestPermission(){window.testPush.permissionClicks++;permission='granted';return Promise.resolve(permission)}}});
  Object.defineProperty(window,'PushManager',{configurable:true,value:function(){}});
  const reg={active:{},pushManager:{getSubscription:async()=>sub,subscribe:async options=>{window.testPush.subscribeClicks++;sub={endpoint:'https://fcm.googleapis.com/fcm/send/mock',options:{applicationServerKey:options.applicationServerKey.buffer},toJSON:()=>({endpoint:'https://fcm.googleapis.com/fcm/send/mock',keys:{p256dh:'a'.repeat(87),auth:'b'.repeat(22)}}),unsubscribe:async()=>{sub=null;return true}};return sub}},showNotification:async()=>{window.testPush.local++;}};
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{register:async()=>reg,ready:Promise.resolve(reg)}});
 });
 await page.goto('http://127.0.0.1:'+port+'/mobile/worker/index.html');
 await page.getByText('Zgłoś dostępność',{exact:true}).waitFor();assert.equal(await page.locator('.availability-day').count(),7);
 await page.locator('.avail-yes').first().click();await page.getByText('1/7 dni').waitFor();
 await page.locator('.availability-day').first().getByRole('button',{name:'Godziny',exact:true}).click();
 await page.locator('#f-start_time').fill('15:00');await page.locator('#f-end_time').fill('21:00');await page.getByRole('button',{name:'Zapisz',exact:true}).click();await page.getByText('15:00–21:00',{exact:true}).waitFor();
 await page.locator('.avail-no').first().click();await page.locator('.avail-no.chosen').first().waitFor();assert.equal(availability[0].available,false);
 await page.getByRole('button',{name:'Kolejne 7 dni'}).click();await page.getByText('0/7 dni').waitFor();
 await page.locator('.avail-yes').first().click();await page.getByText('1/7 dni').waitFor();assert.equal(availability.length,2);
 await page.getByRole('button',{name:'Włącz powiadomienia',exact:true}).click();await page.getByText('1/3 · Zgoda udzielona!').waitFor();assert.equal(await page.evaluate(()=>window.testPush.permissionClicks),1);
 await page.getByRole('button',{name:'Połącz telefon z powiadomieniami'}).click();await page.getByText('Telefon zarejestrowany.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.testPush.subscribeClicks),1);
 await page.getByRole('button',{name:'Sprawdź powiadomienie na telefonie'}).click();await page.getByText('Test lokalny zakończony.').waitFor();
 await page.getByRole('button',{name:'Wyślij powiadomienie testowe'}).click();await page.getByText('Oczekiwanie na odbiór testu.').waitFor();assert(calls.some(([act])=>act==='mobile-push-test'));assert(calls.some(([act])=>act==='mobile-push-register'));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);role='admin';await page.goto('http://127.0.0.1:'+port+'/mobile/admin/index.html');await page.getByText('Grafik dostępności ekipy').waitFor();await page.getByText('1 nie może:',{exact:true}).waitFor();assert.deepEqual(errors,[]);
 console.log('Weekly availability: 14-day navigation, yes/no, hours, admin overview. Push UI: permission, direct subscription, local test and server queue (simulated device).');
 }finally{await browser?.close();srv.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
