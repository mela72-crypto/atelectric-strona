'use strict';
(()=>{
const $=s=>document.querySelector(s),root=$('#content'),params=new URLSearchParams(location.search);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const vehicles={jumper:'Citroën Jumper',transporter:'Volkswagen Transporter',mercedes_lift:'Mercedes – podnośnik',none:'Bez samochodu firmowego'};
const short={jumper:'Jumper',transporter:'Transporter',mercedes_lift:'Mercedes'};
const statusNames={pending:'Oczekuje',packed:'Zapakowano komplet',missing:'Brak sprzętu',resolved:'Wyjaśniono brak',exempt:'Bez auta – zatwierdzono'};
const badge=(s)=>`<span class="eq-status ${['packed','resolved','exempt'].includes(s)?'good':s==='missing'?'bad':'warn'}">${esc(statusNames[s]||s)}</span>`;
const date=d=>d?new Date(d+'T12:00:00Z').toLocaleDateString('pl-PL',{timeZone:'Europe/Warsaw'}):'—';
const moment=d=>d?new Date(d).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw'}):'—';
const button=(text,action,id='',cls='')=>`<button type="button" data-act="${esc(action)}" data-id="${esc(id)}" class="${cls}">${esc(text)}</button>`;
const opt=(v,t,selected)=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(t)}</option>`;
const field=(label,inside)=>`<label class="eq-field"><span>${esc(label)}</span>${inside}</label>`;
const card=(html,cls='')=>`<article class="eq-card ${cls}">${html}</article>`;
let data=null,tab=params.has('job')?'packing':'inventory',vehicle='jumper',selected=params.has('job')?params.get('job')+'|'+params.get('date'):'',editItem=null,editCheck=null,busy=false;
const admin=()=>data?.role==='admin';
const workKey=w=>w.job_id+'|'+w.work_date;
const work=()=>data?.work.find(w=>workKey(w)===selected);
const checks=w=>data.checks.filter(c=>c.job_id===w.job_id&&c.work_date===w.work_date);
const context=w=>({job_id:w.job_id,work_date:w.work_date});
const label=c=>`${vehicles[c.vehicle]||c.vehicle} · ${c.responsible_name||'Administrator'}`;
const status=(text,error=false)=>{$('#status').textContent=text;$('#status').className=error?'eq-bad':'muted'};
async function raw(action,body){let r=await fetch('/api/crm'+(body===undefined?'?action='+action:''),{method:body===undefined?'GET':'POST',cache:'no-store',credentials:'same-origin',headers:body===undefined?{}:{'content-type':'application/json','x-at-crm':'1'},...(body===undefined?{}:{body:JSON.stringify({action,...body})})});let b={};try{b=await r.json()}catch{}if(!r.ok)throw Object.assign(Error(b.message||'Nie udało się połączyć z systemem.'),{status:r.status});return b}
async function api(action,body){try{return await raw(action,body)}catch(e){if(e.status!==401)throw e;await raw('mobile-refresh',{});return raw(action,body)}}
async function load(message='Dane aktualne.'){try{data=await api('equipment-state');document.body.classList.toggle('worker',!admin());$('#back').href=admin()?'/mobile/admin/index.html':'/mobile/worker/index.html';$('#eq-nav').hidden=false;if(!work())selected=data.work[0]?workKey(data.work[0]):'';render();status(message)}catch(e){status(e.message,true);if(!data)root.innerHTML=card('<p>Otwórz aplikację i zaloguj się na swoje konto.</p><div class="eq-actions"><a class="action" href="/mobile/worker/index.html">Pracownik</a><a class="action" href="/mobile/admin/index.html">Administrator</a></div>')}}
function render(){
 if(!data)return;
 const nav=$('#eq-nav');nav.querySelectorAll('button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
 const missing=data.checks.filter(c=>c.status==='missing').length;
 if(tab==='inventory')inventory(missing);
 else if(tab==='packing')packing(missing);
 else history(missing);
}
function alertMissing(n){return n?card(`<h3 class="eq-bad">Niewyjaśnione braki: ${n}</h3><p>Otwórz pakowanie danego zlecenia. Do wyjaśnienia nie można go zamknąć.</p>${button('Przejdź do pakowania','go-packing')}`,'bad'):''}
function inventory(missing){
 const items=data.inventory.filter(i=>i.vehicle===vehicle),last=data.checks.filter(c=>c.vehicle===vehicle&&c.checked_at&&c.items.length).sort((a,b)=>Date.parse(b.checked_at)-Date.parse(a.checked_at))[0],oldItem=items.find(i=>i.id===editItem);
 root.innerHTML=alertMissing(missing)+card(`<h2>Wybierz samochód</h2><div class="eq-vehicle-tabs">${Object.entries(short).map(([v,n])=>button(n,'vehicle',v,v===vehicle?'active':'')).join('')}</div><p class="muted">Lista wyposażenia przypisanego do auta. Stan faktyczny potwierdza kontrola po robocie.</p>`)+card(`<div class="eq-row"><div><h2>${esc(vehicles[vehicle])}</h2><small>${items.length} pozycji · ${items.reduce((n,i)=>n+i.quantity,0)} szt.</small></div>${last?badge(last.status):''}</div>${last?`<small>Ostatnie sprawdzenie: ${esc(moment(last.checked_at))} · ${esc(last.responsible_name||'Administrator')}</small>`:'<small>Brak wcześniejszej kontroli dla tego pojazdu.</small>'}${items.map(i=>{const r=last?.items.find(x=>x.id===i.id&&x.expected===i.quantity&&x.name===i.name&&x.returned!=null);return `<div class="eq-item"><div><strong>${esc(i.name)}</strong><small>Wyposażenie: ${i.quantity} szt. ${r?`· ostatnio: <span class="${r.returned<i.quantity?'eq-bad':'eq-good'}">${r.returned}/${i.quantity}</span>`:'· niezweryfikowane'}</small></div>${admin()?`<div class="eq-actions">${button('Edytuj','item-edit',i.id)}${button('Archiwizuj','item-archive',i.id,'eq-danger')}</div>`:''}</div>`}).join('')||'<p class="muted">Nie uzupełniono jeszcze wyposażenia tego pojazdu.</p>'}`)+(admin()?card(`<h2>${oldItem?'Edytuj pozycję':'Dodaj sprzęt do samochodu'}</h2><form class="eq-form" data-form="item">${field('Nazwa narzędzia / wyposażenia',`<input name="name" maxlength="120" required placeholder="np. wiertarka SDS" value="${esc(oldItem?.name||'')}">`)}${field('Ilość sztuk',`<input type="number" name="quantity" min="1" max="999" step="1" required value="${oldItem?.quantity||1}">`)}<button type="submit" class="primary">Zapisz pozycję</button>${oldItem?button('Anuluj','item-cancel'):''}</form>`):'')
}
function packing(missing){
 const w=work(),list=w?checks(w):[],blocked=w?.required&&!w?.ready;
 const selector=card(`<h2>Kontrola po zleceniu</h2><p class="eq-note">Najpierw STOP – czas pracy zostaje zapisany. Dopiero potem potwierdź rzeczywistą ilość sprzętu. Brak sprzętu blokuje zamknięcie zlecenia, nie licznik czasu.</p>${field('Zlecenie / dzień',`<select id="work-select">${data.work.length?data.work.map(x=>opt(workKey(x),date(x.work_date)+' · '+x.title+(x.city?' · '+x.city:''),selected)).join(''):opt('','Brak przydzielonych robót','')}</select>`)}`);
 if(!w){root.innerHTML=selector;return}
 const recorded=w.recorded_vehicles||[],actual=list.filter(c=>c.vehicle!=='none'),remaining=Object.keys(short).filter(v=>!list.some(c=>c.vehicle===v)),none=list.find(c=>c.vehicle==='none'),crew=w.crew||[];
 const returnLink=!admin()&&params.get('assignment')&&w.crew?.some(p=>p.id===data.staff_id&&p.stopped)?card(`<h3>Powrót z roboty</h3><p>Po kontroli sprzętu kierowca zapisuje START i STOP powrotu. Czas pracy pozostaje zakończony.</p><a class="action" href="/mobile/worker/ops.html?tab=mileage&drive=1&assignment=${encodeURIComponent(params.get('assignment'))}&date=${encodeURIComponent(w.work_date)}&vehicle=${encodeURIComponent(params.get('vehicle')||'')}">START / STOP powrotu</a>`):'';
 root.innerHTML=selector+returnLink+card(`<div class="eq-row"><h3>${esc(w.title)}</h3><span class="eq-status ${blocked?'warn':'good'}">${blocked?'Kontrola wymagana':w.ready&&list.length?'Kontrola zakończona':'Nie ma obowiązkowej kontroli'}</span></div>${recorded.length?`<p class="muted">Zgłoszone samochody: ${recorded.map(v=>esc(vehicles[v])).join(', ')}</p>`:''}${recorded.filter(v=>!actual.some(c=>c.vehicle===v)).map(v=>`<p class="eq-bad">Brak kontroli: ${esc(vehicles[v])}</p>`).join('')}`)+list.map(c=>checkCard(c,w)).join('')+
 (remaining.length&&none?.status!=='pending'?card(`<h3>${admin()?'Wyznacz osobę odpowiedzialną':'Przejmij odpowiedzialność za auto'}</h3><form class="eq-form" data-form="claim">${field('Samochód',`<select name="vehicle" required>${opt('','Wybierz samochód','')}${remaining.map(v=>opt(v,vehicles[v], '')).join('')}</select>`)}${admin()?field('Odpowiedzialny pracownik',`<select name="staff_id" required>${opt('','Wybierz pracownika','')}${crew.map(p=>opt(p.id,p.name,'')).join('')}</select>`):''}<button class="primary" type="submit">${admin()?'Przypisz samochód':'Biorę odpowiedzialność'}</button></form>`):'')+
 (!none&&!actual.length&&!recorded.length?card(`<h3>Bez samochodu firmowego?</h3><form class="eq-form" data-form="none">${field('Uzasadnienie', '<textarea name="notes" maxlength="500" required placeholder="np. dojazd własnym autem, bez firmowego wyposażenia"></textarea>')}<button type="submit">${admin()?'Zatwierdź brak auta':'Zgłoś do zatwierdzenia'}</button></form>`):'')
}
function checkCard(c,w){
 const canSubmit=!admin()&&c.responsible_staff_id===data.staff_id&&['pending','missing'].includes(c.status)&&c.vehicle!=='none',stopped=w.crew.some(p=>p.id===data.staff_id&&p.stopped);
 const items=c.items||[];
 let inner=`<div class="eq-row"><h3>${esc(vehicles[c.vehicle])}</h3>${badge(c.status)}</div><p>Odpowiedzialny: <strong>${esc(c.responsible_name||'Administrator')}</strong></p>${c.checked_at?`<small>Sprawdzono: ${esc(moment(c.checked_at))}</small>`:''}${c.notes?`<p class="${c.status==='missing'?'eq-bad':''}">${esc(c.notes)}</p>`:''}`;
 if(c.vehicle!=='none'&&!items.length&&['pending','missing'].includes(c.status)){
  inner+='<p class="eq-warn">Brak wyposażenia w ewidencji tego auta. Administrator musi uzupełnić listę; nie można jeszcze zamknąć kontroli.</p>';
  if(canSubmit)inner+=button('Pobierz uzupełnioną listę','reload-items',c.id,'primary');
 }else if(canSubmit&&stopped){
  inner+=`<form class="eq-form" data-form="submit" data-check="${esc(c.id)}"><p class="muted">Zaznacz każdą pozycję osobno. Przy braku wpisz faktyczną ilość (również 0).</p>${items.map(i=>`<div class="eq-check-item"><div><strong>${esc(i.name)}</strong><small>Powinno wrócić: ${i.expected} szt.</small></div><div class="eq-row">${field('Zapakowano szt.',`<input type="number" name="returned-${esc(i.id)}" min="0" max="${i.expected}" required step="1" inputmode="numeric" value="">`)}${button('✓ Komplet','check-full',i.id)}</div></div>`).join('')}${field('Uwagi / wyjaśnienie braków','<textarea name="notes" maxlength="500" placeholder="Wymagane, jeśli czegoś brakuje."></textarea>')}<button class="primary" type="submit">Zapisz kontrolę pakowania</button></form>`;
 }else{
  if(canSubmit&&!stopped)inner+='<p class="eq-warn">Najpierw zatrzymaj i zapisz czas pracy (STOP).</p>';
  inner+=items.map(i=>`<div class="eq-item"><strong>${esc(i.name)}</strong><span class="${i.returned==null?'':i.returned<i.expected?'eq-bad':'eq-good'}">${i.returned==null?'—':i.returned}/${i.expected} szt.</span></div>`).join('');
 }
 if(admin()&&c.vehicle!=='none'&&['pending','missing'].includes(c.status)){
  inner+=`<details class="eq-details"><summary>Zmień odpowiedzialnego</summary><form class="eq-form" data-form="reassign" data-check="${esc(c.id)}">${field('Pracownik',`<select name="staff_id" required>${w.crew.map(p=>opt(p.id,p.name,c.responsible_staff_id)).join('')}</select>`)}<button type="submit">Zapisz odpowiedzialnego</button></form></details>`;
 }
 if(admin()&&(c.status==='missing'||(c.status==='pending'&&c.vehicle==='none'))){
  inner+=`<form class="eq-form" data-form="resolve" data-check="${esc(c.id)}">${field('Wyjaśnienie administratora','<textarea name="notes" required maxlength="500" placeholder="Co ustalono?"></textarea>')}<button class="primary" type="submit">${c.vehicle==='none'?'Zatwierdź brak auta':'Zatwierdź wyjaśnienie braku'}</button>${c.vehicle==='none'?button('Odrzuć zgłoszenie','reject-exemption',c.id,'eq-danger'):''}</form>`;
 }
 return card(inner,c.status==='missing'?'bad':'')
}
function history(missing){
 root.innerHTML=alertMissing(missing)+card('<h2>Historia kontroli</h2><p class="muted">Kto, kiedy i dla którego pojazdu potwierdził pakowanie. Zapisane stany nie zmieniają się przy edycji wyposażenia.</p>')+(data.events.map(e=>card(`<div class="eq-row"><h3>${esc(vehicles[e.vehicle])}</h3>${badge(e.status)}</div><p>${esc(e.title)} · ${esc(date(e.work_date))}</p><small>${esc(e.staff_name)} · ${esc(moment(e.created_at))}</small>${e.notes?`<p>${esc(e.notes)}</p>`:''}${e.items?.length?`<details class="eq-details"><summary>Lista sprzętu (${e.items.length})</summary>${e.items.map(i=>`<div class="eq-item"><strong>${esc(i.name)}</strong><span class="${i.returned!=null&&i.returned<i.expected?'eq-bad':''}">${i.returned??'—'}/${i.expected} szt.</span></div>`).join('')}</details>`:''}`,e.status==='missing'?'bad':'')).join('')||card('<p>Nie zapisano jeszcze kontroli.</p>'))
}
async function change(operation,values){if(busy)return;busy=true;root.querySelectorAll('button').forEach(b=>b.disabled=true);status('Zapisywanie…');try{await api('equipment-change',{operation,values});editItem=null;await load('Zapisano.')}catch(e){status(e.message,true)}finally{busy=false;root.querySelectorAll('button').forEach(b=>b.disabled=false)}}
$('#eq-nav').addEventListener('click',e=>{const b=e.target.closest('button[data-tab]');if(!b||busy)return;tab=b.dataset.tab;editItem=null;render()});
root.addEventListener('change',e=>{if(e.target.id==='work-select'){selected=e.target.value;render()}});
root.addEventListener('input',e=>{const input=e.target.closest('input[name^="returned-"]');if(!input)return;const row=input.closest('.eq-check-item'),valid=input.value!==''&&input.validity.valid;row.dataset.checked=valid;row.dataset.missing=valid&&Number(input.value)<Number(input.max);const b=row.querySelector('button[data-act="check-full"]');if(b)b.setAttribute('aria-pressed',String(valid&&Number(input.value)===Number(input.max)))});
root.addEventListener('click',async e=>{const b=e.target.closest('button[data-act]');if(!b||busy)return;const {act,id}=b.dataset;
 if(act==='vehicle'){vehicle=id;editItem=null;render()}
 if(act==='item-edit'){editItem=id;render();root.querySelector('[data-form="item"] input')?.focus()}
 if(act==='item-cancel'){editItem=null;render()}
 if(act==='item-archive'&&confirm('Przenieść tę pozycję do archiwum? Wcześniejsze kontrole pozostaną bez zmian.'))await change('item-archive',{vehicle,id})
 if(act==='go-packing'){tab='packing';const c=data.checks.find(c=>c.status==='missing');if(c)selected=c.job_id+'|'+c.work_date;render()}
 if(act==='reload-items'){const c=data.checks.find(c=>c.id===id);if(c)await change('claim',{...context(c),vehicle:c.vehicle})}
 if(act==='check-full'){const input=b.closest('.eq-check-item').querySelector('input');input.value=input.value===input.max?'':input.max;input.dispatchEvent(new Event('input',{bubbles:true}))}
 if(act==='reject-exemption'){const c=data.checks.find(c=>c.id===id),notes=b.closest('form').querySelector('[name="notes"]').value.trim();if(!notes){status('Wpisz uzasadnienie odrzucenia.',true);return}await change('reject-exemption',{...context(c),vehicle:c.vehicle,notes})}
});
root.addEventListener('submit',async e=>{const f=e.target.closest('form[data-form]');if(!f)return;e.preventDefault();if(busy)return;const values=Object.fromEntries(new FormData(f)),w=work(),c=data.checks.find(c=>c.id===f.dataset.check);
 if(f.dataset.form==='item')await change('item-save',{vehicle,id:editItem,name:values.name,quantity:Number(values.quantity)})
 if(f.dataset.form==='claim'&&w)await change('claim',{...context(w),vehicle:values.vehicle,staff_id:values.staff_id})
 if(f.dataset.form==='none'&&w)await change('claim',{...context(w),vehicle:'none',notes:values.notes})
 if(f.dataset.form==='reassign'&&c)await change('claim',{...context(c),vehicle:c.vehicle,staff_id:values.staff_id})
 if(f.dataset.form==='submit'&&c){const items=c.items.map(i=>({id:i.id,returned:Number(values['returned-'+i.id])}));if(c.items.some(i=>values['returned-'+i.id]==='')){status('Sprawdź każdą pozycję.',true);return}if(items.some((i,index)=>i.returned<c.items[index].expected)&&!values.notes.trim()){status('Opisz brak sprzętu.',true);f.querySelector('textarea').focus();return}await change('submit',{...context(c),vehicle:c.vehicle,items,notes:values.notes})}
 if(f.dataset.form==='resolve'&&c&&confirm('Potwierdzić wyjaśnienie? W historii kontroli pozostanie informacja o zgłoszonym braku.'))await change('resolve',{...context(c),vehicle:c.vehicle,notes:values.notes})
});
load();
})();
