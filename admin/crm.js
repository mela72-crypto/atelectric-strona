"use strict";
(() => {
  const $ = (s, root=document) => root.querySelector(s);
  const el = {login:$("#login"), app:$("#app"), form:$("#login-form"), loginError:$("#login-error"), view:$("#view"), title:$("#page-title"), status:$("#status"), dialog:$("#editor"), fields:$("#editor-fields"), editForm:$("#edit-form"), editorError:$("#editor-error"), save:$("#save-editor")};
  const titles={dashboard:"Pulpit",leads:"Zapytania",clients:"Klienci",jobs:"Zlecenia",calendar:"Terminy",payments:"Rozliczenia"};
  const labels={new:"Nowe",contacted:"Kontakt",converted:"Zlecenie",lost:"Zamknięte",planned:"Planowane",in_progress:"W realizacji",done:"Zakończone",cancelled:"Anulowane",received:"Wpłata",void:"Anulowana"};
  const leadStatuses=["new","contacted","converted","lost"], jobStatuses=["planned","in_progress","done","cancelled"], payStatuses=["received","void"];
  const state={demo:false,current:"dashboard",data:{leads:[],clients:[],jobs:[],payments:[]},editor:null,search:"",filter:"",busy:false};
  const escape = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const money = n => new Intl.NumberFormat("pl-PL",{style:"currency",currency:"PLN",maximumFractionDigits:2}).format((Number(n)||0)/100);
  const date = s => s ? new Intl.DateTimeFormat("pl-PL",{day:"2-digit",month:"2-digit",year:"numeric",timeZone:"Europe/Warsaw"}).format(new Date(s.length===10?s+"T12:00:00Z":s)) : "—";
  const time = s => s ? String(s).slice(0,5) : "—";
  const now=()=>new Date().toISOString();
  const id=()=>crypto.randomUUID();
  const dateOffset = n => {const d=new Date();d.setDate(d.getDate()+n);return d.toLocaleDateString("sv-SE",{timeZone:"Europe/Warsaw"});};
  const dateToday=()=>dateOffset(0);
  const badge = s => '<span class="badge '+escape(s)+'">'+escape(labels[s]||s||"—")+'</span>';
  const names = {leads:"zapytanie",clients:"klienta",jobs:"zlecenie",payments:"wpłatę"};
  const source = x => x.source==="website"?"Strona WWW":"Ręcznie";
  const find=(type,key)=>state.data[type].find(x=>x.id===key);
  const clientName=key=>find("clients",key)?.name || "—";
  const jobName=key=>find("jobs",key)?.title || "—";
  const paid=job=>state.data.payments.filter(p=>p.job_id===job&&p.status==="received").reduce((n,p)=>n+Number(p.amount_cents),0);
  const blankData=()=>({leads:[],clients:[],jobs:[],payments:[]});
  function feedback(node,message,type=""){node.textContent=message||"";node.className="feedback "+type;}
  function actionButton(action,type,key,text,primary=false){return '<button type="button" class="small-button'+(primary?' action':'')+(action==='delete'?' danger-delete':'')+'" data-action="'+escape(action)+'" data-type="'+escape(type)+'" data-id="'+escape(key)+'">'+escape(text)+'</button>';}
  function makeDemo(){
    const a=id(),b=id(),j=id(),k=id();
    return {leads:[
      {id:id(),name:"Klient demonstracyjny A",email:"klient-a@example.com",phone:"",city:"Powidz",service:"Instalacja elektryczna",notes:"Przykład zapytania ze strony o wycenę instalacji w domu.",status:"new",source:"website",page:"elektryk-powidz.html",fields:[],created_at:now()},
      {id:id(),name:"Klient demonstracyjny B",email:"klient-b@example.com",city:"Słupca",service:"Pomiary elektryczne",notes:"Przykład – omówienie terminu.",status:"contacted",source:"manual",fields:[],created_at:now()}
    ],clients:[
      {id:a,name:"Firma demonstracyjna",email:"firma@example.com",phone:"",city:"Konin",notes:"Dane przykładowe",created_at:now()},
      {id:b,name:"Klient demonstracyjny C",email:"",phone:"",city:"Zagórów",notes:"Dane przykładowe",created_at:now()}
    ],jobs:[
      {id:j,client_id:a,title:"Modernizacja rozdzielnicy",city:"Konin",status:"in_progress",assigned_to:"Ekipa 1",scheduled_date:dateOffset(2),scheduled_time:"09:00",price_cents:850000,notes:"Przykładowe zlecenie",created_at:now()},
      {id:k,client_id:b,title:"Pomiary instalacji",city:"Zagórów",status:"planned",assigned_to:"Adrian",scheduled_date:dateOffset(4),scheduled_time:"11:00",price_cents:80000,notes:"Przykładowe zlecenie",created_at:now()}
    ],payments:[{id:id(),job_id:j,amount_cents:300000,materials_cents:120000,paid_on:dateToday(),method:"Przelew",status:"received",notes:"Przykładowa zaliczka",created_at:now()}]};
  }
  async function demoApi(a,payload){
    if(a==="data")return {data:state.data};
    if(a==="convert"){
      const lead=find("leads",payload.id);if(!lead||lead.status==="converted")throw Error("To zapytanie już przekształcono.");
      const c={id:id(),name:lead.name,email:lead.email||"",phone:lead.phone||"",city:lead.city||"",notes:"Utworzono z zapytania",created_at:now()};
      const j={id:id(),client_id:c.id,title:lead.service||"Nowe zlecenie",city:lead.city||"",status:"planned",assigned_to:"",scheduled_date:null,scheduled_time:null,price_cents:0,notes:lead.notes||"",created_at:now()};
      state.data.clients.unshift(c);state.data.jobs.unshift(j);lead.status="converted";lead.client_id=c.id;lead.job_id=j.id;return {ok:true};
    }
    const items=state.data[payload.type];if(!items)throw Error("Nieznany typ wpisu.");
    if(a==="create"){items.unshift({...payload.values,id:id(),created_at:now(),...(payload.type==="leads"?{source:"manual",fields:[]}: {})});return {ok:true};}
    if(a==="delete"){if(payload.type!=="jobs"||state.data.payments.some(p=>p.job_id===payload.id)||state.data.leads.some(l=>l.job_id===payload.id))throw Error("Nie można usunąć powiązanego zlecenia.");const i=items.findIndex(x=>x.id===payload.id);if(i<0)throw Error("Nie znaleziono wpisu.");items.splice(i,1);return {ok:true};}
    if(a==="update"){const x=items.find(r=>r.id===payload.id);if(!x)throw Error("Nie znaleziono wpisu.");Object.assign(x,payload.values);return {ok:true};}
    throw Error("Niedostępna operacja w demo.");
  }
  async function request(a,payload={}){
    if(state.demo)return demoApi(a,payload);
    const get=a==="session"||a==="data";
    let response;
    try{response=await fetch("/api/crm"+(get?"?action="+a:""),{method:get?"GET":"POST",credentials:"same-origin",cache:"no-store",headers:get?{}:{"Content-Type":"application/json","X-AT-CRM":"1"},...(get?{}:{body:JSON.stringify({action:a,...payload})})});}
    catch{throw Error("Brak połączenia z panelem.");}
    let body;
    try{body=await response.json();}catch{throw Error("Panel nie jest jeszcze połączony z bazą.");}
    if(!response.ok){
      const err=Error(body.message||"Nie udało się wykonać operacji.");err.status=response.status;throw err;
    }
    return body;
  }
  function showLogin(message=""){
    state.demo=false;state.data=blankData();state.editor=null;
    if(el.dialog.open)el.dialog.close();
    el.view.replaceChildren();el.app.hidden=true;el.login.hidden=false;el.form.reset();
    feedback(el.loginError,message,message?"error":"");
  }
  function showApp(demo){
    state.demo=demo;$("#ops-link").hidden=demo;el.login.hidden=true;el.app.hidden=false;
    $("#demo-banner").hidden=!demo;$("#mode-label").textContent=demo?"DEMO":"Połączono";
    $("#mode-label").className="mode-label"+(demo?" demo":"");
    $("#logout").textContent=demo?"Zakończ demo":"Wyloguj";
    navigate("dashboard");
  }
  async function loadData(){
    try{const response=await request("data");state.data=response.data;render();feedback(el.status, "Dane aktualne.", "success");}
    catch(e){if(e.status===401||e.status===403)showLogin("Sesja wygasła albo konto nie ma dostępu. Zaloguj się ponownie.");else feedback(el.status,e.message,"error");}
  }
  el.form.addEventListener("submit",async e=>{
    e.preventDefault();const button=el.form.querySelector("button[type=submit]");button.disabled=true;feedback(el.loginError,"Logowanie…");
    const email=$("#email").value.trim(),password=$("#password").value;
    try{const result=await request("login",{email,password});el.form.reset();if(result.role==="worker"){location.replace("/admin/team.html");return;}showApp(false);await loadData();}
    catch(error){feedback(el.loginError,error.message,"error");}
    finally{button.disabled=false;$("#password").value="";}
  });
  $("#demo-button").addEventListener("click",()=>{state.data=makeDemo();showApp(true);});
  $("#logout").addEventListener("click",async()=>{if(!state.demo){try{await request("logout");}catch{feedback(el.status,"Nie udało się zakończyć sesji. Spróbuj ponownie.","error");return;}}showLogin();});
  $("#refresh").addEventListener("click",()=>{if(state.demo){render();feedback(el.status,"Tryb demonstracyjny — brak połączenia z bazą.");}else loadData();});
  $("#nav").addEventListener("click",e=>{const b=e.target.closest("[data-view]");if(b)navigate(b.dataset.view);});
  function navigate(view){if(!titles[view])return;state.current=view;state.search="";state.filter="";feedback(el.status,"");render();}
  function render(){
    el.title.textContent=titles[state.current];$("#lead-count").textContent=state.data.leads.filter(x=>x.status==="new").length;
    for(const b of document.querySelectorAll("#nav [data-view]")){const active=b.dataset.view===state.current;b.classList.toggle("active",active);if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");}
    if(state.current==="dashboard")renderDashboard();
    else if(state.current==="calendar")renderCalendar();
    else renderList(state.current);
  }
  function metric(label,value,sub,accent=false){return '<article class="metric'+(accent?' accent':'')+'"><div class="label">'+escape(label)+'</div><div class="value">'+escape(value)+'</div><div class="sub">'+escape(sub)+'</div></article>';}
  function empty(s){return '<div class="empty">'+escape(s)+'</div>';}
  function listLine(title,detail,right){return '<div class="activity-row"><div><strong>'+escape(title)+'</strong><small>'+escape(detail)+'</small></div>'+right+'</div>';}
  function upcomingJobs(){return state.data.jobs.filter(x=>!x.archived_at&&x.scheduled_date&&x.status!=="cancelled"&&x.status!=="done").sort((a,b)=>(a.scheduled_date+(a.scheduled_time||"")).localeCompare(b.scheduled_date+(b.scheduled_time||"")));}
  function renderDashboard(){
    const d=state.data,active=d.jobs.filter(j=>!j.archived_at&&["planned","in_progress"].includes(j.status)),count=d.leads.filter(x=>x.status==="new").length;
    const sum=d.payments.filter(p=>p.status==="received").reduce((n,p)=>n+Number(p.amount_cents),0);
    const remaining=d.jobs.filter(j=>j.status!=="cancelled").reduce((n,j)=>n+Math.max(0,Number(j.price_cents)-paid(j.id)),0);
    const upcoming=upcomingJobs().filter(x=>x.scheduled_date>=dateToday()).slice(0,5);
    el.view.innerHTML='<div class="metrics">'+metric("Nowe zapytania",count,"Do obsługi",true)+metric("Aktywne zlecenia",active.length,"Planowane i w realizacji")+metric("Wpłaty",money(sum),"Zarejestrowane wpłaty")+metric("Pozostało do rozliczenia",money(remaining),"Zlecenia nieanulowane")+'</div><div class="dashboard-grid"><section class="panel"><div class="panel-heading"><h2>Ostatnie zapytania</h2><button class="text-button" data-go="leads">Wszystkie →</button></div>'+(d.leads.slice(0,5).map(x=>listLine(x.name,(x.service||"Zapytanie")+" · "+(x.city||"Bez miejscowości"),actionButton("edit","leads",x.id,labels[x.status]||"Otwórz"))).join("")||empty("Brak zapytań."))+'</section><section class="panel"><div class="panel-heading"><h2>Nadchodzące terminy</h2><button class="text-button" data-go="calendar">Kalendarz →</button></div>'+(upcoming.map(x=>listLine(x.title,date(x.scheduled_date)+" · "+time(x.scheduled_time)+" · "+clientName(x.client_id),actionButton("edit","jobs",x.id,"Otwórz"))).join("")||empty("Nie ma zaplanowanych terminów."))+'</section></div><p class="note">Podsumowanie dotyczy widocznych rekordów — maksymalnie 500 w każdej kategorii.</p>';
  }
  const headers={leads:["Klient / kontakt","Usługa / źródło","Miejscowość","Status","Data","Akcje"],clients:["Klient","Kontakt","Miejscowość","Zlecenia","Akcje"],jobs:["Zlecenie / klient","Termin","Odpowiedzialny","Wartość / pozostało","Status","Akcje"],payments:["Zlecenie","Wpłata / podział","Data","Metoda","Status","Akcje"]};
  function renderList(type){
    const statusOptions=type==="leads"?leadStatuses:type==="jobs"?[...jobStatuses,"archived"]:type==="payments"?payStatuses:[];
    el.view.innerHTML='<section class="panel"><div class="list-toolbar"><h2>'+titles[type]+'</h2><div class="list-actions"><input type="search" id="search" placeholder="Szukaj…" aria-label="Szukaj" value="'+escape(state.search)+'">'+(statusOptions.length?'<select id="filter" aria-label="Filtr statusu"><option value="">'+(type==='jobs'?'Wszystkie aktywne':'Wszystkie statusy')+'</option>'+statusOptions.map(x=>'<option value="'+x+'"'+(state.filter===x?' selected':'')+'>'+(x==='archived'?'Archiwum':labels[x])+'</option>').join("")+'</select>':'')+'<button class="primary" data-action="create" data-type="'+type+'">+ Dodaj '+names[type]+'</button></div></div><div class="table-wrap"><table class="table"><thead><tr>'+headers[type].map(x=>'<th scope="col">'+x+'</th>').join("")+'</tr></thead><tbody id="rows"></tbody></table></div><p class="note" id="results"></p></section>';
    $("#search").addEventListener("input",e=>{state.search=e.target.value;renderRows(type);});
    $("#filter")?.addEventListener("change",e=>{state.filter=e.target.value;renderRows(type);});
    renderRows(type);
  }
  function renderRows(type){
    const search=state.search.trim().toLocaleLowerCase("pl");
    const rows=state.data[type].filter(x=>(type==="jobs"?(state.filter==="archived"?!!x.archived_at:!x.archived_at&&(!state.filter||x.status===state.filter)):(!state.filter||x.status===state.filter))&&(!search||[x.name,x.email,x.phone,x.city,x.service,x.title,x.notes,x.assigned_to,x.method,clientName(x.client_id),jobName(x.job_id)].filter(Boolean).join(" ").toLocaleLowerCase("pl").includes(search)));
    const td=s=>"<td>"+s+"</td>",cell=s=>td(escape(s||"—")),strong=(s,sub)=>"<strong>"+escape(s||"—")+"</strong>"+(sub?"<small>"+escape(sub)+"</small>":"");
    $("#rows").innerHTML=rows.map(x=>{
      let cols;
      if(type==="leads")cols=[td(strong(x.name,[x.email,x.phone].filter(Boolean).join(" · "))),td(strong(x.service,source(x))),cell(x.city),td(badge(x.status)),cell(date(x.created_at)),td(actionButton("edit",type,x.id,"Otwórz")+(["new","contacted"].includes(x.status)?actionButton("convert",type,x.id,"Utwórz zlecenie",true):""))];
      if(type==="clients")cols=[td(strong(x.name,x.notes)),td(strong(x.email,x.phone)),cell(x.city),cell(String(state.data.jobs.filter(j=>j.client_id===x.id).length)),td(actionButton("edit",type,x.id,"Edytuj"))];
      if(type==="jobs")cols=[td(strong(x.title,clientName(x.client_id))),td(strong(date(x.scheduled_date),time(x.scheduled_time))),cell(x.assigned_to),td(strong(money(x.price_cents),"Do zapłaty: "+money(Math.max(0,Number(x.price_cents)-paid(x.id))))),td(x.archived_at?'<span class="badge">Archiwum</span>':badge(x.status)),td('<a class="small-button" href="/mobile/admin/photos.html?desktop=1&amp;job='+encodeURIComponent(x.id)+'">Zdjęcia</a>'+(state.demo?'':'<a class="small-button" href="/admin/protocols.html?job='+encodeURIComponent(x.id)+'">Protokół</a>')+actionButton("edit",type,x.id,"Edytuj")+actionButton("add-payment",type,x.id,"Wpłata",true)+actionButton("delete",type,x.id,"Usuń"))];
      if(type==="payments")cols=[cell(jobName(x.job_id)),td(strong(money(x.amount_cents),"Towar: "+money(x.materials_cents||0))+"<small>Firma: "+escape(money(Number(x.amount_cents)-Number(x.materials_cents||0)))+"</small>"),cell(date(x.paid_on)),cell(x.method),td(badge(x.status)),td(actionButton("edit",type,x.id,"Edytuj"))];
      return "<tr>"+cols.join("")+"</tr>";
    }).join("")||'<tr><td colspan="'+headers[type].length+'"><div class="empty">Brak pasujących wpisów.</div></td></tr>';
    $("#results").textContent=rows.length+" / "+state.data[type].length+" wpisów";
  }
  function renderCalendar(){
    const jobs=upcomingJobs(),groups={};for(const j of jobs)(groups[j.scheduled_date]??=[]).push(j);
    el.view.innerHTML='<section class="panel"><div class="panel-heading"><h2>Zaplanowane zlecenia</h2><button class="primary" data-action="create" data-type="jobs">+ Dodaj termin</button></div>'+Object.entries(groups).map(([d,items])=>'<div class="schedule-group"><h3>'+escape(date(d))+(d<dateToday()?" · termin minął":"")+'</h3>'+items.map(x=>'<div class="schedule-row"><div class="time">'+escape(time(x.scheduled_time))+'</div><div><strong>'+escape(x.title)+'</strong><small>'+escape(clientName(x.client_id)+" · "+(x.city||"—")+" · "+(x.assigned_to||"Nieprzypisane"))+'</small></div><div>'+actionButton("edit","jobs",x.id,"Zmień")+actionButton("delete","jobs",x.id,"Usuń")+'</div></div>').join("")+'</div>').join("")+(!jobs.length?empty("Brak zaplanowanych zleceń."):"")+'</section>';
  }
  el.view.addEventListener("click",async e=>{
    const go=e.target.closest("[data-go]");if(go){navigate(go.dataset.go);return;}
    const b=e.target.closest("[data-action]");if(!b)return;
    const {action,type,id:recordId}=b.dataset;
    if(action==="delete"){
      const rec=find(type,recordId);if(!rec||state.busy||!confirm('Usunąć zlecenie „'+rec.title+'” i wszystkie jego przydziały? Nie można cofnąć tej operacji.'))return;
      state.busy=true;b.disabled=true;try{await request("delete",{type,id:recordId});await loadData();feedback(el.status,"Usunięto zlecenie.","success");}catch(err){feedback(el.status,err.message,"error");}finally{state.busy=false;b.disabled=false;}return;
    }
    if(action==="create")openEditor(type);
    if(action==="edit")openEditor(type,find(type,recordId));
    if(action==="add-payment")openEditor("payments",null,{job_id:recordId});
    if(action==="convert")openConvert(find("leads",recordId));
  });
  const input=(key,label,type="text",opts={})=>({key,label,type,...opts});
  function fields(type,record){
    const leadFields=[input("name","Imię lub firma","text",{required:true,max:180}),input("email","E-mail","email",{max:254}),input("phone","Telefon","tel",{max:60}),input("city","Miejscowość","text",{max:160}),input("service","Usługa","text",{max:180,required:true}),input("status","Status","select",{options:leadStatuses.filter(x=>x!=="converted"||record?.status==="converted").map(v=>[v,labels[v]]),required:true}),input("notes","Notatki","textarea",{max:3000,wide:true})];
    if(type==="leads")return leadFields;
    if(type==="clients")return [input("name","Imię lub firma","text",{required:true,max:180}),input("email","E-mail","email",{max:254}),input("phone","Telefon","tel",{max:60}),input("city","Miejscowość","text",{max:160}),input("notes","Notatki","textarea",{max:3000,wide:true})];
    if(type==="jobs")return [input("client_id","Klient","select",{options:state.data.clients.map(x=>[x.id,x.name]),required:true,wide:true}),input("title","Nazwa zlecenia","text",{required:true,max:180,wide:true}),input("city","Miejscowość","text",{max:160}),input("status","Status","select",{options:jobStatuses.map(v=>[v,labels[v]]),required:true}),input("assigned_to","Przypisana osoba / ekipa","text",{max:160}),input("price_cents","Wartość zlecenia (zł)","money",{required:true}),input("scheduled_date","Data terminu","date"),input("scheduled_time","Godzina","time"),input("notes","Zakres i notatki","textarea",{max:3000,wide:true})];
    return [input("job_id","Zlecenie","select",{options:state.data.jobs.map(x=>[x.id,x.title+" · "+clientName(x.client_id)]),required:true,wide:true}),input("amount_cents","Kwota (zł)","money",{required:true,positive:true}),input("materials_cents","Z wpłaty na towar w hurtowni (zł)","money"),input("paid_on","Data wpłaty","date",{required:true}),input("method","Metoda","select",{options:[["Przelew","Przelew"],["Gotówka","Gotówka"],["Inna","Inna"]],required:true}),input("status","Status","select",{options:payStatuses.map(v=>[v,labels[v]]),required:true}),input("notes","Opis wpłaty","textarea",{max:3000,wide:true})];
  }
  function formField(f,value){
    const v=f.type==="money"?(Number(value||0)/100).toFixed(2):f.type==="time"?String(value??"").slice(0,5):String(value??"");
    const attrs=' id="field-'+f.key+'" name="'+f.key+'"'+(f.required?' required':'')+(f.max?' maxlength="'+f.max+'"':'');
    let control;
    if(f.type==="select")control='<select'+attrs+'><option value="">Wybierz…</option>'+f.options.map(([k,label])=>'<option value="'+escape(k)+'"'+(String(k)===v?' selected':'')+'>'+escape(label)+'</option>').join("")+'</select>';
    else if(f.type==="textarea")control='<textarea'+attrs+'>'+escape(v)+'</textarea>';
    else if(f.type==="money")control='<input'+attrs+' type="number" step="0.01" min="'+(f.positive?"0.01":"0")+'" max="10000000" value="'+escape(v)+'">';
    else control='<input'+attrs+' type="'+f.type+'" value="'+escape(v)+'">';
    return '<div class="field'+(f.wide?' wide':'')+'"><label for="field-'+f.key+'">'+escape(f.label)+'</label>'+control+'</div>';
  }
  const defaults={leads:{status:"new"},clients:{},jobs:{status:"planned",price_cents:0},payments:{paid_on:dateToday(),method:"Przelew",status:"received",amount_cents:0}};
  function openEditor(type,record=null,extra={}){
    if(!names[type]||record===undefined)return;
    if(type==="jobs"&&!state.data.clients.length){feedback(el.status,"Najpierw dodaj klienta.","error");navigate("clients");openEditor("clients");return;}
    if(type==="payments"&&!state.data.jobs.length){feedback(el.status,"Najpierw utwórz zlecenie.","error");navigate("jobs");return;}
    const fs=fields(type,record),values={...defaults[type],...(record||{}),...extra};
    state.editor={type,record,fs,action:record?"update":"create"};
    $("#editor-title").textContent=(record?"Edytuj ":"Dodaj ")+names[type];
    el.fields.innerHTML=fs.map(f=>formField(f,values[f.key])).join("");
    if(type==="payments"){
      const preview=document.createElement("div");preview.className="field wide";
      preview.innerHTML='<label>Część dla firmy (przed innymi kosztami)</label><strong id="allocation-preview"></strong>';
      el.fields.append(preview);
      const refresh=()=>{const amount=Math.round(Number($("#field-amount_cents").value||0)*100),materials=Math.round(Number($("#field-materials_cents").value||0)*100);$("#allocation-preview").textContent=materials>amount?"Towar przekracza wpłatę":money(amount-materials);};
      $("#field-amount_cents").addEventListener("input",refresh);$("#field-materials_cents").addEventListener("input",refresh);refresh();
    }
    if(type==="leads"&&record?.source==="website"){
      const raw=Array.isArray(record.fields)?record.fields.map(x=>Array.isArray(x)?x.join(": "):"").filter(Boolean).join("\n"):"";
      const location=record.page?"Źródło: "+record.page+"\n":"";
      el.fields.insertAdjacentHTML("beforeend",'<div class="field wide"><label>Oryginalne zgłoszenie ze strony</label><div class="details">'+escape(location+raw)+'</div></div>');
    }
    feedback(el.editorError,"");el.save.textContent="Zapisz";el.save.disabled=false;el.dialog.showModal();
  }
  function openConvert(lead){if(!lead)return;state.editor={action:"convert",record:lead};$("#editor-title").textContent="Utwórz klienta i zlecenie";el.fields.innerHTML='<div class="field wide"><p>Zapytanie: <strong>'+escape(lead.name)+'</strong><br>'+escape(lead.service||"")+'</p><p class="muted">Powstanie nowy klient i nowe zlecenie w statusie Planowane. Uzupełnisz termin, cenę i ekipę w zleceniu.</p></div>';feedback(el.editorError,"");el.save.textContent="Utwórz";el.dialog.showModal();}
  $("#close-editor").addEventListener("click",()=>el.dialog.close());$("#cancel-editor").addEventListener("click",()=>el.dialog.close());
  el.dialog.addEventListener("close",()=>{state.editor=null;el.fields.replaceChildren();});
  el.editForm.addEventListener("submit",async e=>{
    e.preventDefault();const editor=state.editor;if(!editor||state.busy)return;state.busy=true;el.save.disabled=true;
    try{
      if(editor.action==="convert"){await request("convert",{id:editor.record.id});}
      else {
        const fd=new FormData(el.editForm),values={};
        for(const f of editor.fs){const raw=String(fd.get(f.key)||"").trim();values[f.key]=f.type==="money"?Math.round(Number(raw)*100):(["date","time"].includes(f.type)&&!raw?null:raw);}
        if(editor.type==="payments"&&values.materials_cents>values.amount_cents)throw Error("Kwota na towar nie może przekraczać wpłaty.");await request(editor.action,{type:editor.type,id:editor.record?.id,values});
      }
      el.dialog.close();if(state.demo){render();feedback(el.status,"Zapisano w trybie demo.","success");}else await loadData();
    }catch(error){if(error.status===401||error.status===403){showLogin("Sesja wygasła. Zaloguj się ponownie.");}else feedback(el.editorError,error.message,"error");}
    finally{state.busy=false;el.save.disabled=false;}
  });
  if("serviceWorker" in navigator)navigator.serviceWorker.register("/admin/sw.js",{scope:"/admin/"}).catch(()=>{});
  request("session").then(r=>{if(r.authenticated){if(r.role==="worker"){location.replace("/admin/team.html");return;}showApp(false);loadData();}else if(!r.configured){$("#login-description").textContent="Panel nie jest jeszcze połączony z bazą danych. Dostępny jest podgląd demonstracyjny.";} }).catch(()=>{ $("#login-description").textContent="Panel wymaga połączenia z bazą. Możesz zobaczyć wersję demonstracyjną."; });
})();

