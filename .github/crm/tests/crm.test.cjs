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
