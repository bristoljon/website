// Mobile hints, as a bar along the bottom of the screen: install as an app (the browser's own
// prompt where there is one, Share > Add to Home Screen on iOS), and turn a phone sideways for
// the side-by-side layout. Each hint can be dismissed for good.

const mq = (q) => matchMedia(q).matches;
const touch = mq('(pointer: coarse)');
const phone = touch && Math.min(screen.width, screen.height) < 600;
const installed = () => mq('(display-mode: standalone)') || mq('(display-mode: fullscreen)') || navigator.standalone === true;
// iPadOS reports itself as a Mac with touch
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1 && !/Android/.test(navigator.userAgent));
const hasManifest = !!document.querySelector('link[rel="manifest"]');

const store = {
  get: (k) => { try { return localStorage.getItem(`contours.${k}`) === '1'; } catch { return false; } },
  set: (k) => { try { localStorage.setItem(`contours.${k}`, '1'); } catch { /* private mode */ } },
};

const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4" /><path d="M6 11H5v10h14V11h-1" /></svg>';
const ROTATE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2" width="10" height="16" rx="2" /><path d="M3 14a9 9 0 0 0 7 7.5M3 14l-1 3M3 14l3 1" /></svg>';
const INSTALL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10M8 10l4 4 4-4" /><path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" /></svg>';

export function initPrompts() {
  if (!touch) return;
  const bar = document.createElement('div');
  bar.className = 'tips';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Tips');
  bar.innerHTML = `
    <div class="tip" data-tip="install" hidden>
      <span class="tip-icon">${INSTALL_ICON}</span>
      <span class="tip-text"></span>
      <button class="tip-action primary" type="button" hidden>Install</button>
      <button class="tip-close" type="button" aria-label="Dismiss">×</button>
    </div>
    <div class="tip" data-tip="rotate" hidden>
      <span class="tip-icon">${ROTATE_ICON}</span>
      <span class="tip-text">Turn your phone sideways to see the map and the model side by side.</span>
      <button class="tip-close" type="button" aria-label="Dismiss">×</button>
    </div>`;
  document.body.append(bar);

  const tip = (name) => bar.querySelector(`[data-tip="${name}"]`);
  const install = tip('install'), rotate = tip('rotate');
  const action = install.querySelector('.tip-action');
  let deferred = null;

  function sync() {
    const canInstall = hasManifest && !installed() && (deferred || isIOS);
    install.hidden = !canInstall || store.get('installDismissed');
    if (!install.hidden) {
      action.hidden = !deferred;
      install.querySelector('.tip-text').innerHTML = deferred
        ? 'Install Contour Maker as an app.'
        : `Install as an app: tap Share ${SHARE_ICON} then <b>Add to Home Screen</b>.`;
    }
    rotate.hidden = !phone || !mq('(orientation: portrait)') || store.get('rotateDismissed');
    bar.hidden = install.hidden && rotate.hidden;
  }

  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; sync(); });
  addEventListener('appinstalled', () => { deferred = null; store.set('installDismissed'); sync(); });
  action.addEventListener('click', async () => {
    const d = deferred;
    deferred = null;
    try { d.prompt(); await d.userChoice; } catch { /* already used */ }
    sync();
  });
  for (const [el, key] of [[install, 'installDismissed'], [rotate, 'rotateDismissed']])
    el.querySelector('.tip-close').addEventListener('click', () => { store.set(key); sync(); });
  matchMedia('(orientation: portrait)').addEventListener('change', sync);
  matchMedia('(display-mode: standalone)').addEventListener('change', sync);
  sync();
}
