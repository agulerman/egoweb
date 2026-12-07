import { html } from '../lib/html.js';
import * as install from '../lib/install.js';
import { openSheet, toast } from './overlays.js';

const STEPS = {
  'mac-safari': html`<ol class="install-steps"><li>Safari'nin üst menüsünden <strong>Dosya</strong>'yı aç.</li><li><strong>Dock'a Ekle</strong>'yi seç ve <strong>Ekle</strong>'ye tıkla.</li><li>EGOWEB artık Dock'ta ve Launchpad'de ayrı bir uygulama olarak açılır.</li></ol>`,
  ios: html`<ol class="install-steps"><li>Safari'de alttaki <strong>Paylaş</strong> düğmesine dokun.</li><li><strong>Ana Ekrana Ekle</strong>'yi seç ve <strong>Ekle</strong>'ye dokun.</li><li>EGOWEB ana ekranında bir uygulama gibi açılır.</li></ol>`,
  firefox: html`<p>Firefox bilgisayarda uygulama yüklemeyi desteklemiyor. Bu sayfayı <strong>Safari</strong>, <strong>Chrome</strong> ya da <strong>Edge</strong> ile açıp oradan yükleyebilirsin.</p>`,
  chromium: html`<ol class="install-steps"><li>Adres çubuğunun sağındaki <strong>Yükle</strong> simgesine tıkla (ekranlı bir ok).</li><li>Göremiyorsan tarayıcı menüsünden <strong>EGOWEB'i yükle</strong> ya da <strong>Uygulamalar → Bu siteyi uygulama olarak yükle</strong>'yi seç.</li></ol>`,
};

export async function openInstall() {
  if (install.isInstalled()) {
    toast('EGOWEB zaten uygulama olarak açık.');
    return;
  }
  if (install.canPrompt()) {
    const outcome = await install.prompt();
    if (outcome === 'accepted') toast('EGOWEB yüklendi.');
    return;
  }
  openSheet({ title: 'Uygulama olarak yükle', content: STEPS[install.platform()] });
}
