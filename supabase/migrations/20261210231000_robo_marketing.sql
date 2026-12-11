-- Robô de postagem: publica nas redes os posts que já passaram da hora (7h40, 12h10 e 19h30 em Brasília).
create or replace function public.pingou_chamar_robo_marketing()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  base text := (select decrypted_secret from vault.decrypted_secrets where name = 'pingou_url' limit 1);
  senha text := (select decrypted_secret from vault.decrypted_secrets where name = 'pingou_robo_senha' limit 1);
begin
  if base is null or senha is null then return; end if;
  perform net.http_post(
    url := rtrim(base, '/') || '/functions/v1/cobranca/robo_marketing',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-robo', senha),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
end;
$$;
revoke all on function public.pingou_chamar_robo_marketing() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname in ('pingou-mkt-manha', 'pingou-mkt-almoco', 'pingou-mkt-noite');
select cron.schedule('pingou-mkt-manha', '45 10 * * *', 'select public.pingou_chamar_robo_marketing()');  -- 7h45 Brasília
select cron.schedule('pingou-mkt-almoco', '15 15 * * *', 'select public.pingou_chamar_robo_marketing()'); -- 12h15 Brasília
select cron.schedule('pingou-mkt-noite', '35 22 * * *', 'select public.pingou_chamar_robo_marketing()');  -- 19h35 Brasília
