"use strict";
const phone="48884759103";
const contactEmail="atelectric@op.pl";
const enquiries=[...document.querySelectorAll("form[data-type]")];
if(enquiries.length){
 const status=fetch("/api/contact",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(j=>j?.ready===true).catch(()=>false);
 enquiries.forEach(form=>{
  const buttons=[...form.querySelectorAll("button[data-channel]")];
  const mail=form.querySelector('button[data-channel="email"]'),email=form.querySelector("[data-reply-email]"),note=form.querySelector(".enquiry-send-status"),trap=form.querySelector('[name="website_check"]');
  let ready=false,busy=false,sent=false;
  const mailLabel=mail?.querySelector("[data-channel-label]");
  const labelMail=t=>{if(mailLabel)mailLabel.textContent=t;};
  buttons.forEach(b=>b.disabled=false);
  if(mail)mail.disabled=true;
  const show=(message,error=false)=>{if(note){note.textContent=message;note.classList.toggle("send-error",error)}};
  status.then(on=>{ready=on;if(mail){mail.disabled=false;labelMail("Wyślij e-mail")}if(!on)show("E-mail otworzy Twój program pocztowy. Możesz też wybrać WhatsApp lub SMS.");});
  form.addEventListener("submit",async event=>{
   event.preventDefault();
   if(busy||!form.reportValidity())return;
   const channel=event.submitter?.dataset.channel||"email";
   if(trap?.value){show("Sprawdź dane formularza.",true);return}
   const type=form.querySelector("[data-enquiry-kind]")?.value||form.dataset.type;
   const fields=[...new FormData(form)].filter(([k])=>k!=="website_check"&&k!=="E-mail klienta").map(([k,v])=>[k,String(v).trim()]);
   const reply=email?.value.trim()||"";
   const lines=["Dzień dobry, interesuje mnie: "+type,"",...fields.filter(([,v])=>v).map(([k,v])=>k+": "+v)];
   if(reply)lines.push("E-mail klienta: "+reply);
   lines.push("Podstrona: "+location.origin+location.pathname);
   if(channel==="sms"){
    const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
    show("Otwieramy aplikację SMS. Potwierdź wysłanie na numer 884 759 103. Jeżeli nie masz aplikacji SMS na tym urządzeniu, wybierz inny kanał.");
    window.location.href="sms:+"+phone+(ios?"&":"?")+"body="+encodeURIComponent(lines.join("\n"));return;
   }
   if(channel==="whatsapp"){window.location.href="https://wa.me/"+phone+"?text="+encodeURIComponent(lines.join("\n"));return}
   if(!ready){window.location.href="mailto:"+contactEmail+"?subject="+encodeURIComponent("Zapytanie ze strony A.T.-ELECTRIC – "+type)+"&body="+encodeURIComponent(lines.join("\r\n"));return}
   if(!reply){email?.focus();show("Wpisz swój adres e-mail, abyśmy mogli odpowiedzieć.",true);return}
   busy=true;buttons.forEach(b=>b.disabled=true);show("Wysyłamy wiadomość…");
   try{
    const response=await fetch("/api/contact",{method:"POST",mode:"same-origin",headers:{"Content-Type":"application/json","X-AT-Contact":"1"},body:JSON.stringify({page:location.pathname.split("/").pop(),email:reply,fields,trap:trap?.value||""}),signal:AbortSignal.timeout(35000)});
    const result=await response.json();
    if(response.ok&&result.ok===true){show("Dziękujemy! Serwer pocztowy przyjął Twoje zapytanie. Termin i zakres potwierdzimy w odpowiedzi.");sent=true;labelMail("Wysłano");return}
    show(result.message||"Nie udało się potwierdzić wysyłki. Spróbuj ponownie lub użyj WhatsApp albo SMS.",true);
   }catch{show("Nie udało się potwierdzić wysyłki. Sprawdź połączenie lub wybierz WhatsApp albo SMS.",true)}
   finally{busy=false;buttons.forEach(b=>b.disabled=false);if(mail&&sent){mail.disabled=true;form.addEventListener("input",()=>{sent=false;mail.disabled=false;labelMail("Wyślij e-mail");show("")},{once:true})}}
  });
 });
}
const days=document.getElementById("days"), units=document.getElementById("units"), estimate=document.getElementById("estimate");
if(days&&units&&estimate){const calculate=()=>{const d=Number(days.value),n=Number(units.value);if(!Number.isInteger(d)||d<1||d>365||!Number.isInteger(n)||n<1||n>50){estimate.textContent="—";return;}const dp=[0];for(let i=1;i<=d;i++){dp[i]=Math.min(15+dp[i-1],70+dp[Math.max(0,i-7)],149+dp[Math.max(0,i-30)]);}estimate.textContent=new Intl.NumberFormat("pl-PL",{style:"currency",currency:"PLN",maximumFractionDigits:0}).format(dp[d]*n);};days.addEventListener("input",calculate);units.addEventListener("input",calculate);calculate();}
