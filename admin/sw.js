'use strict';
// No CRM data or authenticated responses are cached. This worker provides install scope only.
self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
