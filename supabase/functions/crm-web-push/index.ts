import webpush from 'npm:web-push@3.6.7';
const base=Deno.env.get('SUPABASE_URL')||'';
let key='';try{key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}').default||'';}catch{}key||=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
const headers:Record<string,string>={apikey:key,'Content-Type':'application/json'};
if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key;
const endpointPattern=/^https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com)\/[^\s#]+$/;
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
  webpush.setVapidDetails('mailto:atelectric@op.pl',config.publicKey,config.privateKey);
  const [reminders,events]=await Promise.all([rpc('crm_mobile_push_claim',{}),rpc('crm_mobile_event_claim',{})]);
  const rows=[...events,...reminders];let sent=0,failed=0;
  // Generic notification text: no client, financial, or staff data in notification payloads.
  async function deliver(row:any){
   let outcome='failed';
   const event=row.kind==='offer'||row.kind==='test';
   if(endpointPattern.test(row.endpoint)){
    const left=event?60:Math.round((Date.parse(row.scheduled_at)-Date.now())/60000);
    if(left>0){try{
     const time=event?'':new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(row.scheduled_at));
     const body=row.kind==='test'?'Test powiadomień A.T.-ELECTRIC — działa!':row.kind==='offer'?'Nowe zlecenie! Otwórz aplikację i zgłoś, czy możesz je przyjąć.':`Zbliża się zlecenie: ${time}. Szczegóły w aplikacji.`;
     await webpush.sendNotification({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth}},JSON.stringify({body,tag:row.tag,screen:row.kind==='offer'?'offers':'home'}),{TTL:Math.min(3600,left*60),urgency:'high',timeout:6000});outcome='sent';sent++;
    }catch(e){const status=(e as {statusCode?:number})?.statusCode;outcome=status===404||status===410?'gone':!status||status===429||status>=500?'retry':'failed';failed++;}}
   }
   await rpc(event?'crm_mobile_event_finish':'crm_mobile_push_finish',{p_id:row.id,p_claim:row.claim_id,p_result:outcome});
  }
  for(let i=0;i<rows.length;i+=8)await Promise.allSettled(rows.slice(i,i+8).map(deliver));
  return Response.json({ok:true,sent,failed,claimed:rows.length});
 }catch{return Response.json({ok:false},{status:503});}
});
