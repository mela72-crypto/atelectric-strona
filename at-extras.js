"use strict";
(()=>{
const reduce=window.matchMedia("(prefers-reduced-motion: reduce)");
const hero=document.querySelector(".hero-grid-world"),pause=hero?.querySelector(".grid-motion-toggle");
if(hero){const host=hero.querySelector(".hero-layout>div:first-child")||hero.querySelector(".shell");if(host){
const controls=document.createElement("div");controls.className="at-effects";controls.innerHTML='<button type="button" data-thermal aria-pressed="false">◉ TRYB TERMO</button><button type="button" data-hv aria-pressed="false">⚡ WYSOKIE NAPIĘCIE</button><span class="at-effect-note">Efekty wizualne · symulacja, nie pomiar.</span>';host.append(controls);const th=controls.querySelector("[data-thermal]"),hv=controls.querySelector("[data-hv]");let timer=0;
const stop=()=>{clearTimeout(timer);hero.classList.remove("at-high-voltage");hv.setAttribute("aria-pressed","false")};
const sync=()=>{const paused=reduce.matches||hero.classList.contains("energy-paused");hv.disabled=paused;document.documentElement.classList.toggle("at-effects-paused",paused);if(paused)stop()};
th.addEventListener("click",()=>{const active=hero.classList.toggle("at-thermal");th.setAttribute("aria-pressed",String(active))});
hv.addEventListener("click",()=>{if(hv.disabled)return;if(hero.classList.contains("at-high-voltage")){stop();return}hero.classList.add("at-high-voltage");hv.setAttribute("aria-pressed","true");timer=setTimeout(stop,3200)});
if(pause)pause.addEventListener("click",sync);reduce.addEventListener("change",sync);sync();
}}
if(!reduce.matches){let first=false;try{first=!sessionStorage.getItem("at-power-on-v1");if(first)sessionStorage.setItem("at-power-on-v1","1")}catch{}if(first){const boot=document.createElement("div");boot.className="at-boot";boot.setAttribute("aria-hidden","true");boot.innerHTML='<img src="img/logo.jpg" alt=""><div><strong>A.T.-ELECTRIC</strong><small>POWER SYSTEM / ONLINE</small></div>';document.body.append(boot);setTimeout(()=>boot.remove(),1250)}}
const format=(v,d=2)=>new Intl.NumberFormat("pl-PL",{maximumFractionDigits:d}).format(v);
const money=v=>format(v,2)+" zł";
const calculations={
power:d=>{const factor=(d.phase==="3"?Math.sqrt(3)*400:230)*Number(d.pf);return d.direction==="p"?format(Number(d.value)*1000/factor)+" A":format(Number(d.value)*factor/1000)+" kW"},
energy:d=>{const daily=Number(d.watts)/1000*Number(d.hours);const p=Number(d.price);return "Dzień: "+format(daily)+" kWh / "+money(daily*p)+"\n30 dni: "+format(daily*30)+" kWh / "+money(daily*30*p)+"\nRok: "+format(daily*365)+" kWh / "+money(daily*365*p)},
voltage:d=>{const three=d.phase==="3",u=three?400:230;const cu=d.material==="cu";const rho=(cu?.0175:.0282)*(1+(cu?.00393:.00403)*(Number(d.temp)-20));const dv=(three?Math.sqrt(3):2)*Number(d.amps)*Number(d.length)*rho/Number(d.section);return format(dv,3)+" V · "+format(dv/u*100,3)+" %\n"+(dv>=u?"Model poza użytecznym zakresem.":"Szacunek rezystancyjny")},
protection:d=>{const ib=Number(d.load),i=Number(d.rating),iz=Number(d.capacity);return (ib<=i&&i<=iz?"Relacja Ib ≤ In ≤ Iz spełniona":"Relacja Ib ≤ In ≤ Iz niespełniona")+"\n"+format(ib)+" A / "+format(i)+" A / "+format(iz)+" A\nTo nie potwierdza prawidłowego doboru."},
rental:d=>{const days=Number(d.days),units=Number(d.units),dp=[0];for(let i=1;i<=days;i++)dp[i]=Math.min(15+dp[i-1],70+dp[Math.max(0,i-7)],149+dp[Math.max(0,i-30)]);return money(dp[days]*units)+" · szacunek"}
};
document.querySelectorAll("form[data-tool]").forEach(form=>{const output=form.parentElement.querySelector(".tool-result");const run=()=>{if(!form.checkValidity()){output.textContent="Sprawdź wartości w formularzu.";return}const d=Object.fromEntries(new FormData(form));try{output.textContent=calculations[form.dataset.tool](d)}catch{output.textContent="Nie udało się obliczyć wyniku."}};form.addEventListener("submit",e=>{e.preventDefault();run()});form.addEventListener("input",run);run()});
})();
