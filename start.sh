#!/usr/bin/env bash
# Paper'ı arka planda başlat, RCON açılınca gateway'i öne al.
set -u
mkdir -p /app/mc
cd /app/mc

if [ ! -f server.properties ]; then cp /app/server.properties .; fi
if [ ! -f eula.txt ]; then echo "eula=true" > eula.txt; fi

echo "[start] Paper açılıyor (bellek: ${MEM:-320M})"
java -Xms96M -Xmx"${MEM:-210M}" -XX:+UseSerialGC -XX:MaxMetaspaceSize=64M \
     -XX:ReservedCodeCacheSize=48M -Xss512k -XX:+ExitOnOutOfMemoryError \
     -jar paper.jar nogui > /app/mc/mc.log 2>&1 &
MC_PID=$!

# RCON portu açılana kadar bekle (en fazla 150 sn)
for i in $(seq 1 150); do
  if (echo > /dev/tcp/127.0.0.1/25575) >/dev/null 2>&1; then
    echo "[start] RCON hazır (${i}s)"; break
  fi
  if ! kill -0 "$MC_PID" 2>/dev/null; then
    echo "[start] Paper öldü — son loglar:"; tail -40 /app/mc/mc.log; exit 1
  fi
  sleep 1
done

echo "[start] gateway başlıyor :${PORT:-10000}"
exec node /app/server.js
