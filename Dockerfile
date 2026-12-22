# AesirMC kopyası — arka uç: Node gateway + Paper 1.21.11 + Multiverse (tek konteyner)
FROM eclipse-temurin:21-jre

ENV DEBIAN_FRONTEND=noninteractive \
    MC_DIR=/app/mc \
    SURUM=1.21.11 \
    MEM=280M

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates python3 nodejs npm tini \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js rcon.js ./
COPY kur.sh server.properties ./
COPY start.sh ./
RUN chmod +x start.sh kur.sh

# Paper + Multiverse-Core imaj derlenirken iner (Render'da her açılışta indirmesin)
RUN mkdir -p /app/mc && cd /app/mc && bash /app/kur.sh && cp /app/server.properties /app/mc/server.properties \
 && ls -la /app/mc

ENV PORT=10000 \
    MC_HOST=127.0.0.1 \
    MC_PORT=25565 \
    RCON_HOST=127.0.0.1 \
    RCON_PORT=25575 \
    RCON_PASS=aesirrcon

EXPOSE 10000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bash", "/app/start.sh"]
