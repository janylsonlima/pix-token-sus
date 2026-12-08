create table public.pix_token_result_emails (
  result_id text primary key references public.pix_token_results(id) on delete cascade,
  completed_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  sent_at timestamptz
);

create index pix_token_result_emails_pending
  on public.pix_token_result_emails(completed_at) where sent_at is null;

alter table public.pix_token_result_emails enable row level security;
revoke all on public.pix_token_result_emails from public, anon, authenticated;
grant select, insert, update on public.pix_token_result_emails to service_role;

create function public.enqueue_pix_token_result_email()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.record->>'instrument' is distinct from 'sus-br-2022'
     or new.record->>'status' is distinct from 'concluido' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.record->>'status' = 'concluido' then
      return new;
    end if;
  end if;

  insert into public.pix_token_result_emails(result_id) values (new.id)
  on conflict (result_id) do nothing;
  return new;
end;
$$;

revoke all on function public.enqueue_pix_token_result_email() from public, anon, authenticated;
grant execute on function public.enqueue_pix_token_result_email() to service_role;

create trigger pix_token_result_email_after_completion
after insert or update of record on public.pix_token_results
for each row execute function public.enqueue_pix_token_result_email();
