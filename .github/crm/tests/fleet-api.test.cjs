'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),api=require('../../../api/crm.js');
const own='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',record='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const cookie='__Host-at-crm=test.jwt.access-token-with-enough-length';
Object.assign(process.env,{CRM_ENABLED:'true',SUPABASE_URL:'https://mock.supabase.co',SUPABASE_PUBLISHABLE_KEY:'test-key'});
const response=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json'}});
function mock(admin=false){const calls=[];global.fetch=async(url,o)=>{calls.push({url,method:o.method,body:o.body&&JSON.parse(o.body)});if(url.includes('/auth/v1/user'))return response({id:own});if(url.includes('/crm_admins?'))return response(admin?[{user_id:own}]:[]);if(url.includes('/crm_staff?select=id,user_id'))return response([{id:own,user_id:own,active:true,name:'Worker'}]);if(url.includes('crm_assignments?select=id&id='))return response([]);if(o.method!=='GET')return response([{id:record}]);return response([{id:own,staff_id:own},{id:other,staff_id:other}]);};return calls;}
async function req(action,body){let res={status(n){this.code=n;return this},setHeader(){},json(v){this.body=v;return this}};await api({method:body?'POST':'GET',url:'/api/crm?action='+action,headers:{host:'preview.vercel.app',origin:'https://preview.vercel.app','x-at-crm':'1','content-type':'application/json',cookie},body:body?{action,...body}:undefined},res);return res;}
test('Fleet: worker receives own rows only, cannot spoof staff or select other assignment',async()=>{const calls=mock();let r=await req('ops-data&period=2026-12');assert.equal(r.code,200);for(const k of ['mileage','fuel','availability','assignments'])assert(r.body.data[k].every(x=>x.staff_id===own));assert.equal(r.body.data.staff.length,1);
r=await req('ops-save',{type:'mileage',values:{staff_id:other,entry_date:'2026-01-01',vehicle:'jumper',km_tenths:1125,lift:true,excavator:false,notes:'Test'}});assert.equal(r.code,200);assert.equal(calls.at(-1).body.staff_id,own);
r=await req('ops-save',{type:'mileage',values:{staff_id:other,assignment_id:record,entry_date:'2026-01-01',vehicle:'jumper',km_tenths:1,lift:false,excavator:false}});assert.equal(r.code,400);
r=await req('ops-delete',{type:'mileage',id:record});assert.equal(r.code,200);assert.match(calls.at(-1).url,new RegExp('staff_id=eq.'+own));});
test('Fleet: invalid time, fuel and mileage are rejected; admin may log company fuel',async()=>{const calls=mock(true);let r=await req('ops-save',{type:'availability',values:{staff_id:own,entry_date:'2026-01-01',start_time:'16:00',end_time:'09:00'}});assert.equal(r.code,400);
r=await req('ops-save',{type:'mileage',values:{staff_id:own,entry_date:'2026-01-01',vehicle:'none',km_tenths:5,lift:true,excavator:false}});assert.equal(r.code,400);
r=await req('ops-save',{type:'fuel',values:{entry_date:'2026-01-01',vehicle:'excavator',amount_cents:0}});assert.equal(r.code,400);
r=await req('ops-save',{type:'fuel',values:{entry_date:'2026-01-01',vehicle:'excavator',amount_cents:35000,liters_hundredths:5000}});assert.equal(r.code,200);assert.equal(calls.at(-1).body.staff_id,null);});
test('Dispatch: worker can report own response and odometer, admin cannot impersonate worker',async()=>{const calls=mock();let r=await req('ops-drive',{drive:'start',vehicle:'jumper',odometer:123456,assignment_id:record,staff_id:other});assert.equal(r.code,200);assert.equal(calls.at(-1).body.p_odometer,123456);assert.equal(calls.at(-1).body.p_staff_id,undefined);
r=await req('ops-drive',{drive:'end',odometer:123498});assert.equal(r.code,200);assert.equal(calls.at(-1).body.p_action,'end');
assert.equal((await req('ops-drive',{drive:'end',odometer:-1})).code,400);
r=await req('ops-respond',{id:record,revision:1,response:'available',staff_id:other});assert.equal(r.code,200);assert.equal(calls.at(-1).body.p_response,'available');
assert.equal((await req('ops-respond',{id:record,revision:0,response:'available'})).code,400);
assert.equal((await req('team-complete',{id:record,notes:'Done'})).code,200);
assert.equal((await req('ops-close-offer',{id:record})).code,403);
mock(true);assert.equal((await req('ops-drive',{drive:'end',odometer:123498})).code,403);assert.equal((await req('ops-respond',{id:record,revision:1,response:'available'})).code,403);assert.equal((await req('team-complete',{id:record})).code,403);assert.equal((await req('ops-close-offer',{id:record})).code,200);});
