'use strict';
(()=>{
const $=s=>document.querySelector(s),root=$('#root'),role=document.body.dataset.role,query=new URLSearchParams(location.search),job=query.get('job')||'';
const ios=/iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const stages=[['before','Przed realizacją'],['during','W trakcie realizacji'],['after','Po zakończeniu']];
let state=null,busy=false,refreshed=false,message='';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function imageUrl(x){return '/api/crm?action=job-photo-view&job='+encodeURIComponent(job)+'&stage='+encodeURIComponent(x.stage)+'&file='+encodeURIComponent(x.file);}
async function request(action,payload){
 const get=payload===undefined,url='/api/crm?action='+action+(get?'&job='+encodeURIComponent(job):'');
 const response=await fetch(url,{method:get?'GET':'POST',cache:'no-store',credentials:'same-origin',headers:get?{}:{'Content-Type':'application/json','X-AT-CRM':'1'},...(get?{}:{body:JSON.stringify({action,...payload})})});
 if(response.status===401&&!refreshed){refreshed=true;const r=await fetch('/api/crm',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-AT-CRM':'1'},body:JSON.stringify({action:'mobile-refresh'})});if(r.ok)return request(action,payload);}
 let b;try{b=await response.json()}catch{throw Error('Nie udało się połączyć z serwerem.');}
 if(!response.ok)throw Error(b.message||'Operacja nie powiodła się.');
 return b;
}
function render(){
 if(!state)return;
 const counts=Object.fromEntries(stages.map(([id])=>[id,state.items.filter(x=>x.stage===id).length]));
 root.innerHTML='<div class="stack"><section class="card hero"><h1>'+esc(state.title)+'</h1><h2>Dokumentacja zdjęciowa</h2><div class="photo-progress">'+stages.map(([id,n])=>'<span class="'+(counts[id]>=2?'complete':'')+'">'+esc(n)+'<b>'+counts[id]+'/2</b></span>').join('')+'</div><p class="'+(state.ready?'good':'warn')+'">'+(state.required?(state.ready?'Komplet zdjęć. Dokumentacja nie blokuje zakończenia i zatwierdzenia godzin.':'Brakuje wymaganych zdjęć. Zakończenie zlecenia i zatwierdzenie godzin są zablokowane.'):'Dokumentacja jest na razie opcjonalna. Zdjęcia można dodać, jeśli zlecenie jest aktywne.')+'</p><small>Zdjęcia są wspólne dla ekipy. STOP zapisuje faktyczny czas pracy niezależnie od dokumentacji.</small>'+(role==='admin'&&state.can_upload&&!state.required?'<button class="primary wide" type="button" id="enable-required">Wymagaj dokumentacji w tym zleceniu</button>':'')+'</section><p role="status" id="photo-message" class="muted">'+esc(message)+'</p>'+stages.map(([id,n])=>{
 const xs=state.items.filter(x=>x.stage===id);
 return '<section class="card"><div class="row"><h2>'+esc(n)+'</h2><span class="status '+(counts[id]>=2?'good':'')+'">'+counts[id]+'/2</span></div><div class="photo-gallery">'+xs.map((x,i)=>'<button type="button" class="photo-thumb" data-file="'+esc(x.file)+'" data-stage="'+id+'"><img loading="'+(i<2?'eager':'lazy')+'" src="'+esc(imageUrl(x))+'" alt="Zdjęcie '+esc(n)+'"><small>'+esc(new Date(x.created_at).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw'}))+'</small></button>').join('')+'</div>'+(!xs.length?'<p class="muted">Nie dodano zdjęć.</p>':'')+(state.can_upload&&counts[id]<12?'<label class="photo-control"><span class="label">'+(ios?'Wybierz z galerii':'Dodaj zdjęcia (aparat lub galeria)')+'</span><input type="file" accept="image/*" multiple data-upload="'+id+'" '+(busy?'disabled':'')+'></label>'+(ios?'<label class="photo-control"><span class="label">Zrób zdjęcie aparatem</span><input type="file" accept="image/*" capture="environment" data-upload="'+id+'" '+(busy?'disabled':'')+'></label>':'')+'':'')+'</section>';
 }).join('')+'</div>';
}
async function load(){state=await request('job-photo-state');render();}
function readFile(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(Error('Nie udało się odczytać zdjęcia.'));reader.onload=()=>resolve(reader.result);reader.readAsDataURL(file);});}
async function compress(file){
 if(!file||file.size<32||file.size>30*1024*1024)throw Error('Wybierz zdjęcie do 30 MB.');
 const data=await readFile(file);const img=new Image();
 await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('Nie udało się otworzyć zdjęcia. Wybierz JPG lub PNG.'));img.src=data;});
 if(!img.naturalWidth||!img.naturalHeight)throw Error('Nieprawidłowe zdjęcie.');
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
 for(const size of [1800,1400,1100]){
  const ratio=Math.min(1,size/Math.max(img.naturalWidth,img.naturalHeight));canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
  for(const quality of [.84,.72,.6]){
   const out=canvas.toDataURL('image/jpeg',quality).split(',')[1];if(out&&out.length<=1200000)return out;
  }
 }
 throw Error('Zdjęcie jest za duże. Wybierz mniejsze.');
}
root.addEventListener('error',e=>{if(e.target.matches('img')&&e.target.closest('.photo-thumb')){const b=e.target.closest('.photo-thumb');if(!b.querySelector('.photo-error')){const n=document.createElement('span');n.className='photo-error';n.textContent='Nie wczytano miniatury. Dotknij, aby otworzyć.';b.append(n);}}},true);
root.addEventListener('change',async e=>{
 const input=e.target.closest('input[data-upload]');if(!input||busy||!state?.can_upload)return;
 const files=Array.from(input.files||[]);if(!files.length)return;
 const stage=input.dataset.upload;busy=true;let done=0,errors=[];
 try{
  for(const f of files.slice(0,12)){
   message='Zapisywanie zdjęcia '+(done+errors.length+1)+' z '+Math.min(files.length,12)+'…';render();
   try{const image=await compress(f);await request('job-photo-upload',{job,stage,image});done++;}catch(err){errors.push(err.message);}
  }
  message='Dodano '+done+' zdjęć.'+(errors.length?' '+errors.length+' niezapisanych: '+errors[0]:'')+(files.length>12?' Wybierz pozostałe osobno.':'');
  await load();
 }catch(err){message=err.message;}finally{busy=false;render();}
});
root.addEventListener('click',async e=>{
 if(e.target.closest('#enable-required')){
  if(busy||!confirm('Włączyć obowiązek zdjęć dla tego zlecenia? Nowe zakończenia i zatwierdzenia czasu będą wymagać kompletu 2+2+2. Dotychczas zapisane i zatwierdzone wpisy pozostaną bez zmian.'))return;
  busy=true;
  try{await request('job-photo-enable',{job});message='Włączono wymaganie dokumentacji.';await load();}catch(err){message=err.message;}finally{busy=false;render();}return;
 }
 const b=e.target.closest('[data-file]');if(!b)return;$('#large-photo').src=imageUrl({stage:b.dataset.stage,file:b.dataset.file});$('#photo-dialog').showModal();});
$('#close-photo').onclick=()=>$('#photo-dialog').close();
$('#photo-dialog').addEventListener('close',()=>$('#large-photo').removeAttribute('src'));
const back=$('#back-link');if(query.get('desktop')==='1')back.href=role==='admin'?'/admin/index.html':'/admin/team.html';
$('#back').onclick=()=>{if(document.referrer&&new URL(document.referrer).origin===location.origin)history.back();else location.href=back.href;};
if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(job))root.textContent='Nieprawidłowe zlecenie.';
else load().catch(e=>{root.innerHTML='<section class="card"><h2>Nie udało się pobrać dokumentacji</h2><p>'+esc(e.message)+'</p><a class="action" href="'+esc(back.getAttribute('href'))+'">Wróć do panelu</a></section>';});
})();
