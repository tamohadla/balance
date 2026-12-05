begin;

create function app_private.format_accountant_number(input text) returns text
language sql immutable strict set search_path='' as $$
  select case
    when value collate "C" ~ '^[0-9]+[A-Z]$' and length(ltrim(left(value,-1),'0'))<=3
      then lpad(ltrim(left(value,-1),'0'),3,'0')||right(value,1)
    when value collate "C" ~ '^[A-Z0-9]{1,4}$' then value
  end
  from (select translate(input,
    '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹abcdefghijklmnopqrstuvwxyz',
    '01234567890123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ') as value) normalized
$$;

revoke all on function app_private.format_accountant_number(text) from public,anon,authenticated;

-- Compare equivalent references while preserving existing numbers and audit history.
create unique index sale_invoice_numbers_accountant_format_unique
  on app_private.sale_invoice_numbers (app_private.format_accountant_number(number));

create or replace function app_private.sync_financial_invoice_number() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  entry app_private.sale_invoice_numbers%rowtype;
  formatted text:=app_private.format_accountant_number(new.accountant_number);
begin
  select * into entry from app_private.sale_invoice_numbers where group_id=new.id for update;
  if entry.reviewed then
    if new.accountant_number is not null
      and app_private.normalize_review_number(new.accountant_number) is distinct from app_private.normalize_review_number(entry.number)
      and (formatted is null or formatted is distinct from app_private.format_accountant_number(entry.number)) then
      raise exception 'REVIEW_NUMBER_LOCKED';
    end if;
    new.accountant_number := entry.number;
  elsif new.accountant_number is null then
    delete from app_private.sale_invoice_numbers where group_id=new.id;
  else
    if new.accountant_number is distinct from entry.number then
      if formatted is null then raise exception 'REVIEW_NUMBER'; end if;
      new.accountant_number:=formatted;
    end if;
    insert into app_private.sale_invoice_numbers(group_id, number) values(new.id,new.accountant_number)
    on conflict(group_id) do update set number=excluded.number;
  end if;
  return new;
end $$;

create or replace function app_private.quantity_review_action(p_group uuid,p_token text,p_action text,p_number text,p_note text,p_start date)
returns void language plpgsql security definer set search_path='' as $$
declare
  r app_private.quantity_reviews%rowtype; n text; s jsonb; next_state text; effective_state text;
  administrator boolean:=public.section_access(null,true);
  note_text text:=nullif(btrim(p_note),'');
  number_text text:=app_private.format_accountant_number(p_number);
  event_action text; source_revision bigint;
begin
  if not public.section_access('invoice_quantity_review',true) then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  select revision into source_revision from public.stock_entry_groups where id=p_group and type='sale' and deleted_at is null for update;
  if not found then raise exception 'REVIEW_CHANGED'; end if;
  perform 1 from public.items i where i.id in (select m.item_id from public.stock_moves m where m.entry_group_id=p_group)
    order by i.id for share;
  perform app_private.quantity_review_detail(p_group);
  select * into r from app_private.quantity_reviews where group_id=p_group;
  select number into n from app_private.sale_invoice_numbers where group_id=p_group;
  s:=app_private.quantity_review_source(p_group);
  if p_token is distinct from app_private.quantity_review_token(s,n,r.version,source_revision) then raise exception 'REVIEW_CHANGED'; end if;
  effective_state:=app_private.effective_quantity_review_state(p_group,r.state,r.snapshot);
  case p_action
    when 'approve' then
      if effective_state not in ('pending','recheck') then raise exception 'REVIEW_STATE'; end if;
      if n is null and number_text is null then
        raise exception 'REVIEW_NUMBER';
      end if;
      if n is not null
        and app_private.normalize_review_number(n) is distinct from app_private.normalize_review_number(p_number)
        and (number_text is null or number_text is distinct from app_private.format_accountant_number(n)) then
        raise exception 'REVIEW_NUMBER_LOCKED';
      end if;
      number_text:=coalesce(n,number_text);
      insert into app_private.sale_invoice_numbers(group_id,number,reviewed) values(p_group,number_text,true)
        on conflict(group_id) do update set reviewed=true;
      next_state:='approved';
      event_action:=case when exists(select 1 from public.operation_events
        where entity='invoice_quantity_review' and record_id=p_group::text and action in ('approved','reapproved'))
        then 'reapproved' else 'approved' end;
      if n is null then
        perform app_private.quantity_review_event(p_group,'number_registered',null,jsonb_build_object('number',number_text));
      end if;
    when 'discrepancy' then
      if effective_state not in ('pending','recheck') then raise exception 'REVIEW_STATE'; end if;
      next_state:='correction'; event_action:='discrepancy';
    when 'reopen' then
      if not administrator then raise exception 'REVIEW_FORBIDDEN' using errcode='42501'; end if;
      if effective_state not in ('approved','correction') then raise exception 'REVIEW_STATE'; end if;
      next_state:='recheck'; event_action:='reopened';
    when 'renumber' then
      if not administrator then raise exception 'REVIEW_FORBIDDEN' using errcode='42501'; end if;
      if n is null or number_text is null or n=number_text then
        raise exception 'REVIEW_NUMBER';
      end if;
      if r.group_id is null then raise exception 'REVIEW_STATE'; end if;
      update app_private.sale_invoice_numbers set number=number_text where group_id=p_group;
      update public.finance_sales_invoices set accountant_number=number_text,version=version+1,updated_at=now() where id=p_group;
      next_state:=effective_state; event_action:='renumbered';
    else raise exception 'REVIEW_STATE';
  end case;
  if p_action in ('discrepancy','reopen','renumber') and (note_text is null or length(note_text)>2000) then
    raise exception 'REVIEW_NOTE';
  end if;
  if r.state in ('approved','correction') and effective_state='recheck' then
    perform app_private.quantity_review_event(p_group,case when r.state='approved' then 'invalidated' else 'corrected' end,
      jsonb_build_object('status',r.state,'snapshot',r.snapshot),jsonb_build_object('status','recheck','snapshot',s));
  end if;
  insert into app_private.quantity_reviews(group_id,state,snapshot) values(p_group,next_state,s)
    on conflict(group_id) do update set state=excluded.state,snapshot=excluded.snapshot,version=app_private.quantity_reviews.version+1;
  perform app_private.quantity_review_event(p_group,event_action,
    jsonb_build_object('number',n,'status',effective_state),
    jsonb_build_object('number',case when p_action in ('approve','renumber') then number_text else n end,
      'status',next_state,'note',note_text,'snapshot',s));
end $$;

notify pgrst,'reload schema';
commit;
