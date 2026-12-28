-- Chiusura delle stanze video a fine tempo: controllo ogni minuto (funzione `sweep-rooms`).
-- Come per `sweep-calls` (0016), il job riusa la riga di `expire-unpaid-bookings`, che contiene già il segreto: il segreto non passa da qui.
do $$
declare cmd text;
begin
  select command into cmd from cron.job where jobname = 'expire-unpaid-bookings';
  if cmd is not null then
    perform cron.unschedule('sweep-rooms') from cron.job where jobname = 'sweep-rooms';
    perform cron.schedule('sweep-rooms', '* * * * *', replace(cmd, 'expire-unpaid-bookings', 'sweep-rooms'));
  end if;
end $$;
