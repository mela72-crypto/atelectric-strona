"use strict";
const nodemailer=require("nodemailer");
const {createHash}=require("node:crypto");
const recipient="atelectric@op.pl";
const origins=new Set(["https://www.atelectric.pl","https://atelectric.pl","https://atelectric-strona.vercel.app"]);
// Exact project deployment hostnames from Vercel, not wildcard domains.
for(const name of ["VERCEL_URL","VERCEL_PROJECT_PRODUCTION_URL","VERCEL_BRANCH_URL"]){const host=process.env[name];if(typeof host==="string"&&/^[a-z0-9.-]+\.vercel\.app$/i.test(host))origins.add("https://"+host.toLowerCase());}
function allowedSource(headers,allowedOrigins){
 const raw=typeof headers.origin==="string"?headers.origin.trim():"";
 const site=String(headers["sec-fetch-site"]||"").toLowerCase();
 if(site==="cross-site"||site==="same-site")return false;
 if(raw&&raw!=="null")return allowedOrigins.has(raw);
 return site==="same-origin"&&headers["x-at-contact"]==="1";
}
const forms={"kontakt.html":{"type":"Zapytanie ogólne","names":["Cel kontaktu","Usługa","Miejscowość","Imię lub firma","Preferowana data","Preferowana godzina","Dodatkowe informacje"]},"wynajem.html":{"type":"Wynajem sprzętu","names":["Sprzęt","Termin od","Okres","Miejscowość","Imię lub firma","Dodatkowe informacje"]},"prefabrykacja.html":{"type":"Prefabrykacja rozdzielnicy","names":["Rodzaj","Moduły lub obwody","Materiał","Termin","Imię lub firma","Dodatkowe informacje"]},"event.html":{"type":"Zasilanie imprezy","names":["Rodzaj","Data","Miejscowość","Zapotrzebowanie","Źródło","Imię lub firma","Dodatkowe informacje"]},"pogotowie-elektryczne.html":{"type":"AT RESCUE – zgłoszenie awarii","names":["Rodzaj usterki","Miejsce awarii","Imię lub firma","Telefon","Opis usterki"]},"wycena-instalacji.html":{"type":"AT SMART QUOTE – instalacja elektryczna","names":["Rodzaj obiektu","Powierzchnia (m²)","Liczba punktów","Własna stawka za punkt (zł)","Pozostałe koszty (zł)","Budżet własny","Imię lub firma","Telefon","Miejscowość","Zakres prac"]},"konfigurator-rozdzielnic.html":{"type":"AT RENT CONFIGURATOR – rozdzielnica","names":["Zastosowanie","Gniazda 230 V","Gniazda 400 V 16 A","Gniazda 400 V 32 A","Liczba rozdzielnic","Dni wynajmu","Przewody","Dostawa","Imię lub firma","Telefon","Miejscowość","Informacje o zasilaniu"]},"przeglady.html":{"type":"AT SERVICE – przegląd lub pomiary","names":["Rodzaj pomiarów","Obiekt","Liczba obwodów","Termin","Imię lub firma","Telefon","Miejscowość","Dodatkowe informacje"]},"wspolpraca.html":{"type":"AT CAREER – kontakt w sprawie współpracy","names":["Rodzaj współpracy","Imię lub firma","Telefon","Miejscowość","Doświadczenie"]}};
// Exact allowlist for local enquiry pages; same validation and SMTP security as kontakt.html.
for(const [page,city] of [["elektryk-slupca.html","Słupca"],["elektryk-powidz.html","Powidz"],["elektryk-zagorow.html","Zagórów"],["elektryk-konin.html","Konin"],["elektryk-wrzesnia.html","Września"],["elektryk-gniezno.html","Gniezno"],["elektryk-swarzedz.html","Swarzędz"]])forms[page]={type:"Zapytanie lokalne – "+city,names:forms["kontakt.html"].names};
const attempts=new Map();
const windowMs=10*60*1000;
let globalWindow=0,globalCount=0;
function limit(req){
 const now=Date.now(); for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k);
 if(now>=globalWindow){globalWindow=now+windowMs;globalCount=0}
 const ip=String(req.headers["x-forwarded-for"]||req.socket?.remoteAddress||"unknown").split(",")[0].trim();
 const key=createHash("sha256").update(ip).digest("hex");
 const a=attempts.get(key)||{count:0,until:now+windowMs};
 if(a.count>=4||globalCount>=30||attempts.size>=2000)return false;
 a.count++;attempts.set(key,a);globalCount++;return true;
}
const isEmail=s=>typeof s==="string"&&s.length<=254&&/^[^\s@,;<>:"\\]+@[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?\.[a-zA-Z]{2,63}$/.test(s);
// Optional CRM intake. Never activate in previews; email remains the primary delivery path.
async function captureCrm(body,spec){
 if(process.env.VERCEL_ENV!=="production"||process.env.CRM_ENABLED!=="true"||process.env.CRM_CAPTURE_ENABLED!=="true")return;
 const url=String(process.env.SUPABASE_URL||"").replace(/\/$/,"");
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)||!key){console.warn("CRM intake not configured");return;}
 const fields=body.fields.map(([label,value])=>[label,value.trim()]).filter(([,value])=>value);
 const field=(...names)=>fields.find(([label])=>names.includes(label))?.[1]||"";
 const row={name:field("Imię lub firma").slice(0,180),email:body.email,phone:field("Telefon").slice(0,60),city:field("Miejscowość","Miejsce awarii").slice(0,160),service:(field("Usługa","Rodzaj pomiarów","Rodzaj usterki","Sprzęt")||spec.type).slice(0,180),notes:field("Dodatkowe informacje","Opis usterki","Zakres prac","Informacje o zasilaniu","Doświadczenie").slice(0,3000),fields,source:"website",status:"new",page:body.page};
 try{
  const result=await fetch(url+"/rest/v1/crm_leads",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=minimal"},body:JSON.stringify(row),signal:AbortSignal.timeout(6000)});
  if(!result.ok)console.warn("CRM intake failed",result.status);
 }catch{console.warn("CRM intake unavailable");}
}
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");
 res.setHeader("X-Content-Type-Options","nosniff");
 const ready=!!process.env.SMTP_APP_PASSWORD;
 if(req.method==="GET")return res.status(200).json({ready});
 if(req.method!=="POST"){res.setHeader("Allow","GET, POST");return res.status(405).json({ok:false})}
 if(!allowedSource(req.headers,origins)){console.warn("Contact origin rejected",{originPresent:!!req.headers.origin,originAllowed:origins.has(req.headers.origin),fetchSite:String(req.headers["sec-fetch-site"]||"missing").slice(0,30),contactMarker:req.headers["x-at-contact"]==="1"});return res.status(403).json({ok:false,message:"Nie można zweryfikować źródła zgłoszenia. Otwórz www.atelectric.pl bezpośrednio w przeglądarce i odśwież stronę."})}
 if(!ready)return res.status(503).json({ok:false,message:"Wysyłka bezpośrednia nie jest jeszcze dostępna."});
 if(!String(req.headers["content-type"]||"").startsWith("application/json")||Number(req.headers["content-length"]||0)>20000)return res.status(400).json({ok:false,message:"Nieprawidłowy format zapytania."});
 let body=req.body;
 try{if(typeof body==="string")body=JSON.parse(body);if(!body||typeof body!=="object"||JSON.stringify(body).length>18000)throw Error()}catch{return res.status(400).json({ok:false,message:"Nieprawidłowe zapytanie."})}
 const spec=Object.hasOwn(forms,body.page)?forms[body.page]:null;
 if(!spec||!isEmail(body.email)||!Array.isArray(body.fields)||body.fields.length>30||body.trap)return res.status(400).json({ok:false,message:"Sprawdź dane formularza."});
 const allowed=new Set(spec.names);
 const rows=[];
 for(const entry of body.fields){
  if(!Array.isArray(entry)||entry.length!==2||!allowed.has(entry[0])||typeof entry[1]!=="string"||entry[1].length>3000)return res.status(400).json({ok:false,message:"Sprawdź pola formularza."});
  const v=entry[1].trim();if(v)rows.push(entry[0]+": "+v);
 }
 if(!rows.length||!rows.some(x=>x.startsWith("Imię lub firma: ")))return res.status(400).json({ok:false,message:"Podaj imię lub nazwę firmy."});
 if(!limit(req)){res.setHeader("Retry-After","600");return res.status(429).json({ok:false,message:"Zbyt wiele zapytań. Spróbuj później lub skontaktuj się przez WhatsApp."})}
 const subject="A.T.-ELECTRIC – zapytanie ze strony: "+spec.type;
 const transport=nodemailer.createTransport({host:"smtp.poczta.onet.pl",port:465,secure:true,auth:{user:recipient,pass:process.env.SMTP_APP_PASSWORD},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000,tls:{minVersion:"TLSv1.2"},disableFileAccess:true,disableUrlAccess:true});
 try{
  const result=await transport.sendMail({from:{name:"Formularz A.T.-ELECTRIC",address:recipient},to:recipient,replyTo:{address:body.email},subject,text:["Nowe zapytanie z formularza A.T.-ELECTRIC","E-mail klienta: "+body.email,"",...rows,"","Podstrona: https://www.atelectric.pl/"+body.page].join("\n")});
  if(!result.accepted?.length)return res.status(502).json({ok:false,message:"Serwer pocztowy nie przyjął wiadomości."});
  await captureCrm(body,spec);
  return res.status(200).json({ok:true});
 }catch(err){
  console.warn("Contact SMTP failed",String(err.code||"SMTP_ERROR"));
  return res.status(502).json({ok:false,message:"Nie udało się potwierdzić wysyłki. Spróbuj ponownie lub wybierz WhatsApp."});
 }finally{transport.close()}
};

