#!/usr/bin/env bash
# =====================================================================
# AesirMC kopyası · Minecraft sunucusu kurulumu (Paper 1.21.11 + Multiverse)
# Kullanım:  bash kur.sh [SURUM]
#   SURUM verilmezse istemcinin konuştuğu 1.21.11 kullanılır.
# =====================================================================
set -euo pipefail

SURUM="${1:-1.21.11}"
DIZIN="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIZIN"

echo "==> Paper $SURUM indiriliyor"
mkdir -p plugins

# PaperMC fill API (v3)
META=$(curl -fsSL -H "User-Agent: aesir-kopya/1.0" \
  "https://fill.papermc.io/v3/projects/paper/versions/${SURUM}/builds/latest")
URL=$(printf '%s' "$META" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['downloads']['server:default']['url'])")
AD=$(printf '%s' "$META" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['downloads']['server:default']['name'])")
echo "    $AD"
curl -fL --progress-bar -o paper.jar "$URL"

echo "==> EULA kabul edildi"
echo "eula=true" > eula.txt

echo "==> Multiverse-Core indiriliyor"
MV=$(curl -fsSL -H "accept: application/json" \
  "https://hangar.papermc.io/api/v1/projects/Multiverse/Multiverse-Core/versions?limit=1" \
  | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['result'][0]['name'])")
echo "    Multiverse-Core $MV"
curl -fL --progress-bar -o plugins/Multiverse-Core.jar \
  "https://hangar.papermc.io/api/v1/projects/Multiverse/Multiverse-Core/versions/${MV}/PAPER/download"

if [ ! -f server.properties ]; then
cat > server.properties <<'PROP'
# --- AesirMC kopyası ---
online-mode=false
enforce-secure-profile=false
server-port=25565
max-players=60
motd=§aAesir Kopya §7· §fSurvival
view-distance=8
simulation-distance=6
spawn-protection=0
allow-flight=true
allow-nether=true
difficulty=normal
level-name=world
level-type=minecraft\:normal
generate-structures=true
sync-chunk-writes=false
# --- RCON (gateway kullanır) ---
enable-rcon=true
rcon.port=25575
rcon.password=aesirrcon
broadcast-rcon-to-ops=false
PROP
fi

if [ ! -f plugins/Multiverse-Core/config.yml ]; then
  echo "    (Multiverse ilk açılışta kendi config'ini oluşturacak)"
fi

mkdir -p dunyalar
echo
echo "Tamam. Başlatmak için:"
echo "    bash baslat.sh          # 3 GB RAM ile"
echo "    bash baslat.sh 4G       # RAM miktarı"
