"use strict";
const phone="48884759103";
const contactEmail="atelectric@op.pl";
document.querySelectorAll("form[data-type]").forEach(form=>{
  form.querySelectorAll("button[data-channel]").forEach(button=>{button.disabled=false});
  form.addEventListener("submit",event=>{
    event.preventDefault();
    if(!form.reportValidity())return;
    const type=form.querySelector("[data-enquiry-kind]")?.value||form.dataset.type;
    const lines=["Dzień dobry, interesuje mnie: "+type,""];
    for(const [key,value] of new FormData(form)){const v=String(value).trim();if(v)lines.push(key+": "+v);}
    lines.push("Podstrona: "+location.origin+location.pathname);
    if(event.submitter?.dataset.channel==="email"){
      const subject="Zapytanie ze strony A.T.-ELECTRIC – "+type;
      window.location.href="mailto:"+contactEmail+"?subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(lines.join("\r\n"));
    }else{
      window.location.href="https://wa.me/"+phone+"?text="+encodeURIComponent(lines.join("\n"));
    }
  });
});
const days=document.getElementById("days"), units=document.getElementById("units"), estimate=document.getElementById("estimate");
if(days&&units&&estimate){const calculate=()=>{const d=Number(days.value),n=Number(units.value);if(!Number.isInteger(d)||d<1||d>365||!Number.isInteger(n)||n<1||n>50){estimate.textContent="—";return;}const dp=[0];for(let i=1;i<=d;i++){dp[i]=Math.min(15+dp[i-1],70+dp[Math.max(0,i-7)],149+dp[Math.max(0,i-30)]);}estimate.textContent=new Intl.NumberFormat("pl-PL",{style:"currency",currency:"PLN",maximumFractionDigits:0}).format(dp[d]*n);};days.addEventListener("input",calculate);units.addEventListener("input",calculate);calculate();}
