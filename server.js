/* =====================================================================
   AesirMC kopyası · Gateway
   - Misafir giriş (kullanıcı adı yeter)
   - /api/ben, /api/giris-sifre, /api/cikis, /api/cevrimici, /api/baglan-bileti
   - /api/dunya (yeni dünya oluştur) + /api/dunyalar
   - /baglan : WebSocket <-> Minecraft TCP köprüsü
   - RCON ile sunucuya "mv create / mv tp" komutları
   Çalıştır: node server.js
   ===================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Rcon } from './rcon.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KOK = path.resolve(__dirname, '..');
const SITE = process.env.SITE_DIR || path.join(KOK, 'site');
const PORT = Number(process.env.PORT || 8090);
const MC_HOST = process.env.MC_HOST || '127.0.0.1';
const MC_PORT = Number(process.env.MC_PORT || 25565);
const RCON_HOST = process.env.RCON_HOST || '127.0.0.1';
const RCON_PORT = Number(process.env.RCON_PORT || 25575);
const RCON_PASS = process.env.RCON_PASS || 'aesirrcon';
const GIZLI = process.env.SESSION_SECRET || 'degistir-bu-anahtari';
const DUNYA_DOSYA = path.join(__dirname, 'dunyalar.json');

/* ---------------- basit oturum deposu ---------------- */
const oturumlar = new Map();      // sid -> { ad, bitis }
const biletler = new Map();       // bilet -> { ad, dunya, son }

function imzala(veri) {
  return crypto.createHmac('sha256', GIZLI).update(veri).digest('base64url');
}
function sidOlustur(ad) {
  const sid = crypto.randomBytes(18).toString('base64url');
  const bitis = Date.now() + 1000 * 60 * 60 * 12;
  oturumlar.set(sid, { ad, bitis });
  return { sid, bitis };
}
function cerezOku(req) {
  const c = req.headers.cookie || '';
  const m = /(?:^|;\s*)aesir_oturum=([^;]+)/.exec(c);
  return m ? m[1] : null;
}
function oturum(req) {
  const yetki = String(req.headers.authorization || '');
  const ham = yetki.startsWith('Bearer ') ? yetki.slice(7).trim() : cerezOku(req);
  if (!ham) return null;
  const [sid, imza] = ham.split('.');
  if (!sid || imza !== imzala(sid)) return null;
  const o = oturumlar.get(sid);
  if (!o) return null;
  if (o.bitis < Date.now()) { oturumlar.delete(sid); return null; }
  return o;
}

/* ---------------- dünya defteri ---------------- */
let dunyalar = [];
try { dunyalar = JSON.parse(fs.readFileSync(DUNYA_DOSYA, 'utf8')); } catch { dunyalar = []; }
const dunyaYaz = () => {
  try { fs.writeFileSync(DUNYA_DOSYA, JSON.stringify(dunyalar, null, 2)); } catch (e) { console.error('defter yazılamadı', e.message); }
};

const TIPLER = { normal: 'normal', duz: 'flat', genis: 'large_biomes', amplified: 'amplified' };
const ZORLUK = ['peaceful', 'easy', 'normal', 'hard'];

function dunyaDogrula(g) {
  const ad = String(g.ad || '').trim().replace(/[^\p{L}\p{N}_\- ]/gu, '').slice(0, 24);
  if (ad.length < 2) throw new Error('Dünya adı en az 2 karakter olmalı');
  let tohum = String(g.tohum ?? '').trim().slice(0, 64);
  if (!tohum) tohum = String(crypto.randomInt(-2147483648, 2147483647));
  const tip = TIPLER[g.tip] || 'normal';
  const zorluk = ZORLUK.includes(g.zorluk) ? g.zorluk : 'normal';
  const sinir = Math.max(0, Math.min(60000000, Number(g.sinir) || 0));
  return {
    ad, tohum, tip, zorluk,
    pvp: g.pvp !== false,
    keepInventory: !!g.keepInventory,
    yapilar: g.yapilar !== false,
    sinir
  };
}

/* ---------------- yardımcılar ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.zip': 'application/zip', '.pak': 'application/octet-stream',
  '.bin': 'application/octet-stream', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg'
};

function json(res, kod, veri, ekBaslik = {}) {
  const g = JSON.stringify(veri);
  res.writeHead(kod, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...ekBaslik });
  res.end(g);
}
function govdeOku(req, limit = 64 * 1024) {
  return new Promise((coz, red) => {
    let n = 0; const parca = [];
    req.on('data', (c) => { n += c.length; if (n > limit) { red(new Error('gövde çok büyük')); req.destroy(); } parca.push(c); });
    req.on('end', () => { try { coz(parca.length ? JSON.parse(Buffer.concat(parca).toString('utf8')) : {}); } catch { coz({}); } });
    req.on('error', red);
  });
}
function statikSun(req, res, urlYolu) {
  let p = decodeURIComponent(urlYolu.split('?')[0]);
  if (p === '/' || p === '') p = '/index.html';
  const hedef = path.join(SITE, p);
  if (!hedef.startsWith(SITE)) { res.writeHead(403); res.end(); return; }
  fs.stat(hedef, (hata, st) => {
    if (hata || !st.isFile()) {
      const uzanti = path.extname(hedef).toLowerCase();
      if (uzanti && uzanti !== '.html') {            // eksik varlık: 404 (HTML dönme!)
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('bulunamadı: ' + p);
        return;
      }
      // SPA yönlendirmesi
      const idx = path.join(SITE, 'index.html');
      fs.readFile(idx, (e2, ic) => {
        if (e2) { res.writeHead(404); res.end('bulunamadı'); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(ic);
      });
      return;
    }
    const ext = path.extname(hedef).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    fs.createReadStream(hedef).pipe(res);
  });
}

/* ---------------- HTTP ---------------- */
const sunucu = http.createServer(async (req, res) => {
  const yol = req.url.split('?')[0];

  /* ---- API ---- */
  if (yol.startsWith('/api/')) {
    // CORS: site Surge'da, sunucu bulutta → farklı alan adı
    const koken = req.headers.origin || '';
    res.setHeader('Access-Control-Allow-Origin', koken || '*');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    try {
      if (yol === '/api/ben' && req.method === 'GET') {
        const o = oturum(req);
        if (!o) return json(res, 401, {});
        return json(res, 200, { ad: o.ad, bitis: o.bitis });
      }

      if (yol === '/api/giris-sifre' && req.method === 'POST') {
        const g = await govdeOku(req);
        const ad = String(g.ad || '').trim();
        if (!/^[\p{L}\p{N}_]{3,16}$/u.test(ad)) {
          return json(res, 400, { hata: 'Kullanıcı adı 3-16 karakter olmalı (harf, rakam, _)' });
        }
        const { sid, bitis } = sidOlustur(ad);
        const token = `${sid}.${imzala(sid)}`;   // çerez çalışmayan ortamlar için (Surge → bulut)
        return json(res, 200, { ad, bitis, token }, {
          // farklı alan adından (Surge) da çalışsın: SameSite=None + Secure
          'Set-Cookie': `aesir_oturum=${sid}.${imzala(sid)}; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=43200`
        });
      }

      if (yol === '/api/cikis' && req.method === 'POST') {
        const ham = cerezOku(req);
        if (ham) oturumlar.delete(ham.split('.')[0]);
        return json(res, 200, { tamam: true }, { 'Set-Cookie': 'aesir_oturum=; Path=/; Max-Age=0' });
      }

      if (yol === '/api/cevrimici') {
        return json(res, 200, { web: bagliSayisi, toplam: bagliSayisi });
      }

      // oyuna girmek için bilet
      if (yol === '/api/baglan-bileti' && req.method === 'POST') {
        const o = oturum(req);
        if (!o) return json(res, 401, { hata: 'oturum yok' });
        const bilet = crypto.randomBytes(24).toString('base64url');
        const dunya = oyuncuDunyasi.get(o.ad.toLowerCase()) || null;
        biletler.set(bilet, { ad: o.ad, dunya, son: Date.now() });
        // 5 dk sonra temizle
        setTimeout(() => biletler.delete(bilet), 5 * 60 * 1000);
        // istemci biletin yanında wss adresini de alır (Surge'dan bağlanırken şart)
        const host = process.env.WS_HOST || req.headers['x-forwarded-host'] || req.headers.host || '';
        const adres = process.env.WS_ADRES || (host ? `wss://${String(host).split(',')[0].trim()}/baglan` : '');
        return json(res, 200, { bilet, adres });
      }

      /* ---- yeni dünya ---- */
      if (yol === '/api/dunyalar' && req.method === 'GET' && !req.url.includes('sunucu=1')) {
        return json(res, 200, { dunyalar });
      }
      /* dünya sil (MV onay kodu otomatik) */
      if (yol === '/api/dunya-sil' && req.method === 'POST') {
        const o = oturum(req);
        if (!o) return json(res, 401, { hata: 'oturum yok' });
        const g = await govdeOku(req);
        const anahtar = String(g.anahtar || '').replace(/[^a-z0-9_]/g, '');
        const kayit = dunyalar.find((d) => d.anahtar === anahtar);
        if (!kayit) return json(res, 404, { hata: 'dünya bulunamadı' });
        const r = await rconBaglan();
        if (!r) return json(res, 503, { hata: 'sunucuya bağlanılamadı' });
        const temiz = (t) => String(t || '').replace(/\u00a7./g, '').trim();
        const c1 = temiz(await r.komut('mv delete ' + anahtar));
        const kod = (/confirm\s+(\d+)/i.exec(c1) || [])[1];
        let c2 = '';
        if (kod) c2 = temiz(await r.komut('mv confirm ' + kod));
        const basarili = /deleted/i.test(c2) || /deleted/i.test(c1);
        if (basarili) {
          dunyalar = dunyalar.filter((d) => d.anahtar !== anahtar); dunyaYaz();
        }
        return json(res, basarili ? 200 : 500, { tamam: basarili, cevap: c2 || c1 });
      }

      /* gerçek sunucudaki dünyalar (Multiverse) */
      if (yol === '/api/dunyalar' && req.method === 'GET' && req.url.includes('sunucu=1')) {
        const r = await rconBaglan();
        if (!r) return json(res, 503, { hata: 'sunucuya bağlanılamadı' });
        const ham = String(await r.komut('mv list --raw') || '').replace(/\u00a7./g, '');
        const adlar = ham.split('\n').map((x) => (x.match(/^([a-zA-Z0-9_]+)\s+-\s+/ ) || [])[1]).filter(Boolean);
        return json(res, 200, { adlar, kayitlar: dunyalar });
      }

      if (yol === '/api/dunya' && req.method === 'POST') {
        const o = oturum(req);
        if (!o) return json(res, 401, { hata: 'oturum yok' });
        const g = await govdeOku(req);
        let v;
        try { v = dunyaDogrula(g); } catch (e) { return json(res, 400, { hata: e.message }); }
        const anahtar = v.ad.toLowerCase()
          .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u')
          .replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/â/g, 'a').replace(/î/g, 'i')
          .replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'dunya';
        if (dunyalar.some((d) => d.anahtar === anahtar)) {
          return json(res, 409, { hata: 'Bu isimde dünya var, başka isim dene' });
        }
        const dunya = { ...v, anahtar, sahip: o.ad, kurulum: Date.now() };
        dunyalar.push(dunya); dunyaYaz();

        // sunucuda dünyayı aç (Multiverse varsa gerçek, yoksa simülasyon)
        const sonuc = await dunyaKur(dunya);
        oyuncuDunyasi.set(o.ad.toLowerCase(), anahtar);
        return json(res, 200, { dunya, sunucu: sonuc });
      }

      return json(res, 404, { hata: 'bilinmeyen uç nokta' });
    } catch (e) {
      console.error('API hata:', e.message);
      return json(res, 500, { hata: 'sunucu hatası' });
    }
  }

  statikSun(req, res, req.url);
});

/* ---------------- RCON / dünya kurulumu ---------------- */
let rcon = null;
async function rconBaglan() {
  if (rcon && rcon.acik && rcon.soket && !rcon.soket.destroyed) return rcon;
  try { rcon?.kapat(); } catch {}
  rcon = new Rcon(RCON_HOST, RCON_PORT, RCON_PASS);
  try { await rcon.baglan(); console.log('[rcon] bağlandı', RCON_HOST + ':' + RCON_PORT); } catch (e) {
    console.warn('[rcon] bağlanamadı:', e.message, '— dünya oluşturma simülasyon modunda');
    rcon = null;
  }
  return rcon;
}

async function dunyaKur(d) {
  const r = await rconBaglan();
  if (!r) return { mod: 'simulasyon', komutlar: dunyaKomutlari(d) };
  const sonuc = { mod: 'gercek', cevaplar: [] };
  for (const k of dunyaKomutlari(d)) {
    let cevap = null;
    try {
      cevap = await r.komut(k);
    } catch (e) {
      rcon = null;
      const r2 = await rconBaglan();
      if (r2) { try { cevap = await r2.komut(k); } catch (e2) { sonuc.cevaplar.push({ komut: k, hata: e2.message }); continue; } }
    }
    const hatali = /unknown|bilinmeyen|incorrect|error|hata|not a valid/i.test(cevap || '');
    if (hatali) {
      const alt = Object.entries(ALTERNATIF).find(([one]) => k.startsWith(one));
      const altKomut = alt ? alt[1](k, d) : null;
      if (altKomut) {
        try {
          const c2 = await rcon.komut(altKomut);
          sonuc.cevaplar.push({ komut: k, cevap, alternatif: altKomut, cevap2: c2 });
          continue;
        } catch {}
      }
      sonuc.cevaplar.push({ komut: k, cevap, uyari: 'komut anlaşılmadı' });
      continue;
    }
    sonuc.cevaplar.push({ komut: k, cevap });
  }
  console.log('[dünya]', d.anahtar, '→', sonuc.cevaplar.map((c) => c.hata ? 'HATA' : 'ok').join(',')); 
  return sonuc;
}

/* Multiverse 5 komutları (RCON ile çalışır)
   - mv create <ad> normal --seed <tohum> --world-type <tip>
   - mv modify <ad> set difficulty <zorluk>
   - mv rule set <kural> <değer> <ad>   (pvp, keepInventory, doMobSpawning, doFireTick, ...)
   - mv worldborder set <boyut> <ad>
   - mvtp <oyuncu> <ad>   (oyuncuyu dünyaya taşır) */
/* 1.21.11'de gamerule adları snake_case: keep_inventory, do_mob_spawning, ... */
const KURAL_ADI = {
  pvp: 'pvp',
  keepInventory: 'keep_inventory',
  mobSpawning: 'spawn_mobs',
  mobGriefing: 'mob_griefing',
  naturalRegeneration: 'natural_health_regeneration'
};

function dunyaKomutlari(d) {
  const tip = { normal: 'NORMAL', duz: 'FLAT', genis: 'LARGE_BIOMES', amplified: 'AMPLIFIED' }[d.tip] || 'NORMAL';
  const kural = (ad, deger) => `mv gamerule set ${KURAL_ADI[ad] || ad} ${deger} ${d.anahtar}`;
  const k = [
    `mv create ${d.anahtar} normal --seed ${d.tohum} --world-type ${tip}`,
    `mv modify ${d.anahtar} set difficulty ${d.zorluk}`,
    kural('pvp', d.pvp),
    kural('keepInventory', d.keepInventory),
    kural('mobSpawning', d.zorluk !== 'peaceful' && d.yapilar !== false),
    kural('mobGriefing', d.yapilar !== false),
    kural('naturalRegeneration', true)
  ];
  if (d.sinir > 0) k.push(`mv worldborder set ${d.sinir} 0s ${d.anahtar}`);
  return k;
}

/* bir komut "bilinmiyor/hata" dönerse alternatifini dene */
const ALTERNATIF = {
  'mv modify': (k, d) => {
    const m = /^mv modify (\S+) set difficulty (\S+)$/.exec(k);
    return m ? `mv modify set difficulty ${m[2]}` : null;
  },
  'mv gamerule': (k, d) => {            // camelCase → snake_case (1.21+ gamerule kayıt adları)
    const m = /^mv gamerule set (\S+) (\S+) (\S+)$/.exec(k);
    if (!m) return null;
    const snake = m[1].replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    return `mv gamerule set ${snake} ${m[2]} ${m[3]}`;
  },
  'mv worldborder': (k, d) => {
    const m = /^mv worldborder set (\S+) (\S+)$/.exec(k);
    return m ? `mv worldborder set ${m[1]}` : null;
  }
};

/* ---------------- WebSocket köprüsü ---------------- */
const wss = new WebSocketServer({ noServer: true });
const oyuncuDunyasi = new Map();     // oyuncu adı (küçük) -> dünya anahtarı
let bagliSayisi = 0;

sunucu.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/baglan') { socket.destroy(); return; }
  const bilet = url.searchParams.get('bilet') || '';
  const kayit = biletler.get(bilet);
  if (!kayit) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
  biletler.delete(bilet);
  wss.handleUpgrade(req, socket, head, (ws) => kopru(ws, kayit));
});

function kopru(ws, kayit) {
  const mc = net.connect(MC_PORT, MC_HOST);
  let acik = true;
  bagliSayisi++;
  const kapat = (sebep) => {
    if (!acik) return;
    acik = false; bagliSayisi = Math.max(0, bagliSayisi - 1);
    try { ws.close(); } catch {}
    try { mc.destroy(); } catch {}
    if (sebep) console.log(`[köprü] kapandı (${sebep}) ${kayit.ad}`);
  };
  mc.on('connect', () => {
    console.log(`[köprü] ${kayit.ad} → ${MC_HOST}:${MC_PORT}${kayit.dunya ? ' (dünya: ' + kayit.dunya + ')' : ''}`);
    // oyuncu dünyaya girsin diye kısa bir gecikmeyle taşı
    if (kayit.dunya) {
      setTimeout(async () => {
        const r = await rconBaglan().catch(() => null);
        if (!r) return;
        try { await r.komut(`mvtp ${kayit.ad} ${kayit.dunya}`); } catch (e) { console.warn('[rcon] mvtp:', e.message); }
      }, 4000);
    }
  });
  mc.on('data', (b) => { if (ws.readyState === ws.OPEN) ws.send(b); });
  mc.on('close', () => kapat('mc kapandı'));
  mc.on('error', (e) => kapat('mc hata: ' + e.message));
  ws.on('message', (b) => { if (!mc.destroyed) mc.write(b); });
  ws.on('close', () => kapat('ws kapandı'));
  ws.on('error', () => kapat('ws hata'));
}

sunucu.listen(PORT, '0.0.0.0', () => {
  console.log(`[gateway] http://0.0.0.0:${PORT} · site: ${SITE}`);
  console.log(`[gateway] MC ${MC_HOST}:${MC_PORT} · RCON ${RCON_HOST}:${RCON_PORT}`);
  rconBaglan();
});
