"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const STAFF="11111111-1111-4111-8111-111111111111",ADMIN="22222222-2222-4222-8222-222222222222",CLAIM="33333333-3333-4333-8333-333333333333",USER="44444444-4444-4444-8444-444444444444";
let handler;
global.Deno={env:{get:n=>({SUPABASE_URL:"https://test.supabase.co",SUPABASE_SECRET_KEYS:'{"default":"sb_secret_mock"}',SUPABASE_PUBLISHABLE_KEYS:'{"default":"sb_publishable_mock"}'}[n])},serve:fn=>{handler=fn}};
const loaded=import("../../../supabase/functions/crm-invitations/index.ts");
function send(payload,auth){return handler(new Request("https://test.supabase.co/functions/v1/crm-invitations",{method:"POST",headers:{"Content-Type":"application/json",...(auth?{Authorization:"Bearer test.jwt.with-enough-length"}:{})},body:JSON.stringify(payload)}))}
function res(data,status=200){return Response.json(data,{status})}
test("invitation edge authenticates issue, hashes link, claims once and links only new user",async()=>{
 await loaded;
 let calls=[],claimed=false;
 global.fetch=async(url,o)=>{const body=o.body?JSON.parse(o.body):null;calls.push({url,body,headers:o.headers});
  if(url.endsWith("/auth/v1/user"))return res({id:ADMIN});
  if(url.endsWith("/rpc/crm_issue_staff_invite"))return res({expires_at:"2026-12-21T20:00:00Z",email:"test@example.com"});
  if(url.endsWith("/rpc/crm_claim_staff_invite")){if(claimed)return res(null);claimed=true;return res({staff_id:STAFF,claim_id:CLAIM,email:"test@example.com"})}
  if(url.endsWith("/auth/v1/admin/users"))return res({id:USER});
  if(url.endsWith("/rpc/crm_finish_staff_invite"))return res(true);
  throw Error("unexpected request");
 };
 let r=await send({action:"issue",staff_id:STAFF});assert.equal(r.status,401);assert.equal(calls.length,0);
 r=await send({action:"issue",staff_id:STAFF},true);assert.equal(r.status,200);const issue=await r.json();assert.match(issue.token,/^[0-9a-f]{64}$/);assert.notEqual(calls.at(-1).body.p_hash,issue.token);assert.equal(calls.at(-1).body.p_actor,ADMIN);
 r=await send({action:"activate",token:issue.token,password:"test-only-strong-password"});assert.equal(r.status,200);assert.equal((await r.json()).email,"test@example.com");assert.equal(calls.at(-1).body.p_user,USER);assert.equal(calls.at(-2).headers.apikey,"sb_secret_mock");assert.equal(calls.at(-2).headers.Authorization,undefined);assert.equal(calls.at(-2).body.email_confirm,true);
 r=await send({action:"activate",token:issue.token,password:"test-only-strong-password"});assert.equal(r.status,400);assert.equal(calls.filter(x=>x.url.endsWith("/auth/v1/admin/users")).length,1);
});
test("existing email or Auth rejection never links an existing account",async()=>{
 await loaded;const calls=[];global.fetch=async(url,o)=>{calls.push(url);if(url.endsWith("/rpc/crm_claim_staff_invite"))return res({staff_id:STAFF,claim_id:CLAIM,email:"test@example.com"});if(url.endsWith("/auth/v1/admin/users"))return res({},422);if(url.endsWith("/rpc/crm_release_staff_invite"))return res(true);throw Error("unexpected call");};
 const r=await send({action:"activate",token:"a".repeat(64),password:"test-only-strong-password"});assert.equal(r.status,400);assert(calls.at(-1).endsWith("crm_release_staff_invite"));assert(!calls.some(x=>x.endsWith("crm_finish_staff_invite")));
});
