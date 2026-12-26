'use strict';

// Local only. NODE_PATH may point at an external installation of
// @electric-sql/pglite. All migrations run against a fresh in-memory database.
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { createHmac, randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const ts = require('typescript');
const path = require('node:path');
const root = path.join(__dirname,'..');
const config = { branch:'br_test', auth:true };
let db;
function load(file) {
  const mod = { exports:{} };
  const source = readFileSync(path.join(root,file),'utf8');
  const code = ts.transpileModule(source, { compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022 } }).outputText;
  const mocks = {
    'node:crypto':require('node:crypto'),
    '@/lib/supabase/server':{ createSupabaseServiceClient:()=>db },
    '@/app/admin/auth':{ isAdminAuthenticated:async()=>config.auth },
    '@/lib/branch':{ getAdminBranchId:async()=>config.branch },
    'next/cache':{ revalidatePath(){} },
  };
  const requireLocal = name => mocks[name] || load((name.startsWith('@/') ? 'src/'+name.slice(2) : path.join(path.dirname(file),name))+'.ts');
  new Function('exports','require','process',code)(mod.exports,requireLocal,{env:{JWT_SECRET:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture'}});
  return mod.exports;
}
const { POST } = load('src/app/api/secretary/route.ts');
async function call(cmd, secret='fixture') {
  const body=JSON.stringify({...cmd,at:Date.now()});
  const signature=createHmac('sha256',secret).update('tree-secretary-v1\n'+body).digest('hex');
  const r=await POST(new Request('https://example.invalid/tree/api/secretary',{method:'POST',headers:{'content-type':'application/json','x-tree-signature':signature},body}));
  return {status:r.status,...await r.json()};
}
const command = input => ({ input, owner:'fixture-owner',branch:'br_test',requestId:randomUUID() });
async function prepare(input) {
  const cmd=command(input), preview=await call(cmd);
  assert(preview.review?.revision,JSON.stringify(preview));
  return {...cmd,confirmed:true,revision:preview.review.revision};
}
async function apply(input) {
  const cmd=await prepare(input);
  const result=await call(cmd);
  assert.equal(result.verified,true,JSON.stringify({input,result}));
  return {cmd,result};
}

async function main(){
  const pg=new PGlite();
  try {
    const dir=path.join(root,'supabase/migrations');
    const migration=id=>readFileSync(path.join(dir,readdirSync(dir).find(f=>f.startsWith(id+'_'))),'utf8');
    await pg.exec('create role anon; create role authenticated; create role service_role;');
    await pg.exec(migration('0001').split('alter publication')[0]);
    await pg.exec(migration('0003')+migration('0005')+migration('0006')+migration('0007').split('alter publication')[0]);
    await pg.exec(migration('0009')+migration('0010')+migration('0012')+migration('0035').split('update public.village_buildings')[0]);
    await pg.exec('alter table garden_suggestions add column reply_seen boolean default true;');
    await pg.exec(migration('0040')+migration('0047')+migration('0048')+migration('0051'));
    await pg.exec(migration('0037').split('-- 출제 쿼리')[0]);
    await pg.exec(`
      create table village_settings(id uuid primary key default gen_random_uuid(),season text,created_at timestamptz default now(), updated_at timestamptz);
      insert into village_settings(season) values('여름');
      create table village_buildings(id uuid primary key,name text,position_top text,position_left text,position_right text,size text,
        rotation numeric,description text,is_ready boolean,is_visible boolean,updated_at timestamptz);
      insert into village_buildings(id,name,size) values ('12000000-0000-4000-8000-000000000001','가상 빌딩','25%');
      create table garden_tree_stages(stage integer primary key,scale numeric,offset_x numeric,offset_y numeric,updated_at timestamptz);
      insert into garden_tree_stages(stage,scale) values(2,1);
      create table monster_stage_images(species_id uuid,stage int,stage_name text,required_exp int,updated_at timestamptz);
      insert into monster_stage_images(species_id,stage,stage_name) values('13000000-0000-4000-8000-000000000001',2,'가상 단계');
      create table monster_species(id uuid,name text,description text,hide_name boolean,display_order int,is_active boolean,updated_at timestamptz);
      insert into monster_species(id,name) values ('14000000-0000-4000-8000-000000000001','가상종');
      create table garden_avatar_gallery(id uuid,label text,active boolean,price int,is_style_ref boolean,position jsonb);
      insert into garden_avatar_gallery(id,label) values ('15000000-0000-4000-8000-000000000001','가상 아이템');
      create table decoration_items(id uuid,name text,category text,price int,default_width_percent numeric,is_active boolean,updated_at timestamptz);
      insert into decoration_items(id,name) values ('16000000-0000-4000-8000-000000000001','가상 소품');
    `);
    const student='10000000-0000-4000-8000-000000000001';
    const foreign='40000000-0000-4000-8000-000000000004';
    await pg.exec(`
      insert into garden_students(id,name,branch_id,total_points) values
        ('${student}','가상별','br_test',400), ('${foreign}','가상별','br_else',900);
      insert into shop_requests(id,student_id,branch_id,student_name_snapshot,product_url,point_cost) values
        ('20000000-0000-4000-8000-000000000002','${student}','br_test','가상별','gift-card:cu:5000',50),
        ('21000000-0000-4000-8000-000000000002','${student}','br_test','가상별','https://example.invalid/item',10);
      insert into garden_suggestions(id,branch_id,title,body,student_name_snapshot,category)
        values ('30000000-0000-4000-8000-000000000003','br_test','가상 건의','학원','익명','etc');
      insert into garden_admin_alerts(branch_id,student_id,type,threshold) values('br_test','${student}','test',7);
    `);
    let hideResult=false;
    db={
      from(table){
        let cols='*', order='', limit='', where=[], params=[];
        return {
          select(s){cols=s;return this;},
          eq(c,v){params.push(v);where.push(c+'=$'+params.length);return this;},
          in(c,vs){where.push(c+' in ('+vs.map(v=>'$'+params.push(v)).join(',')+')');return this;},
          order(c,{ascending=true}={}){order=' order by '+c+(ascending?'':' desc');return this;},
          limit(n){limit=' limit '+n;return this;},
          async then(ok,bad){
            try{
              const {rows}=await pg.query('select coalesce(jsonb_agg(to_jsonb(t)),\'[]\') as result from (select '+cols+' from '+table+(where.length?' where '+where.join(' and '):'')+order+limit+') t',params);
              ok({data:hideResult && table==='garden_students'?[]:rows[0].result});
            }catch(e){console.error(e.message);bad(e);}
          }
        };
      },
      async rpc(fn,{p_id,p_branch,p_revision,p_op,p_snapshot,p_args}){
        assert.equal(fn,'garden_secretary_apply');
        try{
          const {rows}=await pg.query('select garden_secretary_apply($1,$2,$3,$4,$5,$6) as result',
            [p_id,p_branch,p_revision,p_op,JSON.stringify(p_snapshot),JSON.stringify(p_args)]);
          return {data:rows[0].result};
        }catch(err){console.error('RPC failed',err.message,err.where);throw err;}
      }
    };
    const balance=async id=>(await pg.query('select total_points from garden_students where id=$1',[id])).rows[0].total_points;
    const target={name:'가상별'};
    const shop={...target,id:'20000000'};
    const denied=command({op:'shop.list'});
    assert.equal((await call(denied,'wrong')).status,403);
    assert.equal((await call({...denied,branch:'br_else'})).status,403);
    config.auth=false; assert.equal((await call(denied)).status,403);config.auth=true;
    assert.match((await call(denied)).reply,/CU/);
    assert.equal((await call(command({op:'shop.approve',...target}))).status,409);
    const cmd=await prepare({op:'shop.approve',...shop});
    assert.equal(await balance(student),400);
    assert.equal((await call({...cmd,revision:'0'.repeat(64)})).status,409);
    const reordered={...cmd,input:Object.fromEntries(Object.entries(cmd.input).reverse())};
    const responses=await Promise.all([call(cmd),call(reordered)]);
    assert(responses.every(r=>r.verified),JSON.stringify(responses));
    assert.equal(await balance(student),350);
    hideResult=true;
    assert.equal((await call(cmd)).status,409);
    hideResult=false;
    await apply({op:'shop.cancel',...shop});
    assert.equal(await balance(student),400);
    assert.equal((await call(cmd)).status,409);
    const stale=await prepare({op:'points.add',names:['가상별'],delta:7});
    await apply({op:'student.class',...target,className:'시험반'});
    assert.equal((await call(stale)).status,409);
    const points=await apply({op:'points.add',names:['가상별'],delta:7});
    assert.equal((await call(points.cmd)).verified,true);
    const pending=(await pg.query('select id from garden_pending_points')).rows;
    assert.equal(pending.length,1);
    await apply({op:'points.cancel',id:pending[0].id.slice(0,8)});
    await apply({op:'student.harvest',...target});
    assert.equal(await balance(student),130);
    await apply({op:'shop.approve',id:'21000000'});
    await apply({op:'shop.ship',id:'21000000'});
    await apply({op:'shop.deliver',id:'21000000'});
    await apply({op:'shop.closed'});
    await apply({op:'shop.window',from:'2027-01-01T01:00',until:'2027-02-01T01:00'});
    await apply({op:'student.add',name:'가상달',externalId:7,grade:'초4'});
    await apply({op:'student.disable',name:'가상달'});
    await apply({op:'student.enable',name:'가상달'});
    await apply({op:'suggest.reviewing',id:'30000000'});
    await apply({op:'suggest.reply',id:'30000000',reply:'확인했어요.'});
    await apply({op:'suggest.block',...target,days:2});
    await apply({op:'suggest.unblock',...target});
    await apply({op:'alerts.read',all:true});
    await apply({op:'student.class',name:'가상달',className:'시험반'});
    const group=await apply({op:'points.add',className:'시험반',delta:9});
    assert.equal((await call(group.cmd)).verified,true);
    assert.equal((await pg.query('select count(*)::int as n from garden_pending_points')).rows[0].n,2);
    await apply({op:'points.add',all:true,delta:6});
    assert.equal((await pg.query('select count(*)::int as n from garden_pending_points')).rows[0].n,4);
    assert.equal(await balance(foreign),900);
    const quiz={category:'math',grade:'elementary_3',difficulty:'medium',question:'1+1?',option_1:'1',option_2:'2',option_3:'3',option_4:'4',correct_answer:2};
    const created=await apply({op:'catalog.add',kind:'quiz',patch:quiz});
    assert.equal((await call(created.cmd)).verified,true);
    const quizzes=(await pg.query('select id from quiz_questions')).rows;
    assert.equal(quizzes.length,1);
    const qid=quizzes[0].id.slice(0,8);
    const edit={op:'catalog.update',kind:'quiz',id:qid};
    const obsolete=await prepare({...edit,patch:{is_active:false}});
    await apply({...edit,patch:{is_approved:false}});
    assert.equal((await call(obsolete)).status,409);
    assert.equal((await call(command({...edit,patch:{correct_answer:5}}))).status,409);
    await apply({...edit,patch:{is_approved:true,question:'2+1?',correct_answer:3}});
    await apply({op:'catalog.delete',kind:'quiz',id:qid});
    assert.equal((await call(created.cmd)).status,409);
    for(const [kind,id,patch] of [
      ['building','12000000',{size:'30%'}],['stage','13000000-2',{required_exp:55}],['tree','2',{scale:1.25}],
      ['season',undefined,{season:'겨울'}],['species','14000000',{hide_name:true}],['decoration','16000000',{price:25}],
      ['gallery','15000000',{price:40,position:{x:10,y:20,scaleX:80,scaleY:80}}]
    ]) {
      await apply({op:'catalog.update',kind,id,patch});
      assert.match((await call(command({op:'catalog.list',kind}))).reply,/전 지점 공통/);
    }
    assert.equal((await call(command({op:'catalog.update',kind:'gallery',id:'15000000',patch:{image_url:'invalid'}}))).status,409);
    console.log('Tree bridge · in-memory Postgres transactions, branch/auth, preview, concurrency, stale targets, independent readback, retries, shop refund, points, student, harvest, suggestions, alerts passed');
  }finally{await pg.close();}
}
main().catch(e=>{console.error(e.message,e.stack?.slice(0,900));process.exitCode=1;});
