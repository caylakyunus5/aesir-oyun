/* Minimal RCON istemcisi (Source RCON protokolü) — bağımlılık yok */
import net from 'node:net';

const TUR = { LOGIN: 3, KOMUT: 2 };

export class Rcon {
  constructor(host, port, sifre, zamanAsimi = 5000) {
    this.host = host; this.port = port; this.sifre = sifre; this.zamanAsimi = zamanAsimi;
    this.soket = null; this.acik = false; this._id = 1; this._bekleyen = new Map(); this._tampon = Buffer.alloc(0);
  }

  _paket(id, tur, govde) {
    const g = Buffer.from(govde, 'utf8');
    const b = Buffer.alloc(14 + g.length);
    b.writeInt32LE(10 + g.length, 0);
    b.writeInt32LE(id, 4);
    b.writeInt32LE(tur, 8);
    g.copy(b, 12);
    b.writeInt16LE(0, 12 + g.length);
    return b;
  }

  baglan() {
    return new Promise((coz, red) => {
      this.soket = net.connect(this.port, this.host);
      this.soket.setTimeout(this.zamanAsimi);
      this.soket.once('error', (e) => { this.acik = false; red(e); });
      this.soket.once('timeout', () => { red(new Error('rcon zaman aşımı')); this.soket.destroy(); });
      this.soket.once('connect', () => {
        this.soket.write(this._paket(this._id, TUR.LOGIN, this.sifre));
      });
      this.soket.on('data', (b) => this._veri(b));
      this._gozle();
      this._loginCoz = coz; this._loginRed = red;
    });
  }

  _veri(b) {
    this._tampon = Buffer.concat([this._tampon, b]);
    while (this._tampon.length >= 4) {
      const boy = this._tampon.readInt32LE(0);
      if (this._tampon.length < boy + 4) break;
      const id = this._tampon.readInt32LE(4);
      const govde = this._tampon.subarray(12, boy + 2).toString('utf8');
      this._tampon = this._tampon.subarray(boy + 4);
      if (id === -1) {                       // auth başarısız
        this.acik = false;
        this._loginRed?.(new Error('rcon şifresi yanlış'));
        this._loginRed = null;
        continue;
      }
      if (!this.acik) {                      // ilk başarılı yanıt = login
        this.acik = true;
        this._loginCoz?.();
        this._loginCoz = null;
        continue;
      }
      const bek = this._bekleyen.get(id);
      if (bek) { this._bekleyen.delete(id); bek(govde); }
    }
  }

  komut(k) {
    return new Promise((coz, red) => {
      if (!this.acik) return red(new Error('rcon bağlı değil'));
      const id = ++this._id;
      const zaman = setTimeout(() => { this._bekleyen.delete(id); red(new Error('komut zaman aşımı')); }, this.zamanAsimi);
      this._bekleyen.set(id, (yanit) => { clearTimeout(zaman); coz(yanit); });
      this.soket.write(this._paket(id, TUR.KOMUT, k));
    });
  }

  kapat() { try { this.soket?.destroy(); } catch {} this.acik = false; }

  /* soket düşerse durumu temizle (yeniden bağlanma için) */
  _gozle() {
    this.soket?.on('close', () => { this.acik = false; });
    this.soket?.on('error', () => { this.acik = false; });
  }
}
