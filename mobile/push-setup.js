'use strict';
(()=>{
const $=s=>document.querySelector(s),role=document.body.dataset.role,scope='/mobile/'+role+'/',permitted=['','TimeoutError','NotAllowedError','NotSupportedError','AbortError','InvalidStateError','InvalidAccessError','SecurityError','NetworkError','TypeError','Error','Other'];
const permission=()=>('Notification'in window?Notification.permission:'unsupported');
let registration,key,sub,registered=false,ready=false,busy=false,preparing=false,refreshPromise=null,blocked=false;
function status(text){$('#stage').textContent=text;}
function error(err){$('#error').textContent=(err?.name&&err.name!=='Error'?err.name+': ':'')+(err?.message||String(err));$('#error').hidden=false;}
function clearError(){$('#error').hidden=true;}
function timeout(p,ms,msg){let t;return Promise.race([p,new Promise((_,reject)=>{t=setTimeout(()=>reject(Object.assign(new Error(msg),{name:'TimeoutError'})),ms)})]).finally(()=>clearTimeout(t));}
async function raw(action,body){const post=body!==undefined,r=await fetch('/api/crm'+(post?'':'?action='+encodeURIComponent(action)),{method:post?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:post?{'Content-Type':'application/json','X-AT-CRM':'1'}:{},...(post?{body:JSON.stringify({action,...body})}:{})});let b={};try{b=await r.json()}catch{}if(!r.ok)throw Object.assign(Error(b.message||'Nie udało się połączyć z firmowym serwerem.'),{status:r.status});return b;}
async function api(action,body){try{return await raw(action,body)}catch(e){if(e.status!==401||action==='mobile-refresh')throw e;if(!refreshPromise)refreshPromise=raw('mobile-refresh',{}).finally(()=>{refreshPromise=null;});await refreshPromise;return raw(action,body);}}
function diagnostic(stage,e=''){api('mobile-push-diagnostic',{stage,permission:permission(),error:permitted.includes(e)?e:'Other'}).catch(()=>{});}
function paint(){const p=permission();$('#permission').textContent=({default:'Jeszcze nie udzielono',granted:'Zezwolono',denied:'Zablokowano',unsupported:'Niedostępna'})[p]||p;$('#permission').className='status '+(p==='granted'?'good':'warn');$('#registration').textContent=registered?'Aktywne':'Brak';$('#registration').className='status '+(registered?'good':'warn');
 $('#grant').disabled=busy||blocked||p==='unsupported'||p==='granted'||p==='denied';
 $('#grant').textContent=p==='granted'?'1. Zgoda udzielona ✓':p==='denied'?'1. Odblokuj zgodę w ustawieniach':'1. Zezwól na powiadomienia';
 // Direct subscribe may itself request permission; this is a separate user-initiated fallback.
 $('#subscribe').disabled=busy||!ready||blocked||p==='denied'||p==='unsupported'||registered;
 $('#subscribe').textContent=registered?'2. Telefon połączony ✓':p==='default'?'2. Połącz bezpośrednio (alternatywa)':'2. Połącz telefon';
 $('#test').disabled=busy||!registered;$('#local').disabled=busy||p!=='granted'||!registration?.active;$('#check').disabled=busy||preparing;
}
function decode(v){if(typeof v!=='string')throw Error('Nieprawidłowy klucz serwera');const k=Uint8Array.from(atob(v.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-v.length%4)%4)),c=>c.charCodeAt(0));if(k.length!==65||k[0]!==4)throw Error('Niepoprawny klucz powiadomień.');return k;}
function sameKey(existing){if(!existing?.options?.applicationServerKey)return true;const k=new Uint8Array(existing.options.applicationServerKey);return k.length===key.length&&k.every((v,i)=>v===key[i]);}
async function registerDevice(s){sub=s;registered=false;status('Rejestruję subskrypcję w systemie…');diagnostic('register');paint();await timeout(api('mobile-push-register',s.toJSON()),15000,'Serwer nie potwierdził rejestracji.');registered=true;diagnostic('registered');status('Telefon zarejestrowany. Wyślij próbne powiadomienie.');paint();}
async function prepare(){
 if(preparing||busy)return;preparing=true;ready=false;clearError();paint();
 try{
  if(!window.isSecureContext||!('serviceWorker'in navigator)||!('PushManager'in window)||!('Notification'in window))throw Error('Przeglądarka nie obsługuje Web Push. Użyj Chrome na Androidzie lub zainstaluj aplikację z Safari na iOS.');
  status('Sprawdzam konto i usługę powiadomień…');
  const r=await api('mobile-push-key');if(r.role!==role){blocked=true;throw Error('Zalogowano konto innego typu. Wróć do właściwej aplikacji.');}blocked=false;key=decode(r.key);
  await timeout(navigator.serviceWorker.register(scope+'sw.js',{scope,updateViaCache:'none'}),10000,'Nie udało się uruchomić usługi aplikacji.');registration=await timeout(navigator.serviceWorker.ready,10000,'Usługa nie jest gotowa. Otwórz ponownie aplikację.');
  sub=await timeout(registration.pushManager.getSubscription(),8000,'Nie można odczytać rejestracji urządzenia.');
  ready=true;registered=false;
  if(sub&&permission()==='granted'&&sameKey(sub))await registerDevice(sub);
  else status(permission()==='granted'?'Zgoda udzielona. Kliknij „Połącz telefon”.':permission()==='denied'?'Włącz uprawnienia w ustawieniach telefonu i witryny.':'Kliknij „Zezwól”. Jeśli pytanie nie wyskoczy, użyj metody bezpośredniej lub ustawień telefonu.');
 }catch(e){error(e);status('Nie udało się przygotować powiadomień.');if(e.status===401)blocked=true;}finally{preparing=false;paint();}
}
function finish(e){busy=false;if(e){diagnostic('error',e.name||'Error');error(e);status('Nie zakończono tego etapu.');}paint();}
// Stable DOM: both native APIs are invoked immediately from real tap handlers.
$('#grant').onclick=()=>{
 if(busy||blocked)return;busy=true;clearError();diagnostic('tap');
 try{const p=Notification.requestPermission();status('Oczekiwanie na pytanie telefonu…');diagnostic('permission');paint();timeout(p,20000,'Telefon nie wyświetlił lub nie rozstrzygnął pytania. Włącz zgodę w ustawieniach lub otwórz ten adres w Chrome.').then(answer=>{if(answer!=='granted')throw Object.assign(Error('Nie udzielono zgody na powiadomienia.'),{name:'NotAllowedError'});diagnostic('permission-granted');status('Zgoda udzielona. Kliknij „Połącz telefon”.');finish();}).catch(finish);}catch(e){finish(e);}
};
$('#subscribe').onclick=()=>{
 if(busy||!ready||blocked)return;busy=true;clearError();diagnostic('tap');
 try{
  if(sub&&!sameKey(sub)){const old=sub;status('Usuwam nieaktualną subskrypcję…');paint();api('mobile-push-unregister',{endpoint:old.endpoint}).catch(()=>{}).then(()=>old.unsubscribe()).then(()=>{sub=null;registered=false;status('Kliknij ponownie, aby utworzyć aktualne połączenie.');finish();}).catch(finish);return;}
  const p=sub?Promise.resolve(sub):registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  status('Łączę bezpośrednio z usługą Push telefonu…');diagnostic('subscribe');paint();
  timeout(p,25000,'Usługa Push nie odpowiedziała. Sprawdź zgodę systemową, internet oraz uprawnienia witryny w Chrome.').then(s=>{diagnostic('subscribed');return registerDevice(s);}).then(()=>finish()).catch(finish);
 }catch(e){finish(e);}
};
$('#test').onclick=async()=>{if(busy||!registered||!sub)return;busy=true;clearError();status('Zlecam powiadomienie z serwera…');paint();try{await api('mobile-push-test',{endpoint:sub.endpoint});diagnostic('test-queued');status('Test zlecony. Zamknij aplikację i sprawdź pasek powiadomień w ciągu minuty.');finish();}catch(e){finish(e);}};
$('#local').onclick=async()=>{if(busy||permission()!=='granted')return;busy=true;clearError();status('Wyświetlam próbę lokalną…');diagnostic('local-test');paint();try{await registration.showNotification('A.T.-ELECTRIC — test telefonu',{body:'To test lokalny, nie wiadomość z serwera.',tag:'local-test'});status('Test lokalny zgłoszony. Sprawdź pasek powiadomień.');finish();}catch(e){finish(e);}};
$('#check').onclick=prepare;
$('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(location.origin+scope+'powiadomienia.html');status('Adres skopiowany. Wklej go w Chrome.');}catch{status('Skopiuj ręcznie adres widoczny poniżej.');}};
$('#address').textContent=location.origin+scope+'powiadomienia.html';
let lastPermission=permission();setInterval(()=>{const p=permission();if(p!==lastPermission){lastPermission=p;if(p==='granted'&&!busy){clearError();status('Zgoda udzielona. Połącz telefon z serwerem.');}paint();}},1000);
window.addEventListener('focus',()=>{paint();});document.addEventListener('visibilitychange',()=>{if(!document.hidden)paint();});paint();prepare();
})();
