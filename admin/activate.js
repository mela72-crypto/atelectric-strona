"use strict";
(()=>{
 const token=location.hash.slice(1),form=document.querySelector('#activation-form'),msg=document.querySelector('#activation-message'),password=document.querySelector('#password'),repeat=document.querySelector('#repeat'),button=form.querySelector('button');
 // The fragment never reaches the web server; remove it from visible browser history.
 if(location.hash)history.replaceState(null,'',location.pathname);
 if(!/^[0-9a-f]{64}$/.test(token)){msg.textContent='Brak prawidłowego zaproszenia. Poproś administratora o nowy link.';return;}
 form.hidden=false;
 form.addEventListener('submit',async e=>{
  e.preventDefault();msg.textContent='';
  if(password.value!==repeat.value){msg.textContent='Hasła nie są identyczne.';return;}
  if(password.value.length<12||new TextEncoder().encode(password.value).length>72){msg.textContent='Użyj minimum 12 znaków i nie więcej niż 72 bajtów.';return;}
  button.disabled=true;
  try{
   const r=await fetch('/api/crm',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-AT-CRM':'1'},body:JSON.stringify({action:'invite-activate',token,password:password.value})});
   const data=await r.json();if(!r.ok||!data.ok)throw Error(data.message||'Aktywacja nie powiodła się.');
   password.value='';repeat.value='';form.hidden=true;msg.textContent='Konto aktywne. Twój login: '+data.email+'. Możesz teraz się zalogować.';
  }catch(err){msg.textContent=err.message||'Brak połączenia. Spróbuj ponownie.';}finally{button.disabled=false;}
 });
})();
