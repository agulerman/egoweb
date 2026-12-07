import { html, render } from '../lib/html.js';
import { emptyState } from '../components/ui.js';

export default {
  title: () => 'Sayfa bulunamadı',
  mount(root) {
    render(root, emptyState({
      title: 'Bu sayfa yok',
      body: 'Bağlantı eksik ya da eski olabilir.',
      action: html`<a class="btn btn-primary" href="#/">Ana sayfaya dön</a>`,
    }));
  },
};
