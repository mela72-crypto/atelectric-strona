import webpush from 'npm:web-push@3.6.7';
const base=Deno.env.get('SUPABASE_URL')||'';
let key='';try{key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}').default||'';}catch{}key||=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
const headers:Record<string,string>={apikey:key,'Content-Type':'application/json'};
if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key;
const endpointPattern=/^https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com)\/[^\s#]+$/;
const FCM_PROJECT='at-electric-pracownicy';
const fcmPattern=/^fcm:([A-Za-z0-9_:\-]{20,1024})$/;
let cachedFcm:{token:string,until:number}|null=null,pendingFcm:Promise<string>|null=null;
const enc=new TextEncoder();
function b64(data:Uint8Array){return btoa(String.fromCharCode(...data)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');}
async function fcmAccessToken(){
 if(cachedFcm&&Date.now()<cachedFcm.until)return cachedFcm.token;
 if(pendingFcm)return pendingFcm;
 pendingFcm=(async()=>{
  const cfg=JSON.parse(Deno.env.get('FCM_SERVICE_ACCOUNT_JSON')||'{}');
  if(cfg.project_id!==FCM_PROJECT||typeof cfg.client_email!=='string'||typeof cfg.private_key!=='string')throw Error('FCM unavailable');
  const pem=cfg.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
  const pk=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const iat=Math.floor(Date.now()/1000),aud='https://oauth2.googleapis.com/token';
  const h=b64(enc.encode(JSON.stringify({alg:'RS256',typ:'JWT',kid:cfg.private_key_id}))),p=b64(enc.encode(JSON.stringify({iss:cfg.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud,iat,exp:iat+3600})));
  const two=h+'.'+p,jwt=two+'.'+b64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pk,enc.encode(two))));
  const res=await fetch(aud,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:jwt}),signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error('FCM authorization failed');
  const data=await res.json();if(typeof data.access_token!=='string'||!Number.isFinite(data.expires_in))throw Error('FCM authorization failed');
  cachedFcm={token:data.access_token,until:Date.now()+Math.max(0,Number(data.expires_in)-120)*1000};return cachedFcm.token;
 })().finally(()=>{pendingFcm=null;});
 return pendingFcm;
}
async function nativeSend(token:string,body:string,tag:string,screen:string,ttl:number){
 try{
  const access=await fcmAccessToken();
  const res=await fetch('https://fcm.googleapis.com/v1/projects/'+FCM_PROJECT+'/messages:send',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({message:{token,notification:{title:'A.T.-ELECTRIC',body},data:{screen,tag},android:{priority:'HIGH',ttl:ttl+'s',notification:{channel_id:'at_electric_jobs',tag}}}}),signal:AbortSignal.timeout(10000)});
  if(res.ok)return 'sent';
  const error=await res.json().catch(()=>({}));const codes=Array.isArray(error?.error?.details)?error.error.details.map((d:any)=>d.errorCode):[];
  if(codes.includes('UNREGISTERED'))return 'gone';
  if(res.status===401){cachedFcm=null;return 'retry';}
  return res.status===429||res.status>=500?'retry':'failed';
 }catch{return 'retry';}
}
async function rpc(name:string,body:unknown){
 const r=await fetch(`${base}/rest/v1/rpc/${name}`,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Database RPC failed');return await r.json();
}
function equal(a:string,b:string){if(a.length!==b.length||a.length!==64)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
Deno.serve(async req=>{
 if(req.method!=='POST'||!key||!base)return new Response('Unavailable',{status:503});
 const supplied=req.headers.get('x-crm-scheduler')||'';
 if(!/^[a-f0-9]{64}$/.test(supplied))return new Response('Forbidden',{status:403});
 try{
  const config=await rpc('crm_mobile_push_config',{});
  if(!config?.schedulerKey||!equal(supplied,config.schedulerKey))return new Response('Forbidden',{status:403});
  if(req.headers.get('x-crm-fcm-check')==='1'){
   try{await fcmAccessToken();return Response.json({ok:true,fcm:'authenticated'});}
   catch{return Response.json({ok:false,fcm:'authorization_failed'},{status:503});}
  }
  webpush.setVapidDetails('mailto:atelectric@op.pl',config.publicKey,config.privateKey);
  const [reminders,events]=await Promise.all([rpc('crm_mobile_push_claim',{}),rpc('crm_mobile_event_claim',{})]);
  const rows=[...events,...reminders];let sent=0,failed=0;
  // Generic notification text: no client, financial, or staff data in notification payloads.
  async function deliver(row:any){
   let outcome='failed';
   const event=row.kind==='offer'||row.kind==='test'||row.kind==='response'||row.kind==='hour_settlement';
   const native=fcmPattern.exec(row.endpoint);
   if(native||endpointPattern.test(row.endpoint)){
    const left=event?60:Math.round((Date.parse(row.scheduled_at)-Date.now())/60000);
    if(left>0){try{
     const time=event?'':new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(row.scheduled_at));
     const body=row.kind==='hour_settlement'?'Rozliczono Twoje godziny! Kwotę i potwierdzenie znajdziesz w aplikacji w zakładce Godziny.':row.kind==='response'?'Pracownik odpowiedział na zlecenie. Sprawdź zgłoszenia w panelu.':row.kind==='test'?'Test powiadomień A.T.-ELECTRIC — działa!':row.kind==='offer'?'Nowe zlecenie! Otwórz aplikację i zgłoś, czy możesz je przyjąć.':`Zbliża się zlecenie: ${time}. Szczegóły w aplikacji.`;
     if(native){outcome=await nativeSend(native[1],body,String(row.tag),(row.kind==='offer'||row.kind==='response')?'offers':'home',Math.min(3600,left*60));if(outcome==='sent')sent++;else failed++;}
     else {await webpush.sendNotification({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth}},JSON.stringify({body,tag:row.tag,screen:(row.kind==='offer'||row.kind==='response')?'offers':'home'}),{TTL:Math.min(3600,left*60),urgency:'high',timeout:6000});outcome='sent';sent++;}
    }catch(e){const status=(e as {statusCode?:number})?.statusCode;outcome=status===404||status===410?'gone':!status||status===429||status>=500?'retry':'failed';failed++;}}
   }
   await rpc(event?'crm_mobile_event_finish':'crm_mobile_push_finish',{p_id:row.id,p_claim:row.claim_id,p_result:outcome});
  }
  for(let i=0;i<rows.length;i+=8)await Promise.allSettled(rows.slice(i,i+8).map(deliver));
  return Response.json({ok:true,sent,failed,claimed:rows.length});
 }catch{return Response.json({ok:false},{status:503});}
});
