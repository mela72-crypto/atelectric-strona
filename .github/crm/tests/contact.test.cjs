"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),Module=require("node:module");
const original=Module._load;
let mails=0, captures=0, captured;
Module._load=function(name,...args){if(name==="nodemailer")return {createTransport:()=>({sendMail:async()=>{mails++;return {accepted:["test"]}},close(){}})};return original.call(this,name,...args)};
const contact=require("../../../api/contact.js");
Module._load=original;
process.env.SMTP_APP_PASSWORD="fake";process.env.CRM_ENABLED="true";process.env.CRM_CAPTURE_ENABLED="true";process.env.SUPABASE_URL="https://mock.supabase.co";process.env.SUPABASE_SERVICE_ROLE_KEY="fake-server-key";
global.fetch=async(url,options)=>{captures++;captured=JSON.parse(options.body);return {ok:true,status:201};};
async function send(ip){
 const req={method:"POST",headers:{origin:"https://www.atelectric.pl","x-at-contact":"1","sec-fetch-site":"same-origin","content-type":"application/json","x-forwarded-for":ip},body:{page:"elektryk-powidz.html",email:"test@example.com",fields:[["Imię lub firma","Próba testowa"],["Miejscowość","Powidz"],["Usługa","Pomiary"]]}};
 const r={code:0,body:null,setHeader(){},status(n){this.code=n;return this},json(b){this.body=b;return this}};await contact(req,r);return r;
}
test("Capture off in preview; optional production capture; email survives CRM failure",async()=>{
 process.env.VERCEL_ENV="preview";
 let r=await send("192.0.2.1");assert.equal(r.code,200);assert.equal(mails,1);assert.equal(captures,0);
 process.env.VERCEL_ENV="production";r=await send("192.0.2.2");assert.equal(r.code,200);assert.equal(mails,2);assert.equal(captures,1);assert.equal(captured.source,"website");assert.equal(captured.city,"Powidz");assert.equal(captured.name,"Próba testowa");
 global.fetch=async()=>{throw Error("mock failure")};r=await send("192.0.2.3");assert.equal(r.code,200);assert.equal(mails,3);
});
