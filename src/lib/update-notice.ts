const banner = () => document.querySelector<HTMLElement>('.update-notice[data-blog-build]');

function watchUpdates(initial: number) {
  let latest = initial;
  let dismissed = 0;
  let checkedAt = 0;
  let checking = false;

  function sync() {
    const box = banner();
    if (!box) return;
    const current = Number(box.dataset.blogBuild);
    latest = Math.max(latest, current);
    box.hidden = latest <= current || latest <= dismissed;
    const button = box.querySelector<HTMLButtonElement>('[data-update]')!;
    button.disabled = !navigator.onLine;
    button.onclick = () => location.reload();
    box.querySelector<HTMLButtonElement>('[data-later]')!.onclick = () => {
      dismissed = latest;
      box.hidden = true;
    };
  }

  async function check() {
    if (document.visibilityState !== 'visible' || !navigator.onLine || checking ||
        Date.now() - checkedAt < 30000 || !banner()) return;
    checking = true;
    checkedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch('/version.json', {
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal
      });
      if (!response.ok) return;
      const { build } = await response.json();
      if (Number.isSafeInteger(build) && build > latest) {
        latest = build;
        sync();
      }
    } catch {
      // A failed check must never interrupt reading or imply that a release exists.
    } finally {
      clearTimeout(timeout);
      checking = false;
    }
  }

  // Astro replaces the body during navigation, but keeps this module alive.
  document.addEventListener('astro:after-swap', sync);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', event => { if (event.persisted) void check(); });
  window.addEventListener('offline', sync);
  window.addEventListener('online', () => { sync(); void check(); });
  setTimeout(check, 5000);
  setInterval(check, 120000);
}

const initial = Number(banner()?.dataset.blogBuild);
if (import.meta.env.PROD && Number.isSafeInteger(initial)) watchUpdates(initial);
