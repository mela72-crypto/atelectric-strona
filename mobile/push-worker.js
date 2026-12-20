'use strict';
// No financial, staff, client, or authentication data is stored in this worker.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
 let d={};try{d=e.data?.json()||{};}catch{}
 e.waitUntil(self.registration.showNotification('A.T.-ELECTRIC',{
  body:typeof d.body==='string'?d.body.slice(0,200):'Masz nowe powiadomienie. Otwórz aplikację.',
  tag:typeof d.tag==='string'?d.tag.slice(0,150):'at-electric',icon:new URL('icon-192.png',self.registration.scope).href,badge:new URL('icon-192.png',self.registration.scope).href,
  data:{url:self.registration.scope},renotify:false
 }));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();const url=self.registration.scope;
 e.waitUntil((async()=>{const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const w of windows){if(w.url.startsWith(url)){await w.focus();return;}}await self.clients.openWindow(url);})());
});
