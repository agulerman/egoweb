import { html, render, delegate, $ } from '../lib/html.js';
import { store } from '../store.js';
import { transport, HOST } from '../api/ego.js';
import { messageFor } from '../api/transport.js';
import { ensurePermission, canNotify, chime } from '../lib/notify.js';
import { icon } from '../components/ui.js';
import { toast } from '../components/overlays.js';
import { openInstall } from '../components/install.js';

const REPO = 'https://github.com/agulerman/egoweb';

export default {
  title: () => 'Ayarlar',
  mount(root) {
    let testState = { status: 'idle', text: '' };

    function draw() {
      const s = store.settings();
      const perm = canNotify() ? Notification.permission : 'unsupported';
      render(root, html`
        <div class="page-head"><h1>Ayarlar</h1></div>

        <section class="section" aria-labelledby="conn-h">
          <div class="section-head"><h2 id="conn-h">Bağlantı</h2></div>
          <p class="field-hint settings-lead">EGO sunucuları tarayıcıdan doğrudan okunmaya izin vermediği için istekler bir aracı sunucu üzerinden gider.</p>
          <div class="radio-list" role="radiogroup" aria-labelledby="conn-h">
            <label class="radio"><input type="radio" name="proxy" value="jina" ${s.proxyMode === 'jina' ? 'checked' : ''}>
              <span><strong>Ortak bağlantı (r.jina.ai)</strong><span>Kurulum gerekmez. Dakikada yaklaşık 18 istekle sınırlı, rota planlama çalışmaz.</span></span></label>
            <label class="radio"><input type="radio" name="proxy" value="custom" ${s.proxyMode === 'custom' ? 'checked' : ''}>
              <span><strong>Kendi sunucum (Cloudflare Worker)</strong><span>Daha hızlı, sınırsız yenileme ve rota planlama. Ücretsiz, kurulum adımları aşağıda.</span></span></label>
            <label class="radio"><input type="radio" name="proxy" value="direct" ${s.proxyMode === 'direct' ? 'checked' : ''}>
              <span><strong>Doğrudan</strong><span>Yalnızca tarayıcı eklentisiyle ya da geliştirme ortamında çalışır.</span></span></label>
          </div>
          ${s.proxyMode === 'custom' ? html`<form class="field custom-proxy" data-proxy-form>
            <label for="proxy-url">Worker adresi</label>
            <div class="inline-form">
              <input class="input" id="proxy-url" name="url" type="url" inputmode="url" placeholder="https://egoweb-proxy.kullanici.workers.dev" value="${s.customProxy}" required>
              <button class="btn" type="submit">Kaydet</button>
            </div>
          </form>` : ''}
          <details class="setup-steps">
            <summary>Kendi sunucunu nasıl kurarsın?</summary>
            <ol>
              <li><a href="https://dash.cloudflare.com" target="_blank" rel="noopener">dash.cloudflare.com</a> adresinde ücretsiz hesap aç.</li>
              <li><em>Workers &amp; Pages → Create → Create Worker</em>, bir ad ver (ör. egoweb-proxy) ve <em>Deploy</em> de.</li>
              <li><em>Edit code</em> ile açılan editördeki her şeyi sil, <a href="${REPO}/blob/main/proxy/worker.js" target="_blank" rel="noopener">proxy/worker.js</a> dosyasının tamamını yapıştır ve <em>Deploy</em> de.</li>
              <li>İsteğe bağlı: Worker ayarlarında <em>Variables</em> altına ALLOWED_ORIGINS = bu sitenin adresi (ör. https://kullanici.github.io) ekle.</li>
              <li>Burada <em>Kendi sunucum</em> seçeneğini seç, Worker adresini yaz, <em>Kaydet</em> ve <em>Bağlantıyı dene</em>.</li>
            </ol>
          </details>
          <div class="actions test-row">
            <button class="btn btn-sm" type="button" data-action="test" ${testState.status === 'running' ? 'disabled' : ''}>${icon('signal')} Bağlantıyı dene</button>
            ${testState.text ? html`<span class="status ${testState.status === 'ok' ? 'status-ontime' : testState.status === 'fail' ? 'status-late' : 'status-quiet'}" role="status">${testState.text}</span>` : ''}
          </div>
        </section>

        <section class="section" aria-labelledby="ref-h">
          <div class="section-head"><h2 id="ref-h">Yenileme sıklığı</h2></div>
          <div class="segmented" role="group" aria-labelledby="ref-h">
            ${[15, 20, 30, 60].map((n) => html`<button type="button" data-action="refresh-rate" data-n="${n}" aria-pressed="${s.refreshSec === n ? 'true' : 'false'}">${n} sn</button>`)}
          </div>
          <p class="field-hint">Durak sayfası bu aralıkla yenilenir. Ortak bağlantıda 20 sn ve üzeri önerilir.</p>
        </section>

        <section class="section" aria-labelledby="theme-h">
          <div class="section-head"><h2 id="theme-h">Görünüm</h2></div>
          <div class="segmented" role="group" aria-labelledby="theme-h">
            ${[['system', 'Sistem'], ['light', 'Açık'], ['dark', 'Koyu']].map(([v, l]) => html`<button type="button" data-action="theme" data-v="${v}" aria-pressed="${s.theme === v ? 'true' : 'false'}">${l}</button>`)}
          </div>
        </section>

        <section class="section" aria-labelledby="app-h">
          <div class="section-head"><h2 id="app-h">Uygulama</h2></div>
          <p class="field-hint settings-lead">EGOWEB'i bilgisayarına ya da telefonuna uygulama olarak ekle; Dock'tan veya ana ekrandan açılır.</p>
          <button class="btn btn-sm" type="button" data-action="install">${icon('plus')} Uygulama olarak yükle</button>
        </section>

        <section class="section" aria-labelledby="alarm-h">
          <div class="section-head"><h2 id="alarm-h">Alarmlar</h2></div>
          <label class="switch"><span>Alarm çalınca ses çıkar</span><input type="checkbox" data-sound ${s.sound ? 'checked' : ''}></label>
          <div class="switch">
            <span>Bildirim izni: <strong>${{ granted: 'verildi', denied: 'reddedildi', default: 'sorulmadı', unsupported: 'desteklenmiyor' }[perm]}</strong></span>
            ${perm === 'default' ? html`<button class="btn btn-sm" type="button" data-action="notify-perm">İzin ver</button>` : ''}
            ${perm === 'granted' ? html`<button class="btn btn-sm" type="button" data-action="chime">Sesi dene</button>` : ''}
          </div>
          ${perm === 'denied' ? html`<p class="field-hint">Bildirimleri açmak için tarayıcının site ayarlarından bu siteye izin ver.</p>` : ''}
        </section>

        <section class="section" aria-labelledby="data-h">
          <div class="section-head"><h2 id="data-h">Verilerim</h2></div>
          <p class="field-hint settings-lead">Favoriler ve ayarlar yalnızca bu tarayıcıda saklanır. Başka bir bilgisayara taşımak için yedek al.</p>
          <div class="actions">
            <button class="btn btn-sm" type="button" data-action="export">Yedek indir</button>
            <label class="btn btn-sm file-btn">Yedekten yükle<input type="file" accept="application/json,.json" data-import hidden></label>
            <button class="btn btn-sm" type="button" data-action="clear-cache">Önbelleği temizle</button>
            <button class="btn btn-sm btn-danger" type="button" data-action="reset">Her şeyi sıfırla</button>
          </div>
        </section>

        <section class="section about" aria-labelledby="about-h">
          <div class="section-head"><h2 id="about-h">Hakkında</h2></div>
          <p><strong>EGOWEB</strong>, Ankara'da EGO otobüslerini bilgisayardan takip etmek için yapılmış, açık kaynaklı ve resmi olmayan bir web uygulamasıdır. EGO Genel Müdürlüğü ya da Ankara Büyükşehir Belediyesi ile bağlantısı yoktur.</p>
          <p>Veriler EGO'nun herkese açık servislerinden (${HOST.replace('https://', '')}) alınır; doğruluğu EGO'ya bağlıdır. Hesap, kart bakiyesi gibi kişisel bilgiler kullanılmaz. Harita: © OpenStreetMap katkıcıları, © CARTO.</p>
          <p><a href="${REPO}" target="_blank" rel="noopener">Kaynak kodu GitHub'da</a></p>
          <p class="field-hint">Kısayollar: <kbd>⌘K</kbd> ya da <kbd>/</kbd> arama, <kbd>Esc</kbd> kapat.</p>
        </section>`);
    }

    async function test() {
      testState = { status: 'running', text: 'Deneniyor…' };
      draw();
      const t0 = performance.now();
      try {
        await transport.request(`${HOST}/hibrit/action.asp?FNC=Durak&KOD=51008&VER=3.1.0&LAN=tr`, { fresh: true, retries: 0 });
        const ms = Math.round(performance.now() - t0);
        let text = `Çalışıyor (${ms} ms).`;
        if (transport.supportsPost()) {
          try {
            await transport.request(`${HOST}/v1/route/compute`, { method: 'POST', body: { origin: { lat: 39.9208, lon: 32.8541 }, destination: { lat: 39.942, lon: 32.8547 } }, retries: 0 });
            text += ' Rota planlama da çalışıyor.';
          } catch {
            text += ' Rota planlama isteği geçmedi.';
          }
        }
        testState = { status: 'ok', text };
      } catch (err) {
        testState = { status: 'fail', text: messageFor(err) };
      }
      draw();
    }

    function download() {
      const blob = new Blob([JSON.stringify(store.exportData(), null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `egoweb-yedek-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    root.addEventListener('change', async (e) => {
      if (e.target.name === 'proxy') {
        store.updateSettings({ proxyMode: e.target.value });
        testState = { status: 'idle', text: '' };
        draw();
        if (e.target.value === 'custom') $('#proxy-url', root)?.focus();
      } else if (e.target.matches('[data-sound]')) {
        store.updateSettings({ sound: e.target.checked });
      } else if (e.target.matches('[data-import]')) {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          store.importData(JSON.parse(await file.text()));
          toast('Yedek yüklendi.');
          draw();
        } catch (err) {
          toast(err.message.startsWith('Bu dosya') ? err.message : 'Dosya okunamadı. EGOWEB yedeği olduğundan emin ol.', { type: 'error' });
        }
      }
    });

    root.addEventListener('submit', (e) => {
      if (!e.target.matches('[data-proxy-form]')) return;
      e.preventDefault();
      const url = new FormData(e.target).get('url').trim();
      try {
        const u = new URL(url);
        const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
        if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error();
        store.updateSettings({ customProxy: u.origin + u.pathname.replace(/\/+$/, '') });
        toast('Worker adresi kaydedildi.');
        test();
      } catch {
        toast('Geçerli bir https adresi yaz.', { type: 'error' });
      }
    });

    const off = delegate(root, {
      test,
      install: () => openInstall(),
      'refresh-rate': (el) => { store.updateSettings({ refreshSec: Number(el.dataset.n) }); draw(); },
      theme: (el) => { store.updateSettings({ theme: el.dataset.v }); draw(); },
      'notify-perm': async () => { await ensurePermission(); draw(); },
      chime: () => chime(),
      export: download,
      'clear-cache': () => { transport.clearCache(); toast('Önbellek temizlendi.'); },
      reset: () => {
        if (!confirm('Favoriler ve ayarlar silinecek. Emin misin?')) return;
        store.reset();
        transport.clearCache();
        draw();
        toast('Her şey sıfırlandı.');
      },
    });

    draw();
    return off;
  },
};
