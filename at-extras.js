"use strict";
(()=>{
const reduce=window.matchMedia("(prefers-reduced-motion: reduce)");
const hero=document.querySelector(".hero-grid-world"),pause=hero?.querySelector(".grid-motion-toggle");
if(hero&&document.querySelector(".toolbox-grid")){const host=hero.querySelector(".hero-layout>div:first-child")||hero.querySelector(".shell");if(host){
const controls=document.createElement("div");controls.className="at-effects";controls.innerHTML='<button type="button" data-thermal aria-pressed="false">◉ TRYB TERMO</button><button type="button" data-hv aria-pressed="false">⚡ WYSOKIE NAPIĘCIE</button><span class="at-effect-note">Efekty wizualne · symulacja, nie pomiar.</span>';host.append(controls);const th=controls.querySelector("[data-thermal]"),hv=controls.querySelector("[data-hv]");let timer=0;
const stop=()=>{clearTimeout(timer);hero.classList.remove("at-high-voltage");hv.setAttribute("aria-pressed","false")};
const sync=()=>{const paused=reduce.matches||hero.classList.contains("energy-paused");hv.disabled=paused;document.documentElement.classList.toggle("at-effects-paused",paused);if(paused)stop()};
th.addEventListener("click",()=>{const active=hero.classList.toggle("at-thermal");th.setAttribute("aria-pressed",String(active))});
hv.addEventListener("click",()=>{if(hv.disabled)return;if(hero.classList.contains("at-high-voltage")){stop();return}hero.classList.add("at-high-voltage");hv.setAttribute("aria-pressed","true");timer=setTimeout(stop,3200)});
if(pause)pause.addEventListener("click",sync);reduce.addEventListener("change",sync);sync();
}}
if(!reduce.matches&&document.querySelector(".home-clean")){
// Entry animation without writing to browser storage.
const navEntry=performance.getEntriesByType("navigation")[0];let internal=false;try{internal=!!document.referrer&&new URL(document.referrer).origin===location.origin}catch{}const first=!internal&&(!navEntry||navEntry.type==="navigate");
if(first&&!location.hash&&!document.hidden){
const boot=document.createElement("div");boot.className="at-boot";boot.setAttribute("aria-hidden","true");boot.innerHTML='<div class="boot-grid"></div><svg class="boot-circuit" viewBox="0 0 1000 500" preserveAspectRatio="xMidYMid slice" fill="none" focusable="false"><g stroke="#ffd12f" stroke-width="1.2"><path d="M0 85H210L310 185H450M1000 85H790L690 185H550M0 415H210L310 315H450M1000 415H790L690 315H550M0 250H350M1000 250H650"/><circle cx="500" cy="250" r="155" stroke-dasharray="2 12"/><circle cx="500" cy="250" r="180" opacity=".3"/></g><g class="boot-current" stroke="#fff1a0" stroke-width="3" stroke-linecap="round"><path pathLength="100" d="M0 85H210L310 185H450M1000 85H790L690 185H550"/><path pathLength="100" d="M0 415H210L310 315H450M1000 415H790L690 315H550"/></g></svg><div class="boot-center"><div class="boot-emblem"><svg viewBox="0 0 64 64" fill="currentColor" focusable="false"><path d="M37 3 12 37h18l-4 24 26-35H34z"/></svg></div><img src="img/logo.jpg" alt="" width="58" height="58"><strong>A.T.-ELECTRIC</strong><small>POWER SYSTEM / ONLINE</small><span class="boot-meter"></span><span class="boot-tagline">CZTERY POKOLENIA · JEDNA PASJA</span></div>';
document.body.append(boot);
let timeout;const end=()=>{clearTimeout(timeout);boot.remove();document.removeEventListener("keydown",end);document.removeEventListener("pointerdown",end);document.removeEventListener("visibilitychange",end);reduce.removeEventListener("change",end)};
document.addEventListener("keydown",end,{once:true});document.addEventListener("pointerdown",end,{once:true,passive:true});document.addEventListener("visibilitychange",end,{once:true});reduce.addEventListener("change",end,{once:true});timeout=setTimeout(end,1500);
}}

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
