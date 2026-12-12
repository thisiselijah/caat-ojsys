#!/bin/bash
# On the server, during a rush (rush.mjs): every 2 s the load, memory, queue and database
# connections, to /tmp/load-sample-<label>.csv, and vmstat. Stop it with: touch /tmp/load-stop
#   sudo ./sample.sh <label>   (in the install directory, as the Docker project caat-ojsys)
out=/tmp/load-sample-$1.csv
rm -f /tmp/load-stop
echo "t,load1,mem_used_mb,web_mem_mb,pending,judging,conns,active,idle_in_tx,lock_waits" > $out
vmstat -t 2 > /tmp/load-vmstat-$1.log &
v=$!
while [ ! -e /tmp/load-stop ]; do
  q=$(docker exec caat-ojsys-db-1 sh -c 'psql -X -At -F, -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select count(*) filter (where verdict = '"'"'PENDING'"'"'), count(*) filter (where verdict = '"'"'JUDGING'"'"'), (select count(*) from pg_stat_activity where datname = current_database()), (select count(*) from pg_stat_activity where datname = current_database() and state = '"'"'active'"'"'), (select count(*) from pg_stat_activity where state like '"'"'idle in transaction%'"'"'), (select count(*) from pg_stat_activity where wait_event_type = '"'"'Lock'"'"') from submissions"' 2>/dev/null)
  web=$(( $(systemctl show caat-oj -p MemoryCurrent --value 2>/dev/null || echo 0) / 1048576 ))
  echo "$(date +%s),$(cut -d' ' -f1 /proc/loadavg),$(free -m | awk '/Mem:/{print $3}'),$web,$q" >> $out
  sleep 2
done
kill $v
