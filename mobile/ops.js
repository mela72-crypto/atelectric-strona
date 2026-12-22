'use strict';
(()=>{
const $=s=>document.querySelector(s),root=$('#content'),modal=$('#modal'),expected=document.body.dataset.role,params=new URLSearchParams(location.search);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});
const date=d=>d?new Date(d+'T12:00:00Z').toLocaleDateString('pl-PL',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Warsaw'}):'—';
const money=n=>new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(n/100);
const num=n=>new Intl.NumberFormat('pl-PL',{maximumFractionDigits:2}).format(n);
const km=n=>num(n/10)+' km';
const vehicles={jumper:'Citroën Jumper',transporter:'Volkswagen Transporter',mercedes_lift:'Mercedes – podnośnik',own:'Auto własne',excavator:'Koparka',none:'Nie prowadzę pojazdu'};
const types={offers:'Zlecenia do przyjęcia',availability:'Dostępność',mileage:'Kilometry i sprzęt',fuel:'Tankowania'};
const initDate=/^\d{4}-\d{2}-\d{2}$/.test(params.get('date')||'')?params.get('date'):today();
let period=initDate.slice(0,7),tab=Object.hasOwn(types,params.get('tab'))?params.get('tab'):'availability',data=null,role=null,staffId=null,editState=null,filterStaff='',filterVehicle='',loading=false,busy=false;
const staffName=id=>data.staff.find(s=>s.id===id)?.name||(id?'Pracownik':'Administrator / firma');
const assignName=id=>data.assignments.find(a=>a.id===id)?.title||(id?'Przydzielone zlecenie':'Inny przejazd / praca');
const own=()=>role==='worker';
const dateDefault=()=>period===today().slice(0,7)?today():period+'-01';
const button=(txt,act,id='',cls='')=>`<button type="button" class="${cls}" data-action="${esc(act)}" data-id="${esc(id)}">${esc(txt)}</button>`;
const option=(v,t,selected)=>`<option value="${esc(v)}" ${String(v)===String(selected)?'selected':''}>${esc(t)}</option>`;
const select=(key,label,value,options,required=true)=>`<label class="field"><span>${esc(label)}</span><select name="${key}" id="f-${key}" ${required?'required':''}>${options.map(([v,t])=>option(v,t,value)).join('')}</select></label>`;
const input=(key,label,value='',type='text',attrs='')=>`<label class="field"><span>${esc(label)}</span><input id="f-${key}" name="${key}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
const notes=v=>`<label class="field"><span>Uwagi / cel przejazdu</span><textarea name="notes" maxlength="500">${esc(v||'')}</textarea></label>`;
const check=(key,label,value)=>`<label><input type="checkbox" name="${key}" ${value?'checked':''}>${esc(label)}</label>`;
const metric=(label,value)=>`<div class="card"><span class="label">${esc(label)}</span><div class="amount">${esc(value)}</div></div>`;
const empty=s=>`<div class="card ops-empty">${esc(s)}</div>`;
const title=(label,action)=>`<div class="toolbar ops-subhead"><h2>${esc(label)}</h2>${action||''}</div>`;
const sum=(list,key)=>list.reduce((n,x)=>n+Number(x[key]||0),0);
function message(s,error=false){$('#status').textContent=s;$('#status').className=error?'error':'muted';}
async function raw(action,body){const get=body===undefined;let r=await fetch('/api/crm'+(get?'?action='+action+'&period='+encodeURIComponent(period):''),{method:get?'GET':'POST',cache:'no-store',credentials:'same-origin',headers:get?{}:{'content-type':'application/json','x-at-crm':'1'},...(get?{}:{body:JSON.stringify({action,...body})})});let b={};try{b=await r.json()}catch{}if(!r.ok)throw Object.assign(Error(b.message||'Nie udało się połączyć z systemem.'),{status:r.status});return b;}
async function api(action,body){try{return await raw(action,body)}catch(e){if(e.status!==401)throw e;await raw('mobile-refresh',{});return raw(action,body);}}
async function load(){if(loading)return;loading=true;$('#period').disabled=true;message('Pobieranie ewidencji…');try{const r=await api('ops-data');if(r.role!==expected)throw Object.assign(Error('Wróć do właściwej aplikacji i zaloguj się.'),{status:403});role=r.role;staffId=r.staff_id;data=r.data;$('#nav').hidden=false;$('#month-field').hidden=false;$('#subtitle').textContent=own()?'Twoje deklaracje i przejazdy':'Ewidencja pracowników i pojazdów';render();message('Dane aktualne.');}catch(e){data=null;root.innerHTML=empty('Nie udało się pobrać danych.');if(e.status===401||e.status===403){$('#nav').hidden=true;$('#month-field').hidden=true;}message(e.message,true);}finally{loading=false;$('#period').disabled=false;}}
function controls(){return own()?'':`<div class="ops-filter">${select('filter-staff','Pracownik',filterStaff,[['','Wszyscy'],...data.staff.map(s=>[s.id,s.name]),...(tab==='fuel'?[['company','Administrator / firma']]:[])],false)}${tab==='availability'?'':select('filter-vehicle','Pojazd / sprzęt',filterVehicle,[['','Wszystkie'],...Object.entries(vehicles).filter(([k])=>tab==='fuel'?k!=='none':k!=='excavator')],false)}</div>`;}
function rows(){return (data[tab]||[]).filter(x=>(!filterStaff||(filterStaff==='company'?x.staff_id==null:x.staff_id===filterStaff))&&(!filterVehicle||tab==='availability'||x.vehicle===filterVehicle));}
const drivingRecord=x=>(data.drives||[]).find(d=>d.mileage_id===x.id);
const actions=x=>tab==='mileage'&&drivingRecord(x)?'<small>Wyliczone z licznika · zapis chroniony</small>':`<div class="ops-card-actions">${button('Edytuj','edit',x.id)}${button('Usuń','delete',x.id,'danger')}</div>`;
function card(x,headline,value,detail){return `<article class="card"><div class="row ops-card-header"><div><h3>${esc(headline)}</h3><small>${esc(date(x.entry_date))}${own()?'':' · '+esc(staffName(x.staff_id))}</small></div><span class="ops-value">${esc(value)}</span></div>${detail.map(d=>`<small>${esc(d)}</small>`).join('')}${x.notes?`<p>${esc(x.notes)}</p>`:''}${actions(x)}</article>`;}
function table(label,items,columns){return items.length?`<section class="card"><h3>${esc(label)}</h3><table class="ops-table"><thead><tr>${columns.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${items.map(row=>`<tr>${row.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></section>`:'';}
function group(list,key,format){return [...new Set(list.map(key))].map(k=>format(k,list.filter(x=>key(x)===k)));}
function render(){if(!data)return;$('#month-field').hidden=own()&&tab==='offers';$('#nav').querySelectorAll('button').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);b.setAttribute('aria-pressed',String(b.dataset.tab===tab));});let xs=rows(),html='';
 if(tab==='offers'){
  const offers=data.offers||[],responses=data.responses||[];
  html=`<section class="card hero"><h2>${own()?'Zgłoś się do roboty':'Zgłoszenia do nowych zleceń'}</h2><p class="muted">${own()?'Zaznacz, czy możesz przyjąć zlecenie. Administrator potwierdzi przydział.':'Nowe planowane zlecenia z konkretnym terminem są automatycznie publikowane dla ekipy. Wybierz osoby po zgłoszeniu i przydziel je w kalendarzu.'}</p></section>`;
  html+=offers.map(o=>{const rs=responses.filter(r=>r.offer_id===o.id&&r.revision===o.revision),r=rs.find(r=>r.staff_id===staffId),yes=rs.filter(r=>r.response==='available'),no=rs.filter(r=>r.response==='unavailable'),active=o.is_open&&(o.scheduled_date>today()||(o.scheduled_date===today()&&o.scheduled_time.slice(0,5)>new Date().toLocaleTimeString('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'})));return `<article class="card"><div class="row ops-card-header"><h3>${esc(o.title)}</h3><span class="status ${active?'good':''}">${active?'Otwarte':'Zamknięte / termin minął'}</span></div><p>${esc(date(o.scheduled_date))} · ${esc(o.scheduled_time.slice(0,5))} · ${esc(o.city||'Miejsce do ustalenia')}</p>${own()?`${r?`<p class="offer-response">${r.response==='available'?'Zgłoszono chęć przyjęcia':'Zgłoszono niedostępność'}</p>`:''}${active?`<div class="actions offer-actions">${button('Mogę przyjąć','respond-yes',o.id,'primary')}${button('Nie mogę','respond-no',o.id)}</div>`:''}`:`<div class="grid">${metric('Chętni',String(yes.length))}${metric('Nie mogą',String(no.length))}</div><p><strong>Chętni:</strong> ${esc(yes.map(r=>staffName(r.staff_id)).join(', ')||'Nikt jeszcze')}</p><p><strong>Niedostępni:</strong> ${esc(no.map(r=>staffName(r.staff_id)).join(', ')||'Brak')}</p>${active?button('Zamknij zgłoszenia','close-offer',o.id,'danger'):''}`}</article>`;}).join('')||empty(own()?'Brak nowych zleceń do przyjęcia.':'Brak nowych zleceń w tym miesiącu.');
 }else if(tab==='availability'){
  const future=xs.filter(x=>x.entry_date>=today()),availableRows=xs.filter(x=>x.available!==false);html=`<section class="card hero"><h2>${own()?'Kiedy możesz przyjąć robotę?':'Kto może przyjąć zlecenie?'}</h2><p class="muted">Deklaracja dostępności nie jest przydzieleniem pracy. Brak deklaracji oznacza brak informacji, nie niedostępność.</p>${button(own()?'+ Jestem dostępny':'+ Dodaj dostępność','new','','primary')}</section>${controls()}<div class="grid">${metric('Nadchodzące deklaracje',String(future.length))}${metric(own()?'Dni dostępne w miesiącu':'Dostępni pracownicy w miesiącu',String(new Set(availableRows.map(x=>own()?x.entry_date:x.staff_id)).size))}</div>${title('Deklaracje w miesiącu')}`;
  xs=[...xs].sort((a,b)=>a.entry_date.localeCompare(b.entry_date)||staffName(a.staff_id).localeCompare(staffName(b.staff_id)));
  html+=xs.map(x=>{const assigned=data.assignments.filter(a=>a.staff_id===x.staff_id&&a.work_date===x.entry_date&&a.status==='planned');return card(x,own()?(x.available===false?'Nie mogę przyjąć zlecenia':'Mogę przyjąć zlecenie'):staffName(x.staff_id),x.available===false?'Niedostępny':x.start_time?x.start_time.slice(0,5)+'–'+x.end_time.slice(0,5):'Cały dzień',assigned.length?['Już zaplanowane: '+assigned.map(a=>a.start_time.slice(0,5)+' '+a.title).join(', ')]:['Brak przydziałów tego dnia w systemie']);}).join('')||empty('Brak deklaracji w wybranym miesiącu.');
 }else if(tab==='mileage'){
  html=`<section class="card hero"><h2>Przejazdy i sprzęt</h2><p class="muted">Kierowca obowiązkowo zapisuje START i STOP jazdy przed START pracy. Pasażer nie dubluje kilometrów. Wpisuj stany licznika wyłącznie na postoju.</p>${button('+ Zapisz przejazd / sprzęt','new','','primary')}</section>${controls()}<div class="grid">${metric('Kilometry',km(sum(xs,'km_tenths')))}${metric('Przejazdy',String(xs.filter(x=>x.vehicle!=='none').length))}${metric('Wpisy ze sprzętem',String(xs.filter(x=>x.lift||x.excavator).length))}</div>`;
  const openDrives=(data.drives||[]).filter(d=>!d.ended_at);
  html=`<section class="card hero drive-live"><h2>${own()?'Jazda – stan licznika':'Jazdy w toku'}</h2>${openDrives.map(d=>`<div class="card"><h3>${esc(vehicles[d.vehicle])}${own()?'':' · '+esc(staffName(d.staff_id))}</h3><p class="drive-readings">START: ${esc(num(d.odometer_start))} km</p><small>${esc(new Date(d.started_at).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw'}))} · ${esc(assignName(d.assignment_id))}</small>${own()?button('Zakończ jazdę','end-drive',d.id,'primary wide'):''}</div>`).join('')||'<p class="muted">Brak rozpoczętej jazdy.</p>'}${own()&&!openDrives.length?button('Rozpocznij jazdę','start-drive','','primary wide'):''}<small>Przed wyjazdem (na postoju) zapisz START, a po dotarciu STOP. System policzy różnicę. Nie wpisuj tej samej jazdy ręcznie.</small></section>`+html;
  if(!own())html+=table('Kilometry według kierowcy' ,group(xs.filter(x=>x.vehicle!=='none'),x=>x.staff_id,(k,ys)=>[staffName(k),km(sum(ys,'km_tenths'))]),['Kierowca','Dystans']);
  html+=table('Kilometry według pojazdu',group(xs.filter(x=>x.vehicle!=='none'),x=>x.vehicle,(k,ys)=>[vehicles[k],km(sum(ys,'km_tenths'))]),['Pojazd','Dystans']);
  html+=title('Historia przejazdów i sprzętu')+(xs.map(x=>card(x,vehicles[x.vehicle],x.vehicle==='none'?'Sprzęt':km(x.km_tenths),[assignName(x.assignment_id),...(drivingRecord(x)?['Licznik: '+num(drivingRecord(x).odometer_start)+' → '+num(drivingRecord(x).odometer_end)+' km']:[]),[x.lift?'Podnośnik':'',x.excavator?'Koparka':''].filter(Boolean).join(' · ')||'Bez dodatkowego sprzętu'])).join('')||empty('Brak wpisów w tym miesiącu.'));
 }else{
  html=`<section class="card hero"><h2>Koszty tankowania</h2><p class="muted">Zapisz datę, pojazd i kwotę z paragonu. Litry i stan licznika są opcjonalne. Tankowania nie zmieniają wynagrodzeń.</p>${button('+ Dodaj tankowanie','new','','primary')}</section>${controls()}<div class="grid">${metric('Koszt paliwa',money(sum(xs,'amount_cents')))}${metric('Zapisane litry',num(sum(xs,'liters_hundredths')/100)+' l')}${metric('Tankowania',String(xs.length))}</div>`;
  html+=table('Koszty według pojazdu',group(xs,x=>x.vehicle,(k,ys)=>[vehicles[k],money(sum(ys,'amount_cents'))]),['Pojazd','Koszt']);
  html+=title('Historia tankowań')+(xs.map(x=>card(x,vehicles[x.vehicle],money(x.amount_cents),[x.liters_hundredths!=null?num(x.liters_hundredths/100)+' l':'Brak danych o litrach',x.odometer_km!=null?'Licznik: '+num(x.odometer_km)+' km':''].filter(Boolean))).join('')||empty('Brak tankowań w tym miesiącu.'));
 }
 root.innerHTML=html;const sf=$('#f-filter-staff'),vf=$('#f-filter-vehicle');if(sf)sf.onchange=()=>{filterStaff=sf.value;render();};if(vf)vf.onchange=()=>{filterVehicle=vf.value;render();};
}
function openEditor(id=null,prefill=null){if(!data||busy)return;const x=data[tab].find(r=>r.id===id)||{},d=x.entry_date||prefill?.date||dateDefault();editState={id,type:tab};$('#modal-title').textContent=(id?'Edytuj: ':'Dodaj: ')+types[tab];let html='';
 if(!own())html+=select('staff_id',tab==='fuel'?'Kto tankował':'Pracownik',x.staff_id||prefill?.staff_id||'',[['',tab==='fuel'?'Administrator / firma':'Wybierz…'],...data.staff.filter(s=>s.active||s.id===x.staff_id).map(s=>[s.id,s.name])],tab!=='fuel');
 html+=input('entry_date','Data',d,'date','required min="2000-01-01" max="'+(tab==='availability'?'2100-12-31':today())+'"');
 if(tab==='availability'){html+=select('available','Czy możesz przyjąć pracę?',x.available===false?'no':'yes',[['yes','Mogę'],['no','Nie mogę']])+ '<p class="muted">Zostaw obie godziny puste, jeśli jesteś dostępny cały dzień.</p><div class="split">'+input('start_time','Od',x.start_time?.slice(0,5)||'','time')+input('end_time','Do',x.end_time?.slice(0,5)||'','time')+'</div>';}
 if(tab==='mileage'){
  html+=select('assignment_id','Zlecenie',x.assignment_id||prefill?.assignment_id||'',[['','Inny przejazd / praca'],...data.assignments.filter(a=>own()||a.staff_id===(x.staff_id||prefill?.staff_id)).map(a=>[a.id,date(a.work_date)+' · '+a.title])],false);
  html+=select('vehicle','Czym kierowałeś?',x.vehicle||'',[['','Wybierz…'],...Object.entries(vehicles).filter(([k])=>k!=='excavator')])+input('kilometers','Przejechane kilometry',x.km_tenths!=null?x.km_tenths/10:'','number','required min="0" max="2000" step="0.1" inputmode="decimal"')+'<div class="ops-checks"><span class="label">Sprzęt używany na robocie</span>'+check('lift','Podnośnik',x.lift)+check('excavator','Koparka',x.excavator)+'</div>';
 }
 if(tab==='fuel')html+=select('vehicle','Tankowany pojazd / sprzęt',x.vehicle||'',[['','Wybierz…'],...Object.entries(vehicles).filter(([k])=>k!=='none')])+input('amount','Kwota (zł)',x.amount_cents!=null?(x.amount_cents/100).toFixed(2):'','number','required min="0.01" max="100000" step="0.01"')+input('liters','Litry (opcjonalnie)',x.liters_hundredths!=null?x.liters_hundredths/100:'','number','min="0.01" max="1000" step="0.01"')+input('odometer_km','Stan licznika km (opcjonalnie)',x.odometer_km??'','number','min="0" max="9999999" step="1"');
 html+=notes(x.notes);$('#fields').innerHTML=html;$('#form-error').textContent='';
 if(tab==='availability'){const v=$('#f-available'),s=$('#f-start_time'),e=$('#f-end_time');const toggle=()=>{s.disabled=e.disabled=v.value==='no';};v.onchange=toggle;toggle();}
 if(tab==='mileage'){
  const v=$('#f-vehicle'),k=$('#f-kilometers'),s=$('#f-staff_id'),a=$('#f-assignment_id');
  const toggle=()=>{k.disabled=v.value==='none';if(k.disabled)k.value='0';};v.onchange=toggle;toggle();
  if(s)s.onchange=()=>{a.innerHTML=option('','Inny przejazd / praca','')+data.assignments.filter(z=>z.staff_id===s.value).map(z=>option(z.id,date(z.work_date)+' · '+z.title,'')).join('');};
  // Keep the existing relation when changing the date within the form; the
  // record's chosen assignment stays visible even if it is from another month.
  if(x.assignment_id&&!data.assignments.some(z=>z.id===x.assignment_id)){a.innerHTML+=option(x.assignment_id,'Dotychczasowe zlecenie',x.assignment_id);}
 }
 modal.showModal();
}
function driveEditor(isEnd,prefill=null){
 if(!own()||busy)return;const d=(data.drives||[]).find(d=>!d.ended_at);if(isEnd&&!d||!isEnd&&d)return;
 editState={type:isEnd?'drive-end':'drive-start',id:null};
 $('#modal-title').textContent=isEnd?'Zakończ jazdę':'Rozpocznij jazdę';
 $('#fields').innerHTML=isEnd?`<p class="drive-readings">Stan startowy: ${esc(num(d.odometer_start))} km</p>${input('odometer','Stan końcowy licznika (km)','','number','required min="'+d.odometer_start+'" max="9999999" step="1" inputmode="numeric"')}`:
 select('assignment_id','Zlecenie',prefill?.assignment_id||'',[['','Inna trasa'],...data.assignments.filter(a=>a.status==='planned').map(a=>[a.id,date(a.work_date)+' · '+a.title])],false)+select('vehicle','Pojazd kierowcy',prefill?.vehicle||'',[['','Wybierz…'],...Object.entries(vehicles).filter(([k])=>k!=='none'&&k!=='excavator')])+input('odometer','Stan początkowy licznika (km)','','number','required min="0" max="9999999" step="1" inputmode="numeric"')+notes('');
 $('#form-error').textContent='';modal.showModal();
}
$('#close').onclick=()=>modal.close();
$('#form').onsubmit=async e=>{e.preventDefault();if(!editState||busy)return;busy=true;const b=e.target.querySelector('[type=submit]');b.disabled=true;const f=new FormData(e.target),v=Object.fromEntries(f),{id,type}=editState;let values={staff_id:v.staff_id||null,entry_date:v.entry_date,notes:v.notes};
 try{
  if(type==='drive-start'||type==='drive-end'){
   await api('ops-drive',{drive:type==='drive-start'?'start':'end',odometer:Number(v.odometer),assignment_id:v.assignment_id||null,vehicle:v.vehicle,notes:v.notes||''});modal.close();await load();return;
  }
  if(type==='availability')Object.assign(values,{available:v.available!=='no',start_time:v.available==='no'?null:v.start_time||null,end_time:v.available==='no'?null:v.end_time||null});
  if(type==='mileage'){Object.assign(values,{assignment_id:v.assignment_id||null,vehicle:v.vehicle,km_tenths:v.vehicle==='none'?0:Math.round(Number(v.kilometers)*10),lift:f.has('lift'),excavator:f.has('excavator')});if(!values.assignment_id&&!values.notes.trim())throw Error('Podaj cel przejazdu / pracy, jeśli nie wybierasz zlecenia.');}
  if(type==='fuel')Object.assign(values,{vehicle:v.vehicle,amount_cents:Math.round(Number(v.amount)*100),liters_hundredths:v.liters?Math.round(Number(v.liters)*100):null,odometer_km:v.odometer_km===''?null:Number(v.odometer_km)});
  await api('ops-save',{type,id,values});modal.close();period=values.entry_date.slice(0,7);$('#period').value=period;await load();
 }catch(err){$('#form-error').textContent=err.message;}finally{busy=false;b.disabled=false;}
};
root.addEventListener('click',async e=>{const b=e.target.closest('button[data-action]');if(!b||busy)return;const {action,id}=b.dataset;if(action==='start-drive'){driveEditor(false);return;}if(action==='end-drive'){driveEditor(true);return;}if(action==='respond-yes'||action==='respond-no'||action==='close-offer'){
 const o=(data.offers||[]).find(o=>o.id===id);if(!o||action==='close-offer'&&!confirm('Zamknąć zgłoszenia do tego zlecenia?'))return;
 busy=true;b.disabled=true;try{if(action==='close-offer')await api('ops-close-offer',{id});else await api('ops-respond',{id,revision:o.revision,response:action==='respond-yes'?'available':'unavailable'});await load();}catch(err){message(err.message,true);}finally{busy=false;b.disabled=false;}return;
 }if(action==='new')openEditor();if(action==='edit')openEditor(id);if(action==='delete'&&confirm('Usunąć ten wpis z ewidencji?')){busy=true;b.disabled=true;try{await api('ops-delete',{type:tab,id});await load();}catch(err){message(err.message,true);}finally{busy=false;b.disabled=false;}}});
$('#nav').onclick=e=>{const b=e.target.closest('[data-tab]');if(!b||!data||busy)return;tab=b.dataset.tab;filterStaff='';filterVehicle='';render();};
$('#period').value=period;$('#period').onchange=()=>{if($('#period').value&&!busy){period=$('#period').value;load();}};
if(params.get('desktop')==='1'){const path=expected==='admin'?'/admin/index.html':'/admin/team.html';$('#back').href=path;$('#back-link').href=path;}
load().then(()=>{const a=data?.assignments.find(x=>x.id===params.get('assignment'));if(a&&tab==='mileage'){if(params.get('drive')==='1')driveEditor((data.drives||[]).some(d=>!d.ended_at),{assignment_id:a.id,vehicle:params.get('vehicle')});else openEditor(null,{date:a.work_date,staff_id:a.staff_id,assignment_id:a.id});}});
})();

