"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crm=require("../../../api/crm.js");
const ID="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TOKEN="test.jwt.token-with-enough-length";
const defaults={host:"preview.vercel.app",origin:"https://preview.vercel.app","x-at-crm":"1","sec-fetch-site":"same-origin","content-type":"application/json","x-forwarded-for":"192.0.2.1"};
const cookie="__Host-at-crm="+TOKEN;
const opts=(method,action,body={},headers={})=>({method,url:"/api/crm?action="+action,body:{action,...body},headers:{...defaults,...headers}});
async function send(req){const r={headers:{},code:0,body:null,setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(b){this.body=b;return this}};await crm(req,r);return r;}
function response(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});}
function enabled(){Object.assign(process.env,{CRM_ENABLED:"true",SUPABASE_URL:"https://mock.supabase.co",SUPABASE_PUBLISHABLE_KEY:"test-key"});}
function mockFetch({member=true,rows=[]}={}){const calls=[];global.fetch=async(url,o)=>{calls.push({url,method:o.method,headers:o.headers,body:o.body});
 if(url.includes("/auth/v1/token"))return response({access_token:TOKEN,expires_in:3600});
 if(url.includes("/auth/v1/user"))return response({id:ID});
 if(url.includes("crm_admins"))return response(member?[{user_id:ID}]:[]);
 if(url.includes("/rpc/crm_convert_lead"))return response({client_id:ID,job_id:ID});
 if(o.method==="POST"||o.method==="PATCH")return response([{id:ID}]);
 return response(rows);
};return calls;}
test("CRM API: inactive, authorization, valid login and mutations",async()=>{
 delete process.env.CRM_ENABLED;
 let r=await send(opts("GET","session"));assert.deepEqual(r.body,{configured:false,authenticated:false});
 r=await send(opts("GET","data"));assert.equal(r.code,503);
 enabled();
 const calls=mockFetch();
 r=await send(opts("GET","data"));assert.equal(r.code,401);assert.equal(calls.length,0);
 r=await send(opts("POST","login",{email:"test@example.com",password:"secret"},{origin:"https://evil.example"}));assert.equal(r.code,403);assert.equal(calls.length,0);
 r=await send(opts("POST","login",{email:"test@example.com",password:"secret"}));assert.equal(r.code,200);assert.match(r.headers["Set-Cookie"],/HttpOnly; Secure; SameSite=Strict/);assert(!JSON.stringify(r.body).includes(TOKEN));
 r=await send(opts("GET","data",{},{cookie}));assert.equal(r.code,200);assert.deepEqual(Object.keys(r.body.data),["leads","clients","jobs","payments"]);assert.equal(calls.filter(x=>x.url.includes("/rest/v1/crm_")&&!x.url.includes("crm_admins")).length,4);
 r=await send(opts("POST","create",{type:"payments",values:{job_id:ID,amount_cents:-1,paid_on:"2026-12-20",method:"Gotówka",status:"received",notes:""}},{cookie}));assert.equal(r.code,400);
 r=await send(opts("POST","create",{type:"clients",values:{name:"Test",email:"",phone:"",city:"",notes:"",user_id:"unexpected"}},{cookie}));assert.equal(r.code,200);const payload=JSON.parse(calls.at(-1).body);assert.equal(payload.name,"Test");assert.equal(payload.user_id,undefined);
 r=await send(opts("POST","convert",{id:ID},{cookie}));assert.equal(r.code,200);assert.match(calls.at(-1).url,/crm_convert_lead$/);
 r=await send(opts("POST","logout",{},{cookie}));assert.equal(r.code,200);assert.match(r.headers["Set-Cookie"],/Max-Age=0/);
 mockFetch({member:false});
 r=await send(opts("GET","data",{},{cookie}));assert.equal(r.code,403);
 r=await send(opts("POST","login",{email:"test@example.com",password:"secret"}));assert.equal(r.code,403);assert.equal(r.headers["Set-Cookie"],undefined);
});
test("Worker cannot read admin data, other costs or manage staff, but can clock",async()=>{
 enabled();const calls=[];global.fetch=async(url,o)=>{
 calls.push(url);
 if(url.includes("/auth/v1/token"))return response({access_token:TOKEN,expires_in:3600});
 if(url.includes("/auth/v1/user"))return response({id:ID});
 if(url.includes("crm_admins"))return response([]);
 if(url.includes("crm_staff?select=id,user_id"))return response([{id:ID,user_id:ID,name:"Test worker",active:true}]);
 if(url.includes("/rpc/crm_clock")||url.includes("/rpc/crm_start_with_mileage"))return response(ID);
 if(url.includes("crm_staff_rates"))return response([{staff_id:ID,rate_cents:2500},{staff_id:"other",rate_cents:99900}]);
 if(url.includes("crm_time_entries"))return response([{id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",staff_id:ID},{id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",staff_id:"other"}]);
 if(url.includes("crm_time_costs"))return response([{entry_id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",rate_cents:2500},{entry_id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",rate_cents:99900}]);
 return response([]);
 };
 let r=await send(opts("POST","login",{email:"worker@example.com",password:"secret"}));assert.equal(r.body.role,"worker");
 r=await send(opts("GET","team-data",{},{cookie}));assert.equal(r.code,200);assert.deepEqual(Object.keys(r.body.data),["staff","assignments","entries","completions","rates","costs","hour_receipts"]);assert.deepEqual(r.body.data.rates,[{staff_id:ID,rate_cents:2500}]);assert.deepEqual(r.body.data.costs,[{entry_id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",rate_cents:2500}]);assert.equal(r.body.data.entries.length,1);assert(!calls.some(x=>/crm_jobs|crm_clients|crm_payments/.test(x)));
 r=await send(opts("GET","data",{},{cookie}));assert.equal(r.code,403);
 r=await send(opts("POST","team-review",{id:ID,status:"approved"},{cookie}));assert.equal(r.code,403);
 r=await send(opts("POST","delete",{type:"jobs",id:ID},{cookie}));assert.equal(r.code,403);assert(!calls.some(x=>x.includes("crm_delete_record")));
 r=await send(opts("POST","team-staff",{values:{}},{cookie}));assert.equal(r.code,403);
 r=await send(opts("POST","team-clock",{clock:"start",assignment_id:ID},{cookie}));assert.equal(r.code,409);
 r=await send(opts("POST","team-clock",{clock:"start",assignment_id:ID,vehicle:"transporter"},{cookie}));assert.equal(r.code,409);
 r=await send(opts("POST","team-clock",{clock:"start",assignment_id:ID,vehicle:"transporter",driver:true},{cookie}));assert.equal(r.code,200);
 assert(calls.at(-1).includes("/rpc/crm_start_with_mileage"));
});
test("Payment allocation cannot exceed the received amount",async()=>{
 enabled();mockFetch();
 const values={job_id:ID,amount_cents:10000,materials_cents:12000,paid_on:"2026-12-20",method:"Gotówka",status:"received",notes:""};
 let r=await send(opts("POST","create",{type:"payments",values},{cookie}));assert.equal(r.code,400);
 values.materials_cents=7000;r=await send(opts("POST","create",{type:"payments",values},{cookie}));assert.equal(r.code,200);
});
test("Staff directory saves validated contact details and position",async()=>{
 enabled();const calls=mockFetch();
 const values={name:"Test profile",user_id:"",active:true,rate_cents:3000,phone:"000000000",email:"staff@example.com",position:"foreman"};
 let r=await send(opts("POST","team-staff",{id:ID,values},{cookie}));assert.equal(r.code,200);
 assert(calls.at(-1).url.includes("/rpc/crm_save_staff_profile"));assert.equal(JSON.parse(calls.at(-1).body).p_position,"foreman");
 values.position="admin";r=await send(opts("POST","team-staff",{id:ID,values},{cookie}));assert.equal(r.code,400);
 values.position="worker";values.email="not-email";r=await send(opts("POST","team-staff",{id:ID,values},{cookie}));assert.equal(r.code,400);
});
test("Manager with individual settlement has a truly null hourly rate",async()=>{
 enabled();const calls=mockFetch();
 const values={name:"Test manager",user_id:"",active:true,rate_cents:null,phone:"",email:"",position:"manager"};
 let r=await send(opts("POST","team-staff",{values},{cookie}));assert.equal(r.code,200);
 const payload=JSON.parse(calls.at(-1).body);assert.equal(payload.p_rate,null);assert.equal(payload.p_position,"manager");
});
test("Invitation API protects creation and validates activation",async()=>{
 enabled();const invite="a".repeat(64);let fetches=[];
 global.fetch=async(url,o)=>{fetches.push(url);
 if(url.includes("/auth/v1/user"))return response({id:ID});
 if(url.includes("crm_admins"))return response([{user_id:ID}]);
 if(url.includes("/functions/v1/crm-invitations"))return response({ok:true,token:invite,email:"test@example.com"});
 return response([]);
 };
 let r=await send(opts("POST","team-invite",{id:ID}));assert.equal(r.code,401);
 r=await send(opts("POST","team-invite",{id:ID},{cookie}));assert.equal(r.code,200);assert.equal(r.body.token,invite);
 r=await send(opts("POST","invite-activate",{token:invite,password:"short"}));assert.equal(r.code,400);
 r=await send(opts("POST","invite-activate",{token:invite,password:"test-only-strong-password"},{origin:"https://evil.example"}));assert.equal(r.code,403);
 r=await send(opts("POST","invite-activate",{token:invite,password:"test-only-strong-password"}));assert.equal(r.code,200);assert.equal(r.headers["Set-Cookie"],undefined);assert.equal(r.body.token,undefined);
});

test("Admin deletion is validated and protects linked history",async()=>{
 enabled();let result="deleted",calls=[];
 global.fetch=async(url,o)=>{calls.push(url);if(url.includes("/auth/v1/user"))return response({id:ID});if(url.includes("crm_admins"))return response([{user_id:ID}]);if(url.includes("crm_delete_record"))return response(result);return response([]);};
 let r=await send(opts("POST","delete",{type:"jobs",id:ID},{cookie}));assert.equal(r.code,200);assert(calls.at(-1).endsWith("crm_delete_record"));
 result="protected";r=await send(opts("POST","delete",{type:"assignments",id:ID},{cookie}));assert.equal(r.code,409);
 result="missing";r=await send(opts("POST","delete",{type:"jobs",id:ID},{cookie}));assert.equal(r.code,404);
 r=await send(opts("POST","delete",{type:"payments",id:ID},{cookie}));assert.equal(r.code,400);
 r=await send(opts("POST","delete",{type:"jobs",id:"bad"},{cookie}));assert.equal(r.code,400);
});
