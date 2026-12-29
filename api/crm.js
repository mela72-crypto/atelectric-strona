"use strict";
const { createHash } = require("node:crypto");
const COOKIE = "__Host-at-crm";
const REFRESH_COOKIE = "__Host-at-crm-refresh";
const TABLES = { leads:"crm_leads", clients:"crm_clients", jobs:"crm_jobs", payments:"crm_payments" };
const LIMIT=500; const loginAttempts=new Map();
const STATUS={leads:["new","contacted","lost","converted"],jobs:["planned","in_progress","done","cancelled"],payments:["received","void"]};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
function config(){
  const url=process.env.SUPABASE_URL||"",key=process.env.SUPABASE_PUBLISHABLE_KEY||process.env.SUPABASE_ANON_KEY||"";
  if(process.env.CRM_ENABLED!=="true"||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url.replace(/\/$/,""))||!key)return null;
  return {url:url.replace(/\/$/,""),key};
}
function cookie(token,seconds){return COOKIE+"="+encodeURIComponent(token)+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+Math.max(0,Math.floor(seconds));}
function refreshCookie(token,seconds){return REFRESH_COOKIE+"="+encodeURIComponent(token)+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+Math.max(0,Math.floor(seconds));}
function refreshFrom(req){const prefix=REFRESH_COOKIE+"=";const raw=String(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(prefix));try{const v=decodeURIComponent(raw?.slice(prefix.length)||"");return /^[A-Za-z0-9_.-]{10,1500}$/.test(v)?v:"";}catch{return "";}}
function validSession(data){return typeof data?.access_token==="string"&&/^[A-Za-z0-9_.-]{20,3400}$/.test(data.access_token)&&typeof data?.refresh_token==="string"&&/^[A-Za-z0-9_.-]{10,1500}$/.test(data.refresh_token);}
function setMobileSession(res,data){res.setHeader("Set-Cookie",[cookie(data.access_token,Math.min(3600,Number(data.expires_in)||3600)),refreshCookie(data.refresh_token,30*86400)]);}
function clearMobileSession(res){res.setHeader("Set-Cookie",[cookie("",0),refreshCookie("",0)]);}
function tokenFrom(req){const prefix=COOKIE+"=";let raw=String(req.headers.cookie||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(prefix));if(!raw)return "";try{const t=decodeURIComponent(raw.slice(prefix.length));return /^[A-Za-z0-9_.-]{20,3400}$/.test(t)?t:"";}catch{return "";}}
function validOrigin(req){
  const origin=String(req.headers.origin||"");
  const host=String(req.headers.host||"").toLowerCase();
  const fetchSite=String(req.headers["sec-fetch-site"]||"");
  if(!host||!/^[a-z0-9.-]+$/.test(host)||origin!=="https://"+host||req.headers["x-at-crm"]!=="1")return false;
  return !fetchSite||fetchSite==="same-origin"||fetchSite==="none";
}
function rateCheck(req){
  const now=Date.now();
  for(const [k,v] of loginAttempts){if(v.until<=now)loginAttempts.delete(k);}
  const ip=String(req.headers["x-forwarded-for"]||req.socket?.remoteAddress||"unknown").split(",")[0].trim();
  const k=createHash("sha256").update(ip).digest("hex");
  let v=loginAttempts.get(k)||{count:0,until:now+600000};
  if(v.count>=8||loginAttempts.size>=10000)return false;
  loginAttempts.set(k,{count:v.count+1,until:v.until});return true;
}
async function call(cfg,path,{method="GET",token="",body,prefer}={}){
  const headers={apikey:cfg.key,Accept:"application/json"};
  if(token)headers.Authorization="Bearer "+token;
  if(body!==undefined)headers["Content-Type"]="application/json";
  if(prefer)headers.Prefer=prefer;
  let response;try{response=await fetch(cfg.url+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(12000)});}catch{throw new HttpError(503,"Nie można połączyć się z bazą. Spróbuj ponownie.");}
  let data=null;try{if(response.status!==204)data=await response.json();}catch{}
  return {ok:response.ok,status:response.status,data};
}
async function identity(cfg,token){
  if(!token)throw new HttpError(401,"Zaloguj się.");
  const user=await call(cfg,"/auth/v1/user",{token});
  if(!user.ok||!user.data?.id)throw new HttpError(401,"Sesja wygasła. Zaloguj się ponownie.");
  const member=await call(cfg,"/rest/v1/crm_admins?select=user_id&limit=1",{token});
  if(member.ok&&Array.isArray(member.data)&&member.data.some(x=>x.user_id===user.data.id))return {role:"admin",id:user.data.id};
  const staff=await call(cfg,"/rest/v1/crm_staff?select=id,user_id,name,active&user_id=eq."+encodeURIComponent(user.data.id)+"&active=eq.true&limit=1",{token});
  const own=staff.ok&&Array.isArray(staff.data)&&staff.data.find(x=>x.user_id===user.data.id&&x.active===true);
  if(own)return {role:"worker",id:user.data.id,staff_id:own.id,name:own.name};
  throw new HttpError(403,"Konto nie ma uprawnień do panelu.");
}
function bodyOf(req){
  if(!String(req.headers["content-type"]||"").startsWith("application/json")||Number(req.headers["content-length"]||0)>1230000)throw new HttpError(400,"Nieprawidłowe żądanie.");
  let body=req.body;
  try{if(typeof body==="string")body=JSON.parse(body);if(!body||typeof body!=="object"||Array.isArray(body)||JSON.stringify(body).length>(body.action==="job-photo-upload"?1210000:18000))throw Error();}
  catch{throw new HttpError(400,"Nieprawidłowe dane.");}
  return body;
}
function string(v,max,required=false){
  if(typeof v!=="string")throw new HttpError(400,"Uzupełnij wymagane pola.");
  const s=v.trim();if(s.length>max||(required&&!s))throw new HttpError(400,"Sprawdź długość i zawartość pól.");
  return s;
}
function email(v){const x=string(v,254);if(x&&!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x))throw new HttpError(400,"Nieprawidłowy e-mail.");return x;}
function enumValue(v,allowed){if(!allowed.includes(v))throw new HttpError(400,"Nieprawidłowa opcja.");return v;}
function uuid(v){if(typeof v!=="string"||!UUID.test(v))throw new HttpError(400,"Nieprawidłowy identyfikator.");return v;}
function cents(v,positive=false){if(!Number.isSafeInteger(v)||v<(positive?1:0)||v>1000000000)throw new HttpError(400,"Nieprawidłowa kwota.");return v;}
function validDate(v,required=false){if(v==null||v===""){if(required)throw new HttpError(400,"Podaj datę.");return null;}if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v||v<"2000-01-01"||v>"2100-12-31")throw new HttpError(400,"Nieprawidłowa data.");return v;}
function warsawToday(){return new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Warsaw"});}
function datePlus(d,days){return new Date(Date.parse(d)+days*86400000).toISOString().slice(0,10);}
function validTime(v){if(v==null||v==="")return null;if(typeof v!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))throw new HttpError(400,"Nieprawidłowa godzina.");return v;}
function validate(type,v,creating){
  if(!v||typeof v!=="object"||Array.isArray(v))throw new HttpError(400,"Nieprawidłowe pola.");
  const common=()=>({name:string(v.name,180,true),email:email(v.email),phone:string(v.phone,60),city:string(v.city,160),notes:string(v.notes,3000)});
  if(type==="clients")return common();
  if(type==="leads"){
    const out={...common(),service:string(v.service,180,true),status:enumValue(v.status,creating?STATUS.leads.filter(x=>x!=="converted"):STATUS.leads)};
    if(creating)out.source="manual";return out;
  }
  if(type==="jobs"){
    const date=validDate(v.scheduled_date),time=validTime(v.scheduled_time);
    if(time&&!date)throw new HttpError(400,"Podaj datę terminu, jeśli wybierasz godzinę.");
    return {client_id:uuid(v.client_id),title:string(v.title,180,true),city:string(v.city,160),status:enumValue(v.status,STATUS.jobs),assigned_to:string(v.assigned_to,160),scheduled_date:date,scheduled_time:time,price_cents:cents(v.price_cents),notes:string(v.notes,3000)};
  }
  if(type==="payments"){const amount_cents=cents(v.amount_cents,true),materials_cents=cents(v.materials_cents??0);if(materials_cents>amount_cents)throw new HttpError(400,"Część na towar nie może przekraczać wpłaty.");return {job_id:uuid(v.job_id),amount_cents,materials_cents,paid_on:validDate(v.paid_on,true),method:enumValue(v.method,["Przelew","Gotówka","Inna"]),status:enumValue(v.status,STATUS.payments),notes:string(v.notes,3000)};}
  throw new HttpError(400,"Nieznany typ danych.");
}
function checkDb(response,message="Nie udało się zapisać danych. Sprawdź pola i spróbuj ponownie."){
  if(response.ok)return response.data;
  if(response.data?.message==="crm_driver_required")throw new HttpError(409,"Przed START wskaż, czy prowadziłeś samochód. Odśwież aplikację.");
  if(response.data?.message==="crm_mileage_required")throw new HttpError(409,"Kierowca musi zapisać START i STOP jazdy dla tego zlecenia. Otwórz ewidencję jazdy.");
  if(response.data?.message==="crm_return_required")throw new HttpError(409,"Potwierdź przejazd powrotny przed zamknięciem zlecenia. Czas pracy jest zapisany.");
  if(response.data?.message==="crm_return_mileage_required")throw new HttpError(409,"Kierowca musi zapisać START i STOP powrotu po zakończeniu czasu pracy.");
  if(response.data?.message==="crm_return_reason")throw new HttpError(409,"Napisz, dlaczego na powrocie nie prowadziłeś samochodu.");
  if(response.data?.message==="crm_return_choice")throw new HttpError(409,"Masz zapisany przejazd powrotny jako kierowca. Wybierz TAK.");
  if(response.data?.message==="crm_drive_open")throw new HttpError(409,"Masz niezakończoną jazdę. Zapisz końcowy stan licznika w ewidencji jazdy.");
  if(response.data?.message==="crm_vehicle_required")throw new HttpError(409,"Przed START wskaż, czy jechałeś samochodem. Odśwież aplikację.");
  if(response.data?.message==="crm_hours_already_settled")throw new HttpError(409,"Te godziny są już rozliczone i nie można ich ponownie zatwierdzać ani odrzucać.");
  if(response.data?.message==="crm_equipment_required")throw new HttpError(409,"Zakończ kontrolę wyposażenia samochodu. Braki wymagają wyjaśnienia. Czas pracy pozostaje zapisany.");
  if(response.data?.message==="crm_photos_required")throw new HttpError(409,"Brakuje dokumentacji zdjęciowej: minimum 2 zdjęcia przed, 2 w trakcie i 2 po realizacji. Otwórz dokumentację zlecenia.");
  if(response.data?.message==="crm_photos_present")throw new HttpError(409,"Zlecenie ma dokumentację zdjęciową. Zamiast usuwać, anuluj zlecenie.");
  if(response.status===401)throw new HttpError(401,"Sesja wygasła.");
  if(response.status===403)throw new HttpError(403,"Brak uprawnień.");
  if(response.status>=500)throw new HttpError(503,"Baza danych jest chwilowo niedostępna.");
  throw new HttpError(400,message);
}

const PHOTO_STAGES=["before","during","after"];
const PHOTO_FILE=/^[0-9a-f]{64}\.jpg$/;
async function jobPhotoState(cfg,token,job){
  const r=await call(cfg,"/rest/v1/rpc/crm_job_photo_state",{method:"POST",token,body:{p_job:job}});
  if(!r.ok)throw new HttpError(r.status===401?401:r.status===403?403:503,r.status===403?"Brak dostępu do dokumentacji.":"Nie udało się odczytać dokumentacji.");
  if(!r.data||!Array.isArray(r.data.items))throw new HttpError(503,"Dokumentacja chwilowo niedostępna.");
  return r.data;
}
function decodePhoto(v){
  if(typeof v!=="string"||v.length>1200000||!/^[A-Za-z0-9+/]+={0,2}$/.test(v)||v.length%4!==0)throw new HttpError(400,"Nieprawidłowy plik zdjęcia.");
  const b=Buffer.from(v,"base64");
  if(b.length<32||b.length>900000||b[0]!==255||b[1]!==216||b[2]!==255||b[b.length-2]!==255||b[b.length-1]!==217)throw new HttpError(400,"Wybierz prawidłowe zdjęcie JPG o wielkości do 900 kB.");
  return b;
}
async function storagePhoto(cfg,token,job,stage,file,bytes){
  const path="/storage/v1/object/"+(bytes?"":"authenticated/")+"crm-job-photos/"+job+"/"+stage+"/"+file;
  const headers={apikey:cfg.key,Authorization:"Bearer "+token};
  if(bytes)Object.assign(headers,{"Content-Type":"image/jpeg","x-upsert":"false","cache-control":"0"});
  try{return await fetch(cfg.url+path,{method:bytes?"POST":"GET",headers,...(bytes?{body:bytes}:{}),signal:AbortSignal.timeout(20000),redirect:"error"});}
  catch{throw new HttpError(503,"Nie można połączyć się z magazynem zdjęć. Spróbuj ponownie.");}
}

const protocolAI=require('../lib/protocol-engine.cjs');
async function protocolSource(cfg,token,job){
  const [jobs,as,photoState]=await Promise.all([call(cfg,"/rest/v1/crm_jobs?id=eq."+job+"&select=id,client_id,title,city,status,scheduled_date,notes",{token}),call(cfg,"/rest/v1/crm_assignments?job_id=eq."+job+"&select=id,work_date,status,title,work_details&limit=201&order=work_date.asc",{token}),jobPhotoState(cfg,token,job)]);
  const rows=checkDb(jobs),assignmentRows=checkDb(as);if(rows.length!==1)throw new HttpError(404,"Nie znaleziono zlecenia.");if(assignmentRows.length>200)throw new HttpError(409,"Zbyt wiele przydziałów do jednego protokołu.");
  const j=rows[0],active=assignmentRows.filter(a=>a.status==='planned'),ids=active.map(a=>a.id),filter=ids.length?"&assignment_id=in.("+ids.join(',')+")":"";
  const [clients,completions,times]=await Promise.all([call(cfg,"/rest/v1/crm_clients?id=eq."+j.client_id+"&select=name",{token}),ids.length?call(cfg,"/rest/v1/crm_assignment_completions?select=assignment_id,completed_at,notes"+filter+"&limit=201",{token}):{ok:true,data:[]},ids.length?call(cfg,"/rest/v1/crm_time_entries?select=assignment_id&ended_at=is.null"+filter+"&limit=1",{token}):{ok:true,data:[]}]);
  const c=checkDb(clients),done=checkDb(completions),open=checkDb(times);
  if(c.length!==1||done.length>200)throw new HttpError(409,"Niepełne dane źródłowe.");
  const photos=photoState.items.filter(p=>PHOTO_STAGES.includes(p.stage)&&PHOTO_FILE.test(p.file)).map(p=>({stage:p.stage,file:p.file,created_at:p.created_at}));
  const dates=[...new Set(done.map(x=>new Date(x.completed_at).toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'})))].sort();
  return {job:{id:j.id,title:j.title,city:j.city,status:j.status,scheduled_date:j.scheduled_date,notes:j.notes||''},client:c[0].name,planned:active.map(a=>({date:a.work_date,title:a.title,details:a.work_details||''})),completions:done.map(x=>({date:active.find(a=>a.id===x.assignment_id)?.work_date,completed_at:x.completed_at,notes:x.notes||''})),completion_dates:dates,work_dates:[...new Set(active.filter(a=>done.some(x=>x.assignment_id===a.id)).map(a=>a.work_date))].sort(),open_assignments:active.filter(a=>!done.some(x=>x.assignment_id===a.id)).length,open_time:open.length,photo_counts:Object.fromEntries(PHOTO_STAGES.map(s=>[s,photos.filter(x=>x.stage===s).length])),photos};
}

module.exports=async function(req,res){
  res.setHeader("Cache-Control","private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("X-Robots-Tag","noindex, nofollow");
  try{
    if(!["GET","POST"].includes(req.method)){res.setHeader("Allow","GET, POST");throw new HttpError(405,"Niedozwolona metoda.");}
    const cfg=config();
    const body=req.method==="POST"?bodyOf(req):{};
    const action=req.method==="GET"?new URL(req.url,"https://crm.invalid").searchParams.get("action"):body.action;
    if(req.method==="POST"&&!validOrigin(req))throw new HttpError(403,"Niedozwolone źródło żądania.");
    if(action==="session"&&req.method==="GET"){
      if(!cfg)return res.status(200).json({configured:false,authenticated:false});
      try{const who=await identity(cfg,tokenFrom(req));return res.status(200).json({configured:true,authenticated:true,role:who.role});}
      catch(e){if(e.status===401||e.status===403){res.setHeader("Set-Cookie",cookie("",0));return res.status(200).json({configured:true,authenticated:false});}throw e;}
    }
    if(!cfg)throw new HttpError(503,"Panel nie jest jeszcze połączony z bazą. Możesz użyć wersji demonstracyjnej.");
    if(action==="invite-activate"&&req.method==="POST"){
      if(!rateCheck(req))throw new HttpError(429,"Zbyt wiele prób. Spróbuj później.");
      const invite=body.token, password=body.password;
      if(typeof invite!=="string"||!(/^[0-9a-f]{64}$/).test(invite)||typeof password!=="string"||password.length<12||Buffer.byteLength(password,"utf8")>72)throw new HttpError(400,"Nieprawidłowy link lub hasło. Użyj co najmniej 12 znaków.");
      const result=await call(cfg,"/functions/v1/crm-invitations",{method:"POST",body:{action:"activate",token:invite,password}});
      if(!result.ok)throw new HttpError(result.status>=500?503:400,result.status>=500?"Aktywacja chwilowo niedostępna.":"Nie udało się aktywować konta. Link może być nieważny lub hasło nie spełnia wymagań. Skontaktuj się z administratorem.");
      return res.status(200).json({ok:true,email:result.data.email});
    }
    if(action==="mobile-refresh"&&req.method==="POST"){
      const refresh=refreshFrom(req);if(!refresh)throw new HttpError(401,"Zaloguj się ponownie.");
      const result=await call(cfg,"/auth/v1/token?grant_type=refresh_token",{method:"POST",body:{refresh_token:refresh}});
      if(!result.ok){if(result.status>=500||result.status===429)throw new HttpError(503,"Nie można odnowić sesji. Spróbuj ponownie.");clearMobileSession(res);throw new HttpError(401,"Sesja wygasła. Zaloguj się ponownie.");}
      if(!validSession(result.data))throw new HttpError(503,"Nie można odnowić sesji.");
      let who;try{who=await identity(cfg,result.data.access_token);}catch(e){if(e.status===401||e.status===403)clearMobileSession(res);throw e;}setMobileSession(res,result.data);return res.status(200).json({ok:true,role:who.role});
    }
    if(["login","mobile-login"].includes(action)&&req.method==="POST"){
      if(!rateCheck(req)){res.setHeader("Retry-After","600");throw new HttpError(429,"Zbyt wiele prób logowania. Spróbuj później.");}
      const mail=email(body.email),pass=body.password;
      if(!mail||typeof pass!=="string"||pass.length<1||pass.length>256)throw new HttpError(400,"Podaj e-mail i hasło.");
      const result=await call(cfg,"/auth/v1/token?grant_type=password",{method:"POST",body:{email:mail,password:pass}});
      if(!result.ok)throw new HttpError(result.status===429?429:401,result.status===429?"Zbyt wiele prób. Spróbuj później.":"Nieprawidłowe dane logowania lub brak dostępu.");
      const token=result.data?.access_token;
      if(typeof token!=="string"||!/^[A-Za-z0-9_.-]{20,3400}$/.test(token))throw new HttpError(502,"Nie udało się rozpocząć sesji.");
      const who=await identity(cfg,token);
      const ttl=Math.min(3600,Number(result.data.expires_in)||3600);
      if(action==="mobile-login"){
        if(who.role!==body.expected_role)throw new HttpError(403,"To konto należy do innej aplikacji.");
        if(!validSession(result.data))throw new HttpError(502,"Nie udało się rozpocząć sesji.");
        setMobileSession(res,result.data);
      }else res.setHeader("Set-Cookie",cookie(token,ttl));
      return res.status(200).json({ok:true,role:who.role});
    }
    if(["logout","mobile-logout"].includes(action)&&req.method==="POST"){
      // Clear the browser session even if upstream logout is unavailable. Access tokens expire within one hour.
      const token=tokenFrom(req);
      if(token)try{await call(cfg,"/auth/v1/logout?scope=local",{method:"POST",token});}catch{}
      if(action==="mobile-logout"||refreshFrom(req))clearMobileSession(res);else res.setHeader("Set-Cookie",cookie("",0));return res.status(200).json({ok:true});
    }
    const token=tokenFrom(req);const who=await identity(cfg,token);

    if(action==="equipment-state"&&req.method==="GET"){
      const result=checkDb(await call(cfg,"/rest/v1/rpc/crm_equipment_state",{method:"POST",token,body:{}}),"Nie udało się odczytać wyposażenia.");
      if(result?.role!==who.role)throw new HttpError(403,"Brak uprawnień.");
      return res.status(200).json(result);
    }
    if(action==="equipment-change"&&req.method==="POST"){
      const p_action=enumValue(body.operation,["item-save","item-archive","claim","submit","resolve","reject-exemption"]);
      if((p_action.startsWith("item-")||["resolve","reject-exemption"].includes(p_action))&&who.role!=="admin")throw new HttpError(403,"Tylko administrator.");
      const v=body.values;
      if(!v||typeof v!=="object"||Array.isArray(v))throw new HttpError(400,"Nieprawidłowe dane.");
      const p_values={vehicle:enumValue(v.vehicle,["jumper","transporter","mercedes_lift","none"]),notes:string(v.notes||"",500)};
      if(p_action.startsWith("item-")){
        if(p_values.vehicle==="none")throw new HttpError(400,"Wybierz samochód.");
        if(v.id)p_values.id=uuid(v.id);
        if(p_action==="item-save"){
          p_values.name=string(v.name,120,true);p_values.quantity=v.quantity;
          if(!Number.isInteger(v.quantity)||v.quantity<1||v.quantity>999)throw new HttpError(400,"Wpisz ilość 1–999.");
        }else if(!p_values.id)throw new HttpError(400,"Wybierz narzędzie.");
      }else{
        p_values.job_id=uuid(v.job_id);p_values.work_date=validDate(v.work_date,true);
        if(v.staff_id&&who.role==="admin")p_values.staff_id=uuid(v.staff_id);
        if(p_action==="submit"){
          if(!Array.isArray(v.items)||v.items.length<1||v.items.length>120)throw new HttpError(400,"Sprawdź każdą pozycję listy.");
          p_values.items=v.items.map(x=>{
            if(!x||!Number.isInteger(x.returned)||x.returned<0||x.returned>999)throw new HttpError(400,"Uzupełnij ilość każdego narzędzia.");
            return {id:uuid(x.id),returned:x.returned};
          });
        }
      }
      const result=await call(cfg,"/rest/v1/rpc/crm_equipment_change",{method:"POST",token,body:{p_action,p_values}});
      const errors={"vehicle inventory empty":"Administrator musi najpierw uzupełnić wyposażenie tego samochodu.","already assigned":"Ktoś już odpowiada za ten samochód. Odśwież listę.","crew still working":"Ktoś z ekipy nadal pracuje przy tym samochodzie. Zapisz kontrolę, gdy wszyscy zakończą czas pracy.", "finish time first":"Najpierw naciśnij STOP i zapisz rzeczywisty czas pracy. Potem sprawdź sprzęt.","complete every item":"Sprawdź wszystkie pozycje i podaj rzeczywistą ilość.","describe shortage":"Opisz, czego brakuje lub co się stało.","company vehicle present":"Zapisano użycie samochodu firmowego. Kontrola jest wymagana.","pending no-car request":"Administrator musi najpierw rozpatrzyć zgłoszenie braku auta.","select assigned worker":"Wybierz pracownika przydzielonego do roboty.","provide notes":"Wpisz uzasadnienie."};
      if(!result.ok&&errors[result.data?.message])throw new HttpError(409,errors[result.data.message]);
      checkDb(result,"Nie udało się zapisać wyposażenia. Odśwież i spróbuj ponownie.");
      return res.status(200).json({ok:true});
    }

    if(["staff-settlements","staff-settlements-v2"].includes(action)&&req.method==="GET"){
      const legacy=action==="staff-settlements";
      const rows=checkDb(await call(cfg,"/rest/v1/crm_staff_settlements?select=id,staff_id,title,amount_cents,paid_cents,recorded_on,direction,crm_staff_payouts(id,amount_cents,paid_on,notes)&order=created_at.desc,id.desc&crm_staff_payouts.order=paid_on.desc,created_at.desc&limit=500&crm_staff_payouts.limit=1000"+(legacy?"&direction=eq.to_worker":"")+(who.role==="worker"?"&staff_id=eq."+who.staff_id:""),{token}),"Nie udało się odczytać rozliczeń.");
      const settlements=rows.filter(r=>(who.role!=="worker"||r.staff_id===who.staff_id)&&(!legacy||r.direction!=="to_company"));
      const staff=who.role==="admin"?checkDb(await call(cfg,"/rest/v1/crm_staff?select=id,name,active&order=name.asc&limit=500",{token}),"Nie udało się pobrać pracowników."):[];
      return res.status(200).json({role:who.role,settlements,staff,limited:rows.length>=500});
    }
    if(["staff-settlement-create","staff-payout-create"].includes(action)&&req.method==="POST"){
      if(who.role!=="admin")throw new HttpError(403,"Tylko administrator może zapisywać rozliczenia i wypłaty.");
      const id=uuid(body.id),amount_cents=cents(body.amount_cents,true);
      const isPayout=action==="staff-payout-create";
      const table=isPayout?"crm_staff_payouts":"crm_staff_settlements";
      const record=isPayout?{id,settlement_id:uuid(body.settlement_id),amount_cents,paid_on:validDate(body.paid_on,true),notes:string(body.notes??"",500)}:
        {id,staff_id:uuid(body.staff_id),title:string(body.title,180,true),amount_cents,recorded_on:validDate(body.recorded_on,true),direction:enumValue(body.direction??"to_worker",["to_worker","to_company"])};
      if(record.paid_on>warsawToday()||record.recorded_on>warsawToday())throw new HttpError(400,"Nie można zapisać przyszłej daty.");
      const result=await call(cfg,"/rest/v1/"+table,{method:"POST",token,body:record,prefer:"return=minimal"});
      if(result.data?.message==="crm_payout_exceeds_balance")throw new HttpError(409,"Kwota przekracza pozostałe saldo.");
      if(result.data?.code==="23505"){
        const saved=checkDb(await call(cfg,"/rest/v1/"+table+"?select="+Object.keys(record).join(",")+"&id=eq."+id,{token}));
        if(saved?.length===1&&Object.keys(record).every(k=>saved[0][k]===record[k]))return res.status(200).json({ok:true});
        throw new HttpError(409,"Wpis już istnieje. Odśwież rozliczenia.");
      }
      checkDb(result);
      return res.status(200).json({ok:true});
    }

    if(action==="job-photo-state"&&req.method==="GET"){
      const job=uuid(new URL(req.url,"https://crm.invalid").searchParams.get("job"));
      return res.status(200).json(await jobPhotoState(cfg,token,job));
    }
    if(action==="job-photo-enable"&&req.method==="POST"){
      if(who.role!=="admin")throw new HttpError(403,"Tylko administrator może włączyć wymaganie dokumentacji.");
      const job=uuid(body.job),state=await jobPhotoState(cfg,token,job);
      if(!state.can_upload)throw new HttpError(409,"Zlecenie jest zamknięte.");
      const rows=checkDb(await call(cfg,"/rest/v1/crm_jobs?id=eq."+job+"&status=in.(planned,in_progress)",{method:"PATCH",token,body:{photo_required:true},prefer:"return=representation"}));
      if(!Array.isArray(rows)||rows.length!==1)throw new HttpError(404,"Nie znaleziono aktywnego zlecenia.");
      return res.status(200).json({ok:true});
    }
    if(action==="job-photo-upload"&&req.method==="POST"){
      const job=uuid(body.job),stage=enumValue(body.stage,PHOTO_STAGES),bytes=decodePhoto(body.image);
      const state=await jobPhotoState(cfg,token,job);
      if(!state.can_upload)throw new HttpError(409,"Dokumentacja tego zlecenia jest zamknięta.");
      const file=createHash("sha256").update(bytes).digest("hex")+".jpg";
      if(state.items.some(i=>i.file===file))throw new HttpError(409,"To zdjęcie jest już w dokumentacji. Dodaj inne.");
      if(state.items.filter(i=>i.stage===stage).length>=12)throw new HttpError(409,"Osiągnięto limit 12 zdjęć na etap.");
      const uploaded=await storagePhoto(cfg,token,job,stage,file,bytes);
      if(!uploaded.ok)throw new HttpError(uploaded.status===403?403:409,"Nie udało się zapisać zdjęcia. Odśwież dokumentację i spróbuj ponownie.");
      return res.status(200).json({ok:true});
    }
    if(action==="job-photo-view"&&req.method==="GET"){
      const q=new URL(req.url,"https://crm.invalid").searchParams;
      const job=uuid(q.get("job")),stage=enumValue(q.get("stage"),PHOTO_STAGES),file=q.get("file");
      if(!PHOTO_FILE.test(file||""))throw new HttpError(400,"Nieprawidłowe zdjęcie.");
      const state=await jobPhotoState(cfg,token,job);
      if(!state.items.some(i=>i.stage===stage&&i.file===file))throw new HttpError(404,"Nie znaleziono zdjęcia.");
      const image=await storagePhoto(cfg,token,job,stage,file);
      if(!image.ok)throw new HttpError(image.status===403?403:404,"Nie znaleziono zdjęcia.");
      const bytes=Buffer.from(await image.arrayBuffer());
      if(bytes.length>900000||bytes.length<32||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw new HttpError(422,"Nieprawidłowy plik.");
      res.setHeader("Content-Type","image/jpeg");
      res.setHeader("Content-Disposition","inline");
      res.status(200);return res.end(bytes);
    }
    if(action==="mobile-push-key"&&req.method==="GET"){
      const key=checkDb(await call(cfg,"/rest/v1/rpc/crm_mobile_push_key",{method:"POST",token,body:{p_role:who.role}}));
      return res.status(200).json({key:typeof key==="string"?key:null,role:who.role});
    }
    if(action==="mobile-fcm-register"&&req.method==="POST"){
      if(!["worker","admin"].includes(who.role))throw new HttpError(403,"Brak uprawnień.");
      const deviceToken=string(body.token,1024,true),installation=uuid(body.installation);
      if(!/^[A-Za-z0-9_:\-]{20,1024}$/.test(deviceToken))throw new HttpError(400,"Nieprawidłowy identyfikator telefonu.");
      const registered=checkDb(await call(cfg,"/rest/v1/rpc/crm_mobile_fcm_register",{method:"POST",token,body:{p_token:deviceToken,p_installation:installation}}));
      if(registered!==true)throw new HttpError(409,"Nie udało się połączyć telefonu.");return res.status(200).json({ok:true});
    }
    if(["mobile-push-register","mobile-push-unregister"].includes(action)&&req.method==="POST"){
      const endpoint=string(body.endpoint,1600,true);
      if(action==="mobile-push-unregister"){checkDb(await call(cfg,"/rest/v1/rpc/crm_mobile_push_unregister",{method:"POST",token,body:{p_endpoint:endpoint}}));return res.status(200).json({ok:true});}
      const key=string(body.keys?.p256dh,100,true),auth=string(body.keys?.auth,30,true);
      if(!/^https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com)\/[^\s#]+$/.test(endpoint)||!(/^[A-Za-z0-9_-]{80,100}$/).test(key)||!(/^[A-Za-z0-9_-]{20,30}$/).test(auth))throw new HttpError(400,"Nieobsługiwana subskrypcja powiadomień.");
      const result=checkDb(await call(cfg,"/rest/v1/rpc/crm_mobile_push_register",{method:"POST",token,body:{p_role:who.role,p_endpoint:endpoint,p_key:key,p_auth:auth}}));
      if(result!==true)throw new HttpError(409,"Nie udało się zapisać powiadomień. Wyłącz je i włącz ponownie.");return res.status(200).json({ok:true});
    }
    if(action==="mobile-push-diagnostic"&&req.method==="POST"){
      const p_stage=enumValue(body.stage,["tap","permission","permission-granted","subscribe","subscribed","register","registered","local-test","test-queued","error"]),p_permission=enumValue(body.permission,["default","granted","denied","unsupported"]),p_error=enumValue(body.error||"",["","TimeoutError","NotAllowedError","NotSupportedError","AbortError","InvalidStateError","InvalidAccessError","SecurityError","NetworkError","TypeError","Error","Other"]);
      checkDb(await call(cfg,"/rest/v1/rpc/crm_record_push_health",{method:"POST",token,body:{p_role:who.role,p_stage,p_permission,p_error}}));return res.status(200).json({ok:true});
    }
    if(action==="mobile-push-test"&&req.method==="POST"){
      const endpoint=string(body.endpoint,1600,true);
      checkDb(await call(cfg,"/rest/v1/rpc/crm_mobile_push_test",{method:"POST",token,body:{p_endpoint:endpoint}}),"Nie udało się zlecić testu. Włącz powiadomienia ponownie.");
      return res.status(200).json({ok:true});
    }
    if(["team-data","mobile-data"].includes(action)&&req.method==="GET"){
      const tables={staff:"crm_staff",assignments:"crm_assignments",entries:"crm_time_entries",completions:"crm_assignment_completions"};
      if(who.role==="admin")Object.assign(tables,{rates:"crm_staff_rates",jobs:"crm_jobs",clients:"crm_clients"});
      // Both installed and desktop apps receive only the worker's own pay, enforced by RLS and response filtering.
      if(who.role==="worker")Object.assign(tables,{rates:"crm_staff_rates"});
      else if(action==="mobile-data")Object.assign(tables,{payments:"crm_payments",leads:"crm_leads"});
      const pairs=await Promise.all(Object.entries(tables).map(async([key,table])=>{
        const order=key==="entries"?"&order=started_at.desc":key==="assignments"?"&order=work_date.desc,start_time.desc":key==="jobs"?"&order=created_at.desc":"";
        return [key,checkDb(await call(cfg,"/rest/v1/"+table+"?select="+(key==="clients"?"id,name,phone,city":"*")+order+"&limit=500",{token}),"Nie udało się pobrać danych zespołu.")];
      }));
      // Always fetch open shifts independently of history limit.
      const open=checkDb(await call(cfg,"/rest/v1/crm_time_entries?select=*&ended_at=is.null&limit=500",{token}));
      const data=Object.fromEntries(pairs);data.entries=[...open,...data.entries.filter(e=>!open.some(o=>o.id===e.id))];
      if(who.role==="worker"){
        data.staff=data.staff.filter(s=>s.id===who.staff_id);
        data.assignments=data.assignments.filter(a=>a.staff_id===who.staff_id);
        data.entries=data.entries.filter(e=>e.staff_id===who.staff_id);
        data.completions=data.completions.filter(e=>e.staff_id===who.staff_id);
        data.rates=data.rates.filter(r=>r.staff_id===who.staff_id);
      }
      // Query snapshots for the actual visible entries, not an arbitrary first 500 cost rows.
      const entryIds=[...new Set(data.entries.map(e=>e.id).filter(id=>typeof id==="string"&&UUID.test(id)))];
      const costBatches=[];for(let i=0;i<entryIds.length;i+=75)costBatches.push(entryIds.slice(i,i+75));
      const ownEntries=new Set(entryIds);
      data.costs=(await Promise.all(costBatches.map(ids=>call(cfg,"/rest/v1/crm_time_costs?select=entry_id,rate_cents&entry_id=in.("+ids.join(",")+")",{token}).then(r=>checkDb(r,"Nie udało się pobrać stawek zapisanych przy pracy."))))).flat().filter(c=>ownEntries.has(c.entry_id));
      data.hour_receipts=checkDb(await call(cfg,"/rest/v1/crm_hour_settlements?select=id,staff_id,created_at,seconds,amount_cents,entry_count&order=created_at.desc,id.desc&limit=100"+(who.role==="worker"?"&staff_id=eq."+who.staff_id:""),{token}),"Nie udało się pobrać historii rozliczonych godzin.").filter(r=>who.role==="admin"||r.staff_id===who.staff_id);
      if(who.role==="admin")data.invites=checkDb(await call(cfg,"/rest/v1/rpc/crm_staff_invite_status",{method:"POST",token,body:{}}),"Nie udało się pobrać statusu zaproszeń.");

      if(action==="mobile-data"){
        const start=warsawToday(),end=datePlus(start,13);
        const av=checkDb(await call(cfg,"/rest/v1/crm_availability?select=*&entry_date=gte."+start+"&entry_date=lte."+end+(who.role==="worker"?"&staff_id=eq."+who.staff_id:"")+"&order=entry_date,staff_id&limit=1000",{token}),"Nie udało się odczytać dostępności.");
        data.availability=who.role==="worker"?av.filter(r=>r.staff_id===who.staff_id):av;
      }
      return res.status(200).json({role:who.role,staff_id:who.staff_id||null,name:who.name||"Administrator",data,server_time:new Date().toISOString()});
    }
    // A lightweight foreground inbox independent of payroll and push enrollment.
    if(action==="mobile-offers"&&req.method==="GET"){
      if(who.role!=="worker")throw new HttpError(403,"Skrzynka nowych zleceń jest dostępna dla pracowników.");
      const offers=checkDb(await call(cfg,"/rest/v1/crm_job_offers?select=id,title,city,scheduled_date,scheduled_time,is_open,revision&is_open=eq.true&order=scheduled_date,scheduled_time,id&limit=100",{token}),"Nie udało się odczytać nowych zleceń.");
      const ids=offers.map(o=>o.id).filter(id=>UUID.test(id)),responses=[];
      for(let i=0;i<ids.length;i+=75){
        const batch=checkDb(await call(cfg,"/rest/v1/crm_job_responses?select=offer_id,staff_id,revision,response&offer_id=in.("+ids.slice(i,i+75).join(",")+")&staff_id=eq."+who.staff_id,{token}));
        responses.push(...batch.filter(r=>r.staff_id===who.staff_id));
      }
      return res.status(200).json({offers,responses,server_time:new Date().toISOString()});
    }
    if(action==="availability-set"&&req.method==="POST"){
      if(who.role!=="worker")throw new HttpError(403,"Tylko pracownik deklaruje własną dostępność.");
      const entry_date=validDate(body.date,true),today=warsawToday();
      if(entry_date<today||entry_date>datePlus(today,13)||typeof body.available!=="boolean")throw new HttpError(400,"Wybierz jeden z najbliższych 14 dni.");
      const available=body.available,start_time=available?validTime(body.start_time):null,end_time=available?validTime(body.end_time):null;
      if(Boolean(start_time)!==Boolean(end_time)||(start_time&&start_time>=end_time))throw new HttpError(400,"Podaj poprawny przedział godzin lub zostaw oba pola puste.");
      const values={staff_id:who.staff_id,entry_date,available,start_time,end_time};
      const rows=checkDb(await call(cfg,"/rest/v1/crm_availability?on_conflict=staff_id,entry_date",{method:"POST",token,body:values,prefer:"resolution=merge-duplicates,return=representation"}),"Nie udało się zapisać dostępności.");
      if(!Array.isArray(rows)||rows.length!==1||rows[0].staff_id!==who.staff_id)throw new HttpError(503,"Nie potwierdzono zapisu.");
      return res.status(200).json({ok:true,record:rows[0]});
    }
    // Operations are separate from payroll; every request uses the caller's RLS context.
    const opsTables={availability:"crm_availability",mileage:"crm_mileage",fuel:"crm_fuel"};
    if(action==="ops-data"&&req.method==="GET"){
      const period=new URL(req.url,"https://crm.invalid").searchParams.get("period");
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period||""))throw new HttpError(400,"Wybierz miesiąc.");
      const from=validDate(period+"-01",true),next=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5)),1)).toISOString().slice(0,10);
      const own=who.role==="worker"?"&staff_id=eq."+who.staff_id:"";
      async function allRows(path){
        const rows=[];for(let offset=0;offset<10000;offset+=500){
          const batch=checkDb(await call(cfg,path+"&limit=500&offset="+offset,{token}),"Nie udało się pobrać ewidencji.");
          if(!Array.isArray(batch))throw new HttpError(503,"Nieprawidłowe dane ewidencji.");
          rows.push(...batch);if(batch.length<500)return rows;
        }throw new HttpError(409,"Zbyt dużo wpisów w tym miesiącu.");
      }
      const result=await Promise.all([
        ...Object.values(opsTables).map(table=>allRows("/rest/v1/"+table+"?select=*&entry_date=gte."+from+"&entry_date=lt."+next+own+"&order=entry_date.desc,id.desc")),
        allRows("/rest/v1/crm_staff?select=id,name,active"+(who.role==="worker"?"&id=eq."+who.staff_id:"")+"&order=name,id"),
        allRows("/rest/v1/crm_assignments?select=id,staff_id,title,work_date,start_time,status&work_date=gte."+from+"&work_date=lt."+next+own+"&order=work_date,start_time,id")
      ]);
      if(who.role==="worker"){for(let i=0;i<3;i++)result[i]=result[i].filter(x=>x.staff_id===who.staff_id);result[3]=result[3].filter(x=>x.id===who.staff_id);result[4]=result[4].filter(x=>x.staff_id===who.staff_id);}
      const prevDay=new Date(Date.parse(from)-86400000).toISOString().slice(0,10),nextDay=new Date(Date.parse(next)+86400000).toISOString().slice(0,10);
      let [drives,offers]=await Promise.all([
        allRows("/rest/v1/crm_drive_sessions?select=*&or=(ended_at.is.null,and(started_at.gte."+prevDay+",started_at.lt."+nextDay+"))"+own+"&order=started_at.desc,id.desc"),
        allRows("/rest/v1/crm_job_offers?select=*"+(who.role==="worker"?"&is_open=eq.true":"&scheduled_date=gte."+from+"&scheduled_date=lt."+next)+"&order=scheduled_date,scheduled_time,id")
      ]);
      if(who.role==="worker")drives=drives.filter(r=>r.staff_id===who.staff_id);
      drives=drives.filter(r=>!r.ended_at||new Date(r.started_at).toLocaleDateString("sv-SE",{timeZone:"Europe/Warsaw"}).startsWith(period));
      const ids=offers.map(o=>o.id).filter(id=>UUID.test(id)),responseBatches=[];
      for(let i=0;i<ids.length;i+=75)responseBatches.push(allRows("/rest/v1/crm_job_responses?select=*&offer_id=in.("+ids.slice(i,i+75).join(",")+")"+own+"&order=offer_id,staff_id"));
      let responses=(await Promise.all(responseBatches)).flat();if(who.role==="worker")responses=responses.filter(r=>r.staff_id===who.staff_id);
      return res.status(200).json({role:who.role,staff_id:who.staff_id||null,data:{...Object.fromEntries(["availability","mileage","fuel","staff","assignments"].map((k,i)=>[k,result[i]])),drives,offers,responses}});
    }
    if(["ops-save","ops-delete"].includes(action)&&req.method==="POST"){
      const type=enumValue(body.type,Object.keys(opsTables)),table=opsTables[type],id=body.id?uuid(body.id):null;
      const own=who.role==="worker"?"&staff_id=eq."+who.staff_id:"";
      if(action==="ops-delete"){
        if(!id)throw new HttpError(400,"Brak identyfikatora.");
        const rows=checkDb(await call(cfg,"/rest/v1/"+table+"?id=eq."+id+own,{method:"DELETE",token,prefer:"return=representation"}));
        if(!Array.isArray(rows)||rows.length!==1)throw new HttpError(404,"Nie znaleziono wpisu.");
        return res.status(200).json({ok:true});
      }
      const v=body.values||{},staff_id=who.role==="worker"?who.staff_id:(type==="fuel"&&!v.staff_id?null:uuid(v.staff_id));
      const entry_date=validDate(v.entry_date,true),today=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Warsaw"});
      if(type!=="availability"&&entry_date>today)throw new HttpError(400,"Wpisz datę faktycznego przejazdu lub tankowania.");
      const values={staff_id,entry_date,notes:string(v.notes||"",500)};
      if(type==="availability"){
        const available=v.available!==false,start_time=available?validTime(v.start_time):null,end_time=available?validTime(v.end_time):null;
        if(Boolean(start_time)!==Boolean(end_time)||(start_time&&start_time>=end_time))throw new HttpError(400,"Podaj poprawny przedział godzin lub zostaw oba pola puste.");
        Object.assign(values,{available,start_time,end_time});
      }
      if(type==="mileage"){
        const vehicle=enumValue(v.vehicle,["jumper","transporter","mercedes_lift","own","none"]);
        const km_tenths=v.km_tenths;
        if(!Number.isInteger(km_tenths)||km_tenths<0||km_tenths>20000||typeof v.lift!=="boolean"||typeof v.excavator!=="boolean"||(vehicle==="none"?(km_tenths!==0||(!v.lift&&!v.excavator)):km_tenths<=0))throw new HttpError(400,"Wpisz rzeczywiste kilometry lub zaznacz używany sprzęt bez prowadzenia auta.");
        Object.assign(values,{vehicle,km_tenths,lift:v.lift,excavator:v.excavator,assignment_id:v.assignment_id?uuid(v.assignment_id):null});
        if(!values.assignment_id&&!values.notes)throw new HttpError(400,"Podaj cel przejazdu / pracy.");
        if(values.assignment_id){
          const rows=checkDb(await call(cfg,"/rest/v1/crm_assignments?select=id&id=eq."+values.assignment_id+"&staff_id=eq."+staff_id,{token}));
          if(!rows.length)throw new HttpError(400,"Wybierz własny przydział.");
        }
      }
      if(type==="fuel"){
        if(!Number.isInteger(v.amount_cents)||v.amount_cents<1||v.amount_cents>10000000||v.liters_hundredths!=null&&(!Number.isInteger(v.liters_hundredths)||v.liters_hundredths<1||v.liters_hundredths>100000)||v.odometer_km!=null&&(!Number.isInteger(v.odometer_km)||v.odometer_km<0||v.odometer_km>9999999))throw new HttpError(400,"Sprawdź kwotę, litry i stan licznika.");
        Object.assign(values,{vehicle:enumValue(v.vehicle,["jumper","transporter","mercedes_lift","own","excavator"]),amount_cents:v.amount_cents,liters_hundredths:v.liters_hundredths??null,odometer_km:v.odometer_km??null});
      }
      const r=await call(cfg,"/rest/v1/"+table+(id?"?id=eq."+id+own:""),{method:id?"PATCH":"POST",token,body:values,prefer:"return=representation"});
      if(r.status===409&&type==="availability")throw new HttpError(409,"Na ten dzień istnieje już deklaracja. Edytuj ją w kalendarzu.");
      const rows=checkDb(r,"Nie udało się zapisać ewidencji. Sprawdź dane.");
      if(!Array.isArray(rows)||rows.length!==1)throw new HttpError(404,"Nie znaleziono wpisu.");
      return res.status(200).json({ok:true});
    }
    if(action==="ops-drive"&&req.method==="POST"){
      if(who.role!=="worker")throw new HttpError(403,"Tylko kierowca może rejestrować swoją jazdę.");
      const p_action=enumValue(body.drive,["start","end"]),p_odometer=body.odometer;
      if(!Number.isInteger(p_odometer)||p_odometer<0||p_odometer>9999999)throw new HttpError(400,"Podaj poprawny stan licznika w pełnych kilometrach.");
      const p_assignment=p_action==="start"&&body.assignment_id?uuid(body.assignment_id):null,p_vehicle=p_action==="start"?enumValue(body.vehicle,["jumper","transporter","mercedes_lift","own"]):null,p_notes=p_action==="start"?string(body.notes||"",500):"";
      if(p_action==="start"&&!p_assignment&&!p_notes)throw new HttpError(400,"Wybierz zlecenie albo wpisz cel jazdy.");
      checkDb(await call(cfg,"/rest/v1/rpc/crm_drive",{method:"POST",token,body:{p_action,p_assignment,p_vehicle,p_odometer,p_notes}}),p_action==="start"?"Nie można rozpocząć jazdy. Sprawdź przydział i czy pojazd nie jest już w użyciu.":"Nie można zakończyć jazdy. Sprawdź stan końcowy licznika (nie mniejszy od początkowego, maks. 2000 km różnicy).");
      return res.status(200).json({ok:true});
    }
    if(action==="ops-respond"&&req.method==="POST"){
      if(who.role!=="worker")throw new HttpError(403,"Tylko pracownik odpowiada na ofertę.");
      const p_offer=uuid(body.id),p_revision=body.revision,p_response=enumValue(body.response,["available","unavailable"]);
      if(!Number.isInteger(p_revision)||p_revision<1)throw new HttpError(400,"Odśwież ofertę.");
      checkDb(await call(cfg,"/rest/v1/rpc/crm_respond_offer",{method:"POST",token,body:{p_offer,p_revision,p_response}}),"Oferta jest nieaktualna. Odśwież i spróbuj ponownie.");
      return res.status(200).json({ok:true});
    }
    if(action==="team-complete"&&req.method==="POST"){
      if(who.role!=="worker")throw new HttpError(403,"Tylko pracownik zgłasza wykonanie przydziału.");
      if(body.return_driver!=null&&typeof body.return_driver!=="boolean")throw new HttpError(400,"Wskaż, czy prowadziłeś na powrocie.");
      checkDb(await call(cfg,"/rest/v1/rpc/crm_complete_with_mileage",{method:"POST",token,body:{p_assignment:uuid(body.id),p_notes:string(body.notes||"",500),p_return_driver:body.return_driver??null,p_return_note:string(body.return_note||"",500)}}),"Najpierw zakończ i zapisz czas pracy z tego zlecenia.");
      return res.status(200).json({ok:true});
    }
    if(action==="team-clock"&&req.method==="POST"){
      if(who.role!=="worker")throw new HttpError(403,"Zaloguj się na konto pracownika.");
      const p_action=enumValue(body.clock,["start","pause","resume","stop"]),p_assignment=uuid(body.assignment_id);
      if(p_action==="start"){
        if(!["none","private","jumper","transporter","mercedes_lift"].includes(body.vehicle))throw new HttpError(409,"Przed START wskaż, czy jechałeś samochodem. Odśwież aplikację.");
        if(body.vehicle!=="none"&&typeof body.driver!=="boolean"||body.vehicle==="none"&&body.driver===true)throw new HttpError(409,"Wskaż, czy prowadziłeś samochód.");
        checkDb(await call(cfg,"/rest/v1/rpc/crm_start_with_mileage",{method:"POST",token,body:{p_assignment,p_vehicle:body.vehicle,p_driver:body.vehicle==="none"?false:body.driver}}),"Nie udało się rozpocząć czasu pracy. Sprawdź przydział i odśwież panel.");
      }else checkDb(await call(cfg,"/rest/v1/rpc/crm_clock",{method:"POST",token,body:{p_action,p_assignment}}),"Nie można wykonać tej czynności. Sprawdź bieżący status i odśwież panel.");
      return res.status(200).json({ok:true});
    }
    if(who.role!=="admin")throw new HttpError(403,"Tylko administrator ma dostęp do tej funkcji.");
    if(action==="ops-close-offer"&&req.method==="POST"){
      const id=uuid(body.id);const r=checkDb(await call(cfg,"/rest/v1/crm_job_offers?id=eq."+id,{method:"PATCH",token,body:{is_open:false},prefer:"return=representation"}));
      if(!Array.isArray(r)||r.length!==1)throw new HttpError(404,"Nie znaleziono oferty.");
      return res.status(200).json({ok:true});
    }
    if(["team-invite","team-revoke-invite"].includes(action)&&req.method==="POST"){
      const staff_id=uuid(body.id);
      const result=await call(cfg,"/functions/v1/crm-invitations",{method:"POST",token,body:{action:action==="team-invite"?"issue":"revoke",staff_id}});
      if(!result.ok)throw new HttpError(result.status>=500?503:400,"Nie udało się zmienić zaproszenia. Sprawdź adres e-mail, aktywność profilu i stan konta.");
      if(action==="team-invite"&&!(/^[0-9a-f]{64}$/).test(result.data?.token||""))throw new HttpError(502,"Nie udało się utworzyć linku.");
      return res.status(200).json(result.data);
    }

    if(action==="team-staff"&&req.method==="POST"){
      const v=body.values||{};if(typeof v.active!=="boolean")throw new HttpError(400,"Nieprawidłowy status.");
      const rate=v.rate_cents===null?null:cents(v.rate_cents);if(rate!==null&&rate>100000)throw new HttpError(400,"Nieprawidłowa stawka.");
      checkDb(await call(cfg,"/rest/v1/rpc/crm_save_staff_profile",{method:"POST",token,body:{p_id:body.id?uuid(body.id):null,p_name:string(v.name,120,true),p_user:v.user_id?uuid(v.user_id):null,p_active:v.active,p_rate:rate,p_phone:string(v.phone||"",60),p_email:email(v.email||""),p_position:enumValue(v.position||"worker",["worker","foreman","manager","contractor"])}}),"Nie udało się zapisać pracownika. Sprawdź UUID konta.");return res.status(200).json({ok:true});
    }
    if(action==="team-assign"&&req.method==="POST"){
      const v=body.values||{},job_id=uuid(v.job_id),staff_id=uuid(v.staff_id);
      const job=checkDb(await call(cfg,"/rest/v1/crm_jobs?select=id,title,city,status,archived_at&id=eq."+job_id,{token}));
      if(!job.length||job[0].status==="cancelled"||job[0].archived_at)throw new HttpError(400,"Wybierz aktywne zlecenie.");
      const people=checkDb(await call(cfg,"/rest/v1/crm_staff?select=id,active&id=eq."+staff_id,{token}));
      if(!people.length||!people[0].active)throw new HttpError(400,"Wybierz aktywnego pracownika.");
      const start_time=validTime(v.start_time);if(!start_time)throw new HttpError(400,"Podaj godzinę rozpoczęcia.");
      const values={job_id,staff_id,title:job[0].title,location:string(v.location,300,true),contact_phone:string(v.contact_phone||"",60),work_details:string(v.work_details,3000),work_date:validDate(v.work_date,true),start_time,status:enumValue(v.status,["planned","cancelled"])};
      if(body.id){const existing=checkDb(await call(cfg,"/rest/v1/crm_time_entries?select=id&assignment_id=eq."+uuid(body.id)+"&limit=1",{token}));if(existing.length)throw new HttpError(400,"Nie można zmienić terminu z zarejestrowanym czasem pracy.");}
      const result=checkDb(await call(cfg,"/rest/v1/crm_assignments"+(body.id?"?id=eq."+uuid(body.id):""),{method:body.id?"PATCH":"POST",token,body:values,prefer:"return=representation"}));if(!Array.isArray(result)||result.length!==1)throw new HttpError(404,"Nie znaleziono terminu.");return res.status(200).json({ok:true});
    }
    if(action==="team-settle-hours"&&req.method==="POST"){
      if(body.confirmed!==true||!Array.isArray(body.entries)||body.entries.length<1||body.entries.length>100)throw new HttpError(400,"Zaznacz od 1 do 100 godzin i potwierdź faktyczną wypłatę.");
      const p_entries=body.entries.map(uuid),p_expected_cents=cents(body.amount_cents);
      if(new Set(p_entries).size!==p_entries.length)throw new HttpError(400,"Powtórzony wpis.");
      const r=await call(cfg,"/rest/v1/rpc/crm_settle_hours",{method:"POST",token,body:{p_entries,p_expected_cents}});
      const errors={crm_hours_invalid:"Nie znaleziono wszystkich wybranych godzin. Odśwież panel.",crm_hours_unavailable:"Wpis jest już rozliczony, odrzucony lub jeszcze trwa. Odśwież panel.",crm_hours_one_worker:"Rozliczaj jednego pracownika naraz.",crm_hours_no_rate:"Brak stawki godzinowej. Użyj rozliczeń indywidualnych.",crm_hours_amount_changed:"Kwota uległa zmianie. Odśwież panel i zweryfikuj wypłatę."};
      if(!r.ok&&errors[r.data?.message])throw new HttpError(409,errors[r.data.message]);
      const receipt=checkDb(r,"Nie udało się rozliczyć godzin.");
      if(!receipt?.id||Number(receipt.amount_cents)!==p_expected_cents)throw new HttpError(503,"Nie potwierdzono zapisu. Odśwież historię przed ponowieniem.");
      return res.status(200).json({ok:true,receipt});
    }
    if(action==="team-review"&&req.method==="POST"){
      const id=uuid(body.id),review_status=enumValue(body.status,["approved","rejected","pending"]);const review_note=string(body.note||"",1000);
      if(review_status==="rejected"&&!review_note)throw new HttpError(400,"Podaj przyczynę odrzucenia.");
      const result=checkDb(await call(cfg,"/rest/v1/crm_time_entries?id=eq."+id+"&ended_at=not.is.null",{method:"PATCH",token,body:{review_status,review_note,reviewed_at:review_status==="pending"?null:new Date().toISOString()},prefer:"return=representation"}));if(!Array.isArray(result)||result.length!==1)throw new HttpError(404,"Nie znaleziono zakończonego wpisu.");return res.status(200).json({ok:true});
    }
    if(action==="protocol-jobs"&&req.method==="GET"){
      const rows=checkDb(await call(cfg,"/rest/v1/crm_jobs?select=id,title,city,status,scheduled_date&order=created_at.desc&limit=500",{token}),"Nie udało się odczytać zleceń.");
      return res.status(200).json({jobs:rows,ai_enabled:protocolAI.enabled(),ai_photos:protocolAI.photoEnabled(),model:protocolAI.enabled()?protocolAI.model():null});
    }
    if(action==="protocol-data"&&req.method==="GET"){
      const job=uuid(new URL(req.url,"https://crm.invalid").searchParams.get("job"));
      const [source,versions]=await Promise.all([protocolSource(cfg,token,job),call(cfg,"/rest/v1/crm_job_protocol_versions?job_id=eq."+job+"&select=id,kind,technical_facts,report,snapshot,include_photos,automatic,created_at&order=created_at.desc&limit=50",{token})]);
      return res.status(200).json({source,versions:checkDb(versions,"Nie udało się pobrać historii protokołów."),ai_enabled:protocolAI.enabled(),ai_photos:protocolAI.photoEnabled(),model:protocolAI.enabled()?protocolAI.model():null});
    }
    if(action==="protocol-save"&&req.method==="POST"){
      const job=uuid(body.job),kind=enumValue(body.kind,["draft","approved"]),facts=string(body.technical_facts||"",7000),report=string(body.report,7000,true),source=await protocolSource(cfg,token,job);
      if(kind==="approved"&&(source.job.status!=="done"||body.reviewed!==true))throw new HttpError(409,"Najpierw zakończ zlecenie i potwierdź zgodność opisu z dokumentacją.");
      if(kind==="approved"&&(source.open_assignments>0||source.open_time>0))throw new HttpError(409,"Pozostały niezamknięte przydziały lub aktywny czas pracy.");
      const include_photos=body.include_photos===true;
      const snapshot={title:source.job.title,city:source.job.city,client:source.client,scheduled_date:source.job.scheduled_date,completion_dates:source.completion_dates,work_dates:source.work_dates,photo_counts:source.photo_counts,photos:include_photos?source.photos:[]};
      const saved=checkDb(await call(cfg,"/rest/v1/crm_job_protocol_versions",{method:"POST",token,body:{job_id:job,kind,technical_facts:facts,report,snapshot,include_photos},prefer:"return=representation"}),"Nie udało się zapisać protokołu.");
      if(!Array.isArray(saved)||saved.length!==1)throw new HttpError(503,"Nie potwierdzono zapisu protokołu.");
      return res.status(200).json({version:saved[0]});
    }
    if(action==="protocol-generate"&&req.method==="POST"){
      if(!protocolAI.enabled())throw new HttpError(409,"AI nie jest jeszcze skonfigurowane. Możesz przygotować protokół ręcznie.");
      const job=uuid(body.job),facts=string(body.technical_facts||"",7000);
      if(body.consent!==true)throw new HttpError(400,"Potwierdź wysłanie oczyszczonych danych technicznych do OpenAI.");
      if(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b|(?:\+48[\s-]*)?\b\d{3}[ -]?\d{3}[ -]?\d{3}\b/.test(facts))throw new HttpError(400,"Usuń adresy e-mail i numery telefonów z notatek dla AI.");
      if(!Array.isArray(body.photos)||body.photos.length>6||body.photos.some(p=>typeof p!=="string"||!PHOTO_FILE.test(p))||new Set(body.photos).size!==body.photos.length)throw new HttpError(400,"Wybierz maksymalnie sześć zdjęć.");
      if(body.photos.length&&(!protocolAI.photoEnabled()||body.photo_consent!==true))throw new HttpError(403,"Analiza zdjęć nie jest włączona lub nie została potwierdzona.");
      if(!facts&&!body.photos.length)throw new HttpError(400,"Dodaj zweryfikowane fakty lub wybierz zdjęcia.");
      const source=await protocolSource(cfg,token,job);
      if(body.photos.some(file=>!source.photos.some(p=>p.file===file)))throw new HttpError(400,"Zdjęcie nie należy do tego zlecenia.");
      const reserved=checkDb(await call(cfg,"/rest/v1/rpc/crm_protocol_reserve_ai",{method:"POST",token,body:{p_job:job}}));
      if(reserved!==true)throw new HttpError(429,"Limit AI: maksymalnie 3 próby na zlecenie i 10 łącznie w ciągu 24 godzin.");
      const photos=await Promise.all(body.photos.map(async file=>{const p=source.photos.find(x=>x.file===file),r=await storagePhoto(cfg,token,job,p.stage,p.file);if(!r.ok)throw new HttpError(422,"Nie można odczytać jednego ze zdjęć.");const bytes=Buffer.from(await r.arrayBuffer());if(bytes.length<32||bytes.length>900000||bytes[0]!==255||bytes[1]!==216||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)throw new HttpError(422,"Nieprawidłowe zdjęcie.");return {stage:p.stage,bytes};}));
      try{return res.status(200).json(await protocolAI.generate(facts,photos));}catch{throw new HttpError(502,"AI nie zwróciło poprawnego szkicu. Dotychczasowy opis nie został zmieniony.");}
    }

    if(action==="delete"&&req.method==="POST"){
      const p_kind=enumValue(body.type,["jobs","assignments"]),p_id=uuid(body.id);
      const result=checkDb(await call(cfg,"/rest/v1/rpc/crm_delete_record",{method:"POST",token,body:{p_kind,p_id}}));
      if(result==="protected")throw new HttpError(409,"Nie można usunąć wpisu z powiązanymi godzinami, wpłatami, ewidencją przejazdów lub zapytaniem. Zachowaj historię.");
      if(result==="missing")throw new HttpError(404,"Nie znaleziono wpisu.");
      if(result!=="deleted")throw new HttpError(503,"Nie potwierdzono usunięcia.");
      return res.status(200).json({ok:true});
    }
    if(action==="data"&&req.method==="GET"){
      const pairs=await Promise.all(Object.entries(TABLES).map(async([key,table])=>{
        const r=await call(cfg,"/rest/v1/"+table+"?select=*&order=created_at.desc&limit="+LIMIT,{token});return [key,checkDb(r,"Nie udało się pobrać danych.")];}));
      return res.status(200).json({data:Object.fromEntries(pairs)});
    }
    if(["create","update"].includes(action)&&req.method==="POST"){
      const type=body.type;if(!Object.hasOwn(TABLES,type))throw new HttpError(400,"Nieznany typ danych.");
      const creating=action==="create",values=validate(type,body.values,creating);
      let path="/rest/v1/"+TABLES[type],method="POST";
      if(!creating){
        const id=uuid(body.id);method="PATCH";path+="?id=eq."+id;
        if(type==="leads"){
          const current=checkDb(await call(cfg,path+"&select=status,job_id",{token}));
          if(!Array.isArray(current)||current.length!==1)throw new HttpError(404,"Nie znaleziono wpisu.");
          if((current[0].job_id||current[0].status==="converted")&&values.status!=="converted")throw new HttpError(400,"Zapytanie jest już połączone ze zleceniem.");
          if(!current[0].job_id&&values.status==="converted")throw new HttpError(400,"Użyj funkcji Utwórz zlecenie.");
        }
      }
      const result=checkDb(await call(cfg,path,{method,token,body:values,prefer:"return=representation"}));
      if(!Array.isArray(result)||result.length!==1)throw new HttpError(404,"Nie znaleziono wpisu.");
      return res.status(200).json({ok:true});
    }
    if(action==="convert"&&req.method==="POST"){
      checkDb(await call(cfg,"/rest/v1/rpc/crm_convert_lead",{method:"POST",token,body:{lead_id:uuid(body.id)}}),"Nie udało się przekształcić zapytania.");
      return res.status(200).json({ok:true});
    }
    throw new HttpError(400,"Nieznana operacja.");
  }catch(error){
    if(!(error instanceof HttpError))console.error("CRM unexpected error",error?.name||"Error");
    return res.status(error instanceof HttpError?error.status:500).json({message:error instanceof HttpError?error.message:"Wystąpił błąd panelu."});
  }
};

