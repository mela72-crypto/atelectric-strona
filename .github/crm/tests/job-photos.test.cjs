'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crm=require('../../../api/crm.js');
const ID='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',JWT='test.jwt.access-token-with-enough-length';
const img=Buffer.from([255,216,255,...Array(35).fill(1),255,217]),file=require('node:crypto').createHash('sha256').update(img).digest('hex')+'.jpg';
Object.assign(process.env,{CRM_ENABLED:'true',SUPABASE_URL:'https://mock.supabase.co',SUPABASE_PUBLISHABLE_KEY:'test'});
function response(v,status=200){return new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json'}})}
function mock({admin=false,allow=true,items=[],required=true,uploadable=true}={}){
 const calls=[];global.fetch=async(url,o)=>{
  calls.push({url,method:o.method,body:o.body,headers:o.headers});
  if(url.includes('/auth/v1/user'))return response({id:ID});
  if(url.includes('crm_admins'))return response(admin?[{user_id:ID}]:[]);
  if(url.includes('crm_staff?select=id,user_id'))return response([{id:ID,user_id:ID,name:'Worker',active:true}]);
  if(url.includes('rpc/crm_job_photo_state'))return allow&&JSON.parse(o.body).p_job===ID?response({job_id:ID,title:'Test',required,ready:!required,can_upload:uploadable,items}):response({message:'not authorized'},403);
  if(url.includes('/storage/v1/object/'))return o.method==='POST'?response({Key:'saved'}):new Response(img,{headers:{'Content-Type':'image/jpeg'}});
  if(url.includes('rpc/crm_complete_with_mileage')||url.includes('crm_time_entries?id=eq.'))return response({message:'crm_photos_required'},400);
  if(url.includes('crm_jobs?id=eq.'))return response([{id:ID,photo_required:true}]);
  return response([]);
 };
 return calls;
}
async function request(action,body,query='',headers={}){
 const method=body===undefined?'GET':'POST';
 const req={method,url:'/api/crm?action='+action+query,headers:{host:'preview.vercel.app',origin:'https://preview.vercel.app','x-at-crm':'1','sec-fetch-site':'same-origin','content-type':'application/json',cookie:'__Host-at-crm='+JWT,...headers},body:{action,...body}};
 const r={code:0,body:null,headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(b){this.body=b;return this},end(b){this.body=b;return this}};
 await crm(req,r);return r;
}
test('assigned user uploads only validated JPG in an allowed stage; token belongs to caller',async()=>{
 const calls=mock();const r=await request('job-photo-upload',{job:ID,stage:'before',image:img.toString('base64')});assert.equal(r.code,200);
 const post=calls.find(x=>x.url.includes('/storage/'));assert(post.url.endsWith(ID+'/before/'+file));assert.equal(post.headers.Authorization,'Bearer '+JWT);assert.equal(post.headers['x-upsert'],'false');assert.deepEqual(post.body,img);
 for(const body of [{job:OTHER,stage:'before',image:img.toString('base64')},{job:ID,stage:'../after',image:img.toString('base64')},{job:ID,stage:'after',image:'abcd' }]){let n=calls.filter(x=>x.url.includes('/storage/')).length;assert((await request('job-photo-upload',body)).code>=400);assert.equal(calls.filter(x=>x.url.includes('/storage/')).length,n);}
 assert.equal((await request('job-photo-upload',{job:ID,stage:'before',image:img.toString('base64')},'',{origin:'https://evil.invalid'})).code,403);
});
test('gallery denies unassigned jobs, duplicate uploads, and closed jobs',async()=>{
 let calls=mock({allow:false});assert.equal((await request('job-photo-state',undefined,'&job='+ID)).code,403);
 assert.equal((await request('job-photo-view',undefined,'&job='+ID+'&stage=before&file='+file)).code,403);assert(!calls.some(x=>x.url.includes('/storage/')));
 calls=mock({items:[{stage:'before',file}]});assert.equal((await request('job-photo-upload',{job:ID,stage:'after',image:img.toString('base64')})).code,409);assert(!calls.some(x=>x.url.includes('/storage/')));
 mock({uploadable:false});assert.equal((await request('job-photo-upload',{job:ID,stage:'before',image:img.toString('base64')})).code,409);
});
test('private image delivered only after membership check, never public URL',async()=>{
 const calls=mock({items:[{stage:'before',file}]});const r=await request('job-photo-view',undefined,'&job='+ID+'&stage=before&file='+file);
 assert.equal(r.code,200);assert.equal(r.headers['Content-Type'],'image/jpeg');assert.match(r.headers['Cache-Control'],/no-store/);assert.deepEqual(r.body,img);
 assert(calls.some(x=>x.url.includes('/object/authenticated/crm-job-photos/')));
 assert.equal((await request('job-photo-view',undefined,'&job='+ID+'&stage=after&file='+file)).code,404);
});
test('only admin can activate photo requirement and missing photos yield a clear error',async()=>{
 mock();assert.equal((await request('job-photo-enable',{job:ID})).code,403);
 mock({admin:true,required:false});assert.equal((await request('job-photo-enable',{job:ID})).code,200);
 const r=await request('team-review',{id:ID,status:'approved'});assert.equal(r.code,409);assert.match(r.body.message,/dokumentacji zdjęciowej/);
});
