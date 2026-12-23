'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crm=require('../../../api/crm.js');
const ID='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',JWT='test.jwt.access-token-with-enough-length',REFRESH='test-refresh-token-1234567890';
const defaultHeaders={host:'preview.vercel.app',origin:'https://preview.vercel.app','x-at-crm':'1','sec-fetch-site':'same-origin','content-type':'application/json','x-forwarded-for':'192.0.2.222'};
const request=async(action,body,headers={})=>{const method=body===undefined?'GET':'POST',req={method,url:'/api/crm?action='+action,headers:{...defaultHeaders,...headers},body:{action,...body}};const res={code:0,body:null,headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(b){this.body=b;return this}};await crm(req,res);return res;};
const response=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json'}});
function mock(admin=false){const calls=[];global.fetch=async(url,o)=>{calls.push({url,body:o.body,headers:o.headers});if(url.includes('/auth/v1/token'))return response({access_token:JWT,refresh_token:REFRESH,expires_in:3600});if(url.includes('/auth/v1/user'))return response({id:ID});if(url.includes('crm_admins'))return response(admin?[{user_id:ID}]:[]);if(url.includes('crm_staff?select=id,user_id'))return response([{id:ID,user_id:ID,name:'Worker',active:true}]);if(url.includes('crm_availability?on_conflict'))return response([{id:ID,...JSON.parse(o.body)}]);if(url.includes('crm_settle_hours'))return response({id:ID,amount_cents:JSON.parse(o.body).p_expected_cents,seconds:3600,entry_count:1,queued:1});if(url.includes('crm_mobile_push_register'))return response(true);if(url.includes('crm_mobile_push_key'))return response('p'.repeat(87));return response([]);};return calls;}
const access={cookie:'__Host-at-crm='+JWT};const refresh={cookie:'__Host-at-crm-refresh='+REFRESH};
Object.assign(process.env,{CRM_ENABLED:'true',SUPABASE_URL:'https://mock.supabase.co',SUPABASE_PUBLISHABLE_KEY:'test'});
test('mobile authentication persists only in protected cookies; role is checked',async()=>{mock();const r=await request('mobile-login',{email:'test@example.com',password:'secret',expected_role:'worker'});assert.equal(r.code,200);assert.equal(r.body.role,'worker');assert.equal(r.headers['Set-Cookie'].length,2);assert(r.headers['Set-Cookie'].every(x=>x.includes('HttpOnly; Secure; SameSite=Strict')));assert(!JSON.stringify(r.body).includes(REFRESH));const wrong=await request('mobile-login',{email:'test@example.com',password:'secret',expected_role:'admin'});assert.equal(wrong.code,403);assert.equal(wrong.headers['Set-Cookie'],undefined);const rr=await request('mobile-refresh',{},refresh);assert.equal(rr.code,200);assert.equal(rr.headers['Set-Cookie'].length,2);const csrf=await request('mobile-refresh',{}, {...refresh,origin:'https://other.invalid'});assert.equal(csrf.code,403);});
test('mobile worker receives only RLS-filtered staff, rates, time, assignments, costs and cannot assign',async()=>{const calls=mock();const r=await request('mobile-data',undefined,access);assert.equal(r.code,200);assert.deepEqual(Object.keys(r.body.data),['staff','assignments','entries','completions','rates','costs','hour_receipts','availability']);assert(!calls.some(x=>/crm_jobs|crm_clients|crm_payments|crm_leads/.test(x.url)));assert.equal((await request('team-assign',{values:{}},access)).code,403);});
test('mobile push endpoint is allowlisted; role is derived from server; public key only',async()=>{const calls=mock();let r=await request('mobile-push-register',{endpoint:'https://internal.invalid/secret',keys:{p256dh:'a'.repeat(87),auth:'b'.repeat(22)}},access);assert.equal(r.code,400);assert(!calls.some(x=>x.url.includes('crm_mobile_push_register')));r=await request('mobile-push-register',{endpoint:'https://fcm.googleapis.com/fcm/send/test',keys:{p256dh:'a'.repeat(87),auth:'b'.repeat(22)},p_role:'admin'},access);assert.equal(r.code,200);assert.equal(JSON.parse(calls.at(-1).body).p_role,'worker');r=await request('mobile-push-key',undefined,access);assert.equal(r.body.key.length,87);});

test('availability quick-save owns the staff identity and validates time and days; push diagnostics allow only safe fields',async()=>{
 const calls=mock(),date=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});
 let r=await request('availability-set',{date,available:true,start_time:'15:00',end_time:'20:00',staff_id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'},access);
 assert.equal(r.code,200);assert.equal(r.body.record.staff_id,ID);assert.equal(r.body.record.start_time,'15:00');
 r=await request('availability-set',{date,available:false,start_time:'15:00',end_time:'20:00'},access);
 assert.equal(r.code,200);assert.equal(r.body.record.available,false);assert.equal(r.body.record.start_time,null);
 assert.equal((await request('availability-set',{date,available:true,start_time:'20:00',end_time:'15:00'},access)).code,400);
 assert.equal((await request('availability-set',{date:'2000-01-01',available:true},access)).code,400);
 assert.equal((await request('mobile-push-diagnostic',{stage:'subscribe',permission:'granted',error:''},access)).code,200);
 assert.equal(JSON.parse(calls.at(-1).body).p_role,'worker');
 assert.equal((await request('mobile-push-diagnostic',{stage:'subscribe',permission:'granted',error:'secret arbitrary text'},access)).code,400);
 mock(true);assert.equal((await request('availability-set',{date,available:true},access)).code,403);
});
test('foreground inbox is worker-only and reads only own responses',async()=>{
 const calls=mock();let r=await request('mobile-offers',undefined,access);assert.equal(r.code,200);assert.deepEqual(r.body.offers,[]);assert(calls.some(c=>c.url.includes('crm_job_offers?select=id,title,city,scheduled_date,scheduled_time,is_open,revision')));assert(!calls.some(c=>c.url.includes('/crm_jobs?')));
 mock(true);r=await request('mobile-offers',undefined,access);assert.equal(r.code,403);
});

test('external contractor is a distinct position without administrator privilege',async()=>{const calls=mock(true);const values={name:'Zewnętrzny test',position:'contractor',phone:'',email:'',active:true,rate_cents:null};const r=await request('team-staff',{values},access);assert.equal(r.code,200);const payload=JSON.parse(calls.find(c=>c.url.includes('crm_save_staff_profile')).body);assert.equal(payload.p_position,'contractor');assert.equal(payload.p_rate,null);assert.equal(payload.p_user,null);mock(false);assert.equal((await request('team-staff',{values},access)).code,403);});

test('equipment list uses authenticated RPC; worker cannot edit inventory or excuse missing tool',async()=>{
 const calls=[];let admin=false;
 global.fetch=async(url,o)=>{calls.push({url,body:o.body,headers:o.headers});if(url.includes('/auth/v1/user'))return response({id:ID});if(url.includes('crm_admins'))return response(admin?[{user_id:ID}]:[]);if(url.includes('crm_staff?select=id,user_id'))return response([{id:ID,user_id:ID,name:'Worker',active:true}]);if(url.includes('crm_equipment_state'))return response({role:admin?'admin':'worker',inventory:[],work:[],checks:[],events:[]});if(url.includes('crm_equipment_change'))return response(true);if(url.includes('crm_complete_with_mileage'))return response({message:'crm_equipment_required'},400);if(url.includes('crm_clock'))return response(ID);return response([])};
 const v={vehicle:'jumper',job_id:ID,work_date:'2026-12-22',items:[{id:ID,returned:0}],notes:'Brak wiertarki'};
 assert.equal((await request('equipment-state',undefined,access)).code,200);
 assert.equal((await request('equipment-change',{operation:'item-save',values:{vehicle:'jumper',name:'Wiertarka',quantity:1}},access)).code,403);
 assert.equal((await request('equipment-change',{operation:'resolve',values:v},access)).code,403);
 assert.equal((await request('equipment-change',{operation:'submit',values:{...v,items:[{id:ID,returned:-1}]}},access)).code,400);
 assert.equal((await request('equipment-change',{operation:'submit',values:v},access)).code,200);
 assert.equal(JSON.parse(calls.at(-1).body).p_values.items[0].returned,0);
 assert.equal((await request('team-complete',{id:ID,notes:''},access)).code,409);
 assert.equal((await request('team-clock',{clock:'stop',assignment_id:ID},access)).code,200);
 admin=true;
 assert.equal((await request('equipment-change',{operation:'item-save',values:{vehicle:'jumper',name:'Wiertarka',quantity:2}},access)).code,200);
 assert.equal((await request('equipment-change',{operation:'resolve',values:v},access)).code,200);
});

test('hour payout is admin-only, confirms exact selected values and rejects duplicates',async()=>{
 const body={entries:[ID],amount_cents:2700,confirmed:true};
 let calls=mock();assert.equal((await request('team-settle-hours',body,access)).code,403);assert(!calls.some(c=>c.url.includes('crm_settle_hours')));
 calls=mock(true);assert.equal((await request('team-settle-hours',{...body,confirmed:false},access)).code,400);
 assert.equal((await request('team-settle-hours',{...body,entries:[ID,ID]},access)).code,400);
 const r=await request('team-settle-hours',body,access);assert.equal(r.code,200);assert.equal(r.body.receipt.amount_cents,2700);
 assert.deepEqual(JSON.parse(calls.at(-1).body),{p_entries:[ID],p_expected_cents:2700});
});
