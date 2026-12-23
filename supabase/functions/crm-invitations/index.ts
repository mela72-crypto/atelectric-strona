// Service credentials never leave this server. Each admin request is independently validated.
const base = Deno.env.get("SUPABASE_URL") || "";
function keyFromMap(name: string): string {
  try {const values=JSON.parse(Deno.env.get(name)||"{}"); return typeof values.default==="string"?values.default:"";} catch{return "";}
}
const secret=keyFromMap("SUPABASE_SECRET_KEYS")||Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const publishable=keyFromMap("SUPABASE_PUBLISHABLE_KEYS")||Deno.env.get("SUPABASE_ANON_KEY")||"";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern=/^[0-9a-f]{64}$/;
function response(status:number,data:unknown) {return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
class Failure extends Error {constructor(public status:number,message:string){super(message);}}
function headers(admin:boolean,jwt?:string) {
  const key=admin?secret:publishable;
  const h:Record<string,string>={apikey:key,"Content-Type":"application/json","Accept":"application/json"};
  if(jwt)h.Authorization="Bearer "+jwt;
  else if(admin&&!key.startsWith("sb_secret_"))h.Authorization="Bearer "+key;
  return h;
}
async function request(path:string,method:string,body:unknown,admin:boolean,jwt?:string) {
  const r=await fetch(base+path,{method,headers:headers(admin,jwt),...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
  let d:unknown=null;try{if(r.status!==204)d=await r.json();}catch{}
  return {ok:r.ok,status:r.status,data:d};
}
async function rpc(name:string,body:unknown) {
  const r=await request("/rest/v1/rpc/"+name,"POST",body,true);
  if(!r.ok)throw new Failure(r.status>=500?503:400,"Operacja nie powiodła się. Sprawdź stan konta.");
  return r.data;
}
function hex(bytes:Uint8Array){return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");}
async function hash(token:string){return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))));}
async function actor(req:Request) {
  const auth=req.headers.get("authorization")||"";
  if(!/^Bearer [A-Za-z0-9_.-]{20,3400}$/.test(auth))throw new Failure(401,"Wymagane zalogowanie.");
  const r=await request("/auth/v1/user","GET",undefined,false,auth.slice(7));
  const user=r.data as {id?:string}|null;
  if(!r.ok||!user?.id||!uuid.test(user.id))throw new Failure(401,"Wymagane zalogowanie.");
  return user.id;
}
Deno.serve(async(req:Request)=>{
  if(req.method!=="POST")return response(405,{message:"Niedozwolona metoda."});
  if(!base||!secret||!publishable)return response(503,{message:"Zaproszenia nie są skonfigurowane."});
  if(Number(req.headers.get("content-length")||0)>4096)return response(400,{message:"Nieprawidłowe dane."});
  try{
    const raw=await req.text();if(raw.length>4096)throw new Failure(400,"Nieprawidłowe dane.");
    let input;try{input=JSON.parse(raw);}catch{throw new Failure(400,"Nieprawidłowe dane.");}
    if(!input||typeof input!=="object"||Array.isArray(input))throw new Failure(400,"Nieprawidłowe dane.");
    const {action,staff_id,token,password}=input;
    if(action==="issue"||action==="revoke"){
      const user=await actor(req);
      if(typeof staff_id!=="string"||!uuid.test(staff_id))throw new Failure(400,"Nieprawidłowy pracownik.");
      if(action==="revoke"){await rpc("crm_revoke_staff_invite",{p_staff:staff_id,p_actor:user});return response(200,{ok:true});}
      const invite=hex(crypto.getRandomValues(new Uint8Array(32)));
      const info=await rpc("crm_issue_staff_invite",{p_staff:staff_id,p_actor:user,p_hash:await hash(invite)}) as {expires_at:string,email:string};
      return response(200,{ok:true,token:invite,expires_at:info.expires_at,email:info.email});
    }
    if(action==="activate"){
      if(typeof token!=="string"||!tokenPattern.test(token)||typeof password!=="string"||password.length<12||password.length>72||new TextEncoder().encode(password).length>72)throw new Failure(400,"Link lub hasło nieprawidłowe. Hasło musi mieć 12–72 znaki.");
      const claim=await rpc("crm_claim_staff_invite",{p_hash:await hash(token)}) as {staff_id:string,email:string,claim_id:string}|null;
      if(!claim)throw new Failure(400,"Zaproszenie wygasło, zostało cofnięte albo wykorzystane.");
      // Only a freshly-created account may become linked. Never attach an existing user by email.
      const created=await request("/auth/v1/admin/users","POST",{email:claim.email,password,email_confirm:true},true);
      if(!created.ok){
        // A 4xx indicates creation was rejected (including existing email). 5xx/transport is ambiguous.
        if(created.status<500)await rpc("crm_release_staff_invite",{p_staff:claim.staff_id,p_claim:claim.claim_id});
        throw new Failure(400,"Nie udało się aktywować konta. Sprawdź hasło lub skontaktuj się z administratorem.");
      }
      const user=created.data as {id?:string}|null;
      if(!user?.id||!uuid.test(user.id))throw new Failure(503,"Aktywacja wymaga sprawdzenia przez administratora.");
      // If the finish request is ambiguous, don't delete or release a possibly linked account.
      const linked=await rpc("crm_finish_staff_invite",{p_staff:claim.staff_id,p_claim:claim.claim_id,p_user:user.id});
      if(linked!==true){
        // A definitive false means linkage did not happen. Cleanup only the account just created.
        const removed=await request("/auth/v1/admin/users/"+user.id,"DELETE",undefined,true);
        if(removed.ok)await rpc("crm_release_staff_invite",{p_staff:claim.staff_id,p_claim:claim.claim_id});
        throw new Failure(409,"Profil pracownika uległ zmianie. Skontaktuj się z administratorem.");
      }
      return response(200,{ok:true,email:claim.email});
    }
    return response(400,{message:"Nieznana operacja."});
  }catch(e){if(e instanceof Failure)return response(e.status,{message:e.message});return response(503,{message:"Usługa aktywacji jest chwilowo niedostępna."});}
});
