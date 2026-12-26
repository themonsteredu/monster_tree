-- The server validates the two admin sessions and the reviewed snapshot.
-- Reserve one request id in the same transaction as the actual mutation.
create table if not exists public.garden_secretary_receipts (
  request_id uuid primary key,
  branch_id text not null,
  revision text not null,
  undone_log uuid unique,
  result jsonb,
  created_at timestamptz not null default now()
);
alter table public.garden_secretary_receipts enable row level security;
revoke all on public.garden_secretary_receipts from public, anon, authenticated;
grant select on public.garden_secretary_receipts to service_role;

create or replace function public.garden_secretary_apply(
  p_id uuid, p_branch text, p_revision text, p_op text, p_snapshot jsonb, p_args jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prior garden_secretary_receipts%rowtype;
  student garden_students%rowtype;
  orders shop_requests%rowtype;
  post garden_suggestions%rowtype;
  settings shop_settings%rowtype;
  item jsonb;
  rowid uuid;
  students jsonb := p_snapshot->'students';
  logrow garden_point_logs%rowtype;
  cost integer;
  note text;
  changed jsonb := '[]';
  checked jsonb;
  txn json;
  target uuid;
  kind text := p_args->>'kind';
  patch jsonb := p_args->'patch';
  selectors jsonb;
  affected integer;
begin
  if p_branch is null or trim(p_branch) = '' or p_revision is null or length(p_revision) <> 64 then
    raise exception 'invalid_request';
  end if;
  insert into garden_secretary_receipts(request_id, branch_id, revision)
    values (p_id, p_branch, p_revision) on conflict(request_id) do nothing;
  if not found then
    select * into strict prior from garden_secretary_receipts where request_id = p_id;
    if prior.branch_id <> p_branch or prior.revision <> p_revision then raise exception 'wrong_request'; end if;
    return prior.result;
  end if;

  -- Acquire locks in stable order. Recheck the values that the director saw.
  for item in select value from jsonb_array_elements(students) order by value->>'id'
  loop
    select * into student from garden_students where id=(item->>'id')::uuid and branch_id=p_branch for update;
    if not found or not (to_jsonb(student) @> item) then raise exception 'stale'; end if;
  end loop;
  rowid := (p_snapshot->'row'->>'id')::uuid;

  if p_op in ('catalog.add','catalog.update','catalog.delete') then
    if p_op='catalog.add' and kind='quiz' then
      insert into quiz_questions(category,grade,question,option_1,option_2,option_3,option_4,
        correct_answer,explanation,difficulty,is_active,is_approved,approved_at)
      select category,grade,question,option_1,option_2,option_3,option_4,
        correct_answer,explanation,difficulty,true,true,now()
      from jsonb_populate_record(null::public.quiz_questions,patch)
      returning id into rowid;
      selectors := jsonb_build_object('id',rowid);
    elsif p_op='catalog.delete' and kind='quiz' then
      selectors := jsonb_build_object('id',p_snapshot->'row'->'id');
      delete from public.quiz_questions t where id=(selectors->>'id')::uuid and to_jsonb(t) @> (p_snapshot->'row');
    elsif p_op='catalog.update' and kind='quiz' then
      selectors := jsonb_build_object('id',p_snapshot->'row'->'id');
      update public.quiz_questions as t set
        category=v.category,
        grade=v.grade,
        question=v.question,
        option_1=v.option_1,
        option_2=v.option_2,
        option_3=v.option_3,
        option_4=v.option_4,
        correct_answer=v.correct_answer,
        explanation=v.explanation,
        difficulty=v.difficulty,
        is_active=v.is_active,
        is_approved=v.is_approved,
        approved_at=case when not t.is_approved and v.is_approved then now() when not v.is_approved then null else t.approved_at end
        from jsonb_populate_record(null::public.quiz_questions, (p_snapshot->'row') || patch) as v
        where to_jsonb(t) @> (p_snapshot->'row');
    elsif p_op='catalog.update' and kind='building' then
      selectors := jsonb_build_object('id',p_snapshot->'row'->'id');
      update public.village_buildings as t set
        position_top=v.position_top,
        position_left=v.position_left,
        position_right=v.position_right,
        size=v.size,
        rotation=v.rotation,
        description=v.description,
        is_ready=v.is_ready,
        is_visible=v.is_visible, updated_at=now()
        from jsonb_populate_record(null::public.village_buildings, (p_snapshot->'row') || patch) as v
        where to_jsonb(t) @> (p_snapshot->'row');
    elsif p_op='catalog.update' and kind='decoration' then
      selectors := jsonb_build_object('id',p_snapshot->'row'->'id');
      update public.decoration_items as t set
        name=v.name,
        category=v.category,
        price=v.price,
        default_width_percent=v.default_width_percent,
        is_active=v.is_active, updated_at=now()
        from jsonb_populate_record(null::public.decoration_items, (p_snapshot->'row') || patch) as v
        where to_jsonb(t) @> (p_snapshot->'row');
    elsif p_op='catalog.update' and kind='species' then
      selectors := jsonb_build_object('id',p_snapshot->'row'->'id');
      update public.monster_species as t set
        name=v.name,
        description=v.description,
        hide_name=v.hide_name,
        display_order=v.display_order,
        is_active=v.is_active, updated_at=now()
        from jsonb_populate_record(null::public.monster_species, (p_snapshot->'row') || patch) as v
        where to_jsonb(t) @> (p_snapshot->'row');
    elsif p_op='catalog.update' and kind='stage' then
      selectors := jsonb_build_object('species_id',p_snapshot->'row'->'species_id','stage',p_snapshot->'row'->'stage');
      update public.monster_stage_images as t set
        stage_name=v.stage_name,
        required_exp=v.required_exp, updated_at=now()
        from jsonb_populate_record(null::public.monster_stage_images, (p_snapshot->'row') || patch) as v
        where to_jsonb(t) @> (p_snapshot->'row');
    elsif p_op='catalog.update' and kind='tree' then
      selectors := jsonb_build_object('stage',p_snapshot->'row'->'stage');
      update public.garden_tree_stages as t set
        scale=v.scale,
        offset_x=v.offset_x,
        offset_y=v.offset_y, updated_at=now()
        from jsonb_populate_record(null::public.garden_tree_stages, (p_snapshot->'row') || patch) as v
        where to_jsonb(t) @> (p_snapshot->'row');
    elsif p_op='catalog.update' and kind='gallery' then
      selectors := jsonb_build_object('id',p_snapshot->'row'->'id');
      update public.garden_avatar_gallery as t set
        active=v.active,
        price=v.price,
        is_style_ref=v.is_style_ref,
        position=v.position
        from jsonb_populate_record(null::public.garden_avatar_gallery, (p_snapshot->'row') || patch) as v
        where to_jsonb(t) @> (p_snapshot->'row');
    elsif p_op='catalog.update' and kind='season' then
      selectors := jsonb_build_object('id',p_snapshot->'row'->'id');
      update public.village_settings as t set
        season=v.season, updated_at=now()
        from jsonb_populate_record(null::public.village_settings, (p_snapshot->'row') || patch) as v
        where to_jsonb(t) @> (p_snapshot->'row');
    else raise exception 'unsupported';
    end if;
    get diagnostics affected = row_count;
    if affected<>1 or selectors is null then raise exception 'stale'; end if;
    checked := jsonb_build_object('kind',kind,'op',p_op,'keys',selectors,'patch',patch);
  elsif p_op in ('shop.approve','shop.cancel','shop.ship','shop.deliver') then
    select * into orders from shop_requests where id=rowid and branch_id=p_branch for update;
    if not found or not (to_jsonb(orders) @> (p_snapshot->'row')) or student.id is distinct from orders.student_id then
      raise exception 'stale';
    end if;
    if p_op = 'shop.approve' and orders.status = 'requested' and orders.point_log_id is null then
      cost := (p_args->>'cost')::integer;
      txn := garden_shop_deduct(orders.student_id, cost, '상점 구매: ' || left(p_args->>'product', 80));
      if (txn->>'ok')::boolean is not true then raise exception 'insufficient_balance'; end if;
      update shop_requests set status='purchased', point_cost=cost,
        point_log_id=(txn->>'log_id')::uuid, approved_at=now(), updated_at=now()
        where id=rowid returning * into orders;
    elsif p_op = 'shop.cancel' and orders.status in ('requested','purchased','shipping') then
      if orders.status <> 'requested' then
        select * into logrow from garden_point_logs where id=orders.point_log_id and student_id=student.id
          and points = -orders.point_cost for update;
        if not found then raise exception 'stale'; end if;
        txn := garden_undo_log(logrow.id);
        if (txn->>'ok')::boolean is not true then raise exception 'refund_failed'; end if;
      elsif orders.point_log_id is not null then raise exception 'stale';
      end if;
      update shop_requests set status='canceled', point_log_id=null, updated_at=now()
        where id=rowid returning * into orders;
    elsif p_op = 'shop.ship' and orders.status = 'purchased' and orders.product_url not like 'gift-card:%' then
      update shop_requests set status='shipping', updated_at=now()
        where id=rowid returning * into orders;
    elsif p_op = 'shop.deliver' and orders.point_log_id is not null and
        (orders.status='shipping' or (orders.status='purchased' and orders.product_url like 'gift-card:%')) then
      update shop_requests set status='delivered', updated_at=now(),
        admin_note=case when product_url like 'gift-card:%' then null else admin_note end
        where id=rowid returning * into orders;
    else raise exception 'stale';
    end if;
    checked := jsonb_build_object('id', orders.id, 'status', orders.status, 'point_log_id', orders.point_log_id,
                                  'student_id', orders.student_id, 'point_cost', orders.point_cost);
    if txn is not null then checked := checked || jsonb_build_object('balance', (txn->>'new_total')::integer); end if;
  elsif p_op in ('shop.window','shop.closed','shop.always') then
    select * into settings from shop_settings where branch_id=p_branch for update;
    if found then
      if p_snapshot->'row' = 'null'::jsonb or not (to_jsonb(settings) @> (p_snapshot->'row')) then raise exception 'stale'; end if;
      update shop_settings set mode=split_part(p_op,'.',2), open_from=(p_args->>'from')::timestamptz,
        open_until=(p_args->>'until')::timestamptz, updated_at=now() where branch_id=p_branch;
    else
      if p_snapshot->'row' <> 'null'::jsonb then raise exception 'stale'; end if;
      insert into shop_settings(branch_id,mode,open_from,open_until)
        values(p_branch,split_part(p_op,'.',2),(p_args->>'from')::timestamptz,(p_args->>'until')::timestamptz);
    end if;
    checked := jsonb_build_object('mode',split_part(p_op,'.',2),'open_from',(p_args->>'from')::timestamptz,
                                   'open_until',(p_args->>'until')::timestamptz);
  elsif p_op='points.add' and jsonb_array_length(students) between 1 and 100 then
    cost := (p_args->>'delta')::integer;
    if cost is null or cost=0 or abs(cost)>10000 then raise exception 'invalid_points'; end if;
    for item in select value from jsonb_array_elements(students)
    loop
      target := (item->>'id')::uuid;
      insert into garden_pending_points(student_id,points,reason) values(target,cost,'원장 직접 등록')
        returning id into rowid;
      changed := changed || jsonb_build_object('id',rowid,'student_id',target,'points',cost);
    end loop;
    checked := jsonb_build_object('pending',changed);
  elsif p_op='points.cancel' then
    delete from garden_pending_points t where id=rowid and student_id=student.id
      and to_jsonb(t) @> (p_snapshot->'row');
    if not found then raise exception 'stale'; end if;
    checked := jsonb_build_object('id',rowid);
  elsif p_op='points.undo' then
    select * into logrow from garden_point_logs where id=rowid and student_id=student.id for update;
    if not found or not(to_jsonb(logrow) @> (p_snapshot->'row')) or
      coalesce(logrow.reason,'') like '상점 구매:%' or coalesce(logrow.reason,'') like '되돌리기:%' or
      exists(select 1 from shop_requests where point_log_id=rowid) then raise exception 'stale'; end if;
    update garden_secretary_receipts set undone_log=rowid where request_id=p_id;
    txn := garden_undo_log(rowid);
    checked := jsonb_build_object('id',student.id,'total_points',(txn->>'new_total')::integer);
  elsif p_op='student.harvest' then
    txn := garden_harvest_student(student.id);
    checked := jsonb_build_object('id', student.id, 'total_points',(txn->>'new_total')::integer,
                                   'apples_harvested',student.apples_harvested + (txn->>'apples')::integer);
  elsif p_op='student.add' then
    if exists(select 1 from garden_students where branch_id=p_branch and name=p_args->>'name') then raise exception 'stale'; end if;
    insert into garden_students(branch_id,external_student_id,name,grade)
      values(p_branch,(p_args->>'externalId')::int,p_args->>'name',p_args->>'grade') returning id into target;
    checked := jsonb_build_object('id',target,'name',p_args->>'name','external_student_id',(p_args->>'externalId')::int);
  elsif p_op in ('student.disable','student.enable','student.class') then
    update garden_students set is_active=case when p_op='student.class' then is_active else p_op='student.enable' end,
      class_name=case when p_op='student.class' then p_args->>'className' else class_name end
      where id=student.id and branch_id=p_branch returning * into strict student;
    checked := jsonb_build_object('id',student.id,'is_active',student.is_active,'class_name',student.class_name);
  elsif p_op in ('suggest.reply','suggest.received','suggest.reviewing','suggest.done','suggest.delete') then
    select * into post from garden_suggestions where id=rowid and branch_id=p_branch for update;
    if not found or not(to_jsonb(post) @> (p_snapshot->'row')) then raise exception 'stale'; end if;
    if p_op='suggest.delete' then
      delete from garden_suggestions where id=post.id;
      checked := jsonb_build_object('id',rowid);
    else
      if p_op='suggest.reply' then
        note := trim(p_args->>'reply');
        if note is null or length(note) not between 1 and 1000 then raise exception 'invalid_reply'; end if;
        update garden_suggestions set reply=note, replied_at=now(), reply_seen=false,status='done'
          where id=post.id returning * into post;
      else
        update garden_suggestions set status=split_part(p_op,'.',2) where id=post.id returning * into post;
      end if;
      checked := jsonb_build_object('id',rowid,'status',post.status);
    end if;
  elsif p_op='suggest.block' then
    insert into garden_suggestion_blocks(student_id,branch_id,blocked_until)
      values(student.id,p_branch,now() + make_interval(days => (p_args->>'days')::int))
      returning id into rowid;
    checked := jsonb_build_object('id',rowid,'student_id',student.id);
  elsif p_op='suggest.unblock' then
    delete from garden_suggestion_blocks t where id=rowid and student_id=student.id and branch_id=p_branch
      and to_jsonb(t) @> (p_snapshot->'row');
    if not found then raise exception 'stale'; end if;
    checked := jsonb_build_object('id',rowid);
  elsif p_op='alerts.read' and jsonb_array_length(p_snapshot->'rows') between 1 and 100 then
    for item in select value from jsonb_array_elements(p_snapshot->'rows') order by value->>'id'
    loop
      update garden_admin_alerts set status='read',read_at=now() where id=(item->>'id')::uuid
        and branch_id=p_branch and status='unread';
      if not found then raise exception 'stale'; end if;
      changed := changed || (item->'id');
    end loop;
    checked := jsonb_build_object('ids',changed);
  else raise exception 'unsupported';
  end if;
  update garden_secretary_receipts set result=checked where request_id=p_id;
  return checked;
end;
$$;

revoke all on function public.garden_secretary_apply(uuid,text,text,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.garden_secretary_apply(uuid,text,text,text,jsonb,jsonb) to service_role;
