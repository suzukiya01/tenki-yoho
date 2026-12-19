export function registerAppWorker() {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return;
  const { serviceWorker } = navigator;
  let controlled = Boolean(serviceWorker.controller);
  let reloading = false;
  serviceWorker.addEventListener('controllerchange', () => {
    if (controlled && serviceWorker.controller && !reloading) {
      reloading = true;
      location.reload();
    }
    controlled = Boolean(serviceWorker.controller);
  });
  const scope = import.meta.env.BASE_URL;
  void serviceWorker.register(`${scope}sw.js`, { scope, updateViaCache: 'none' }).then((registration) => {
    // An offline start can keep using the installed worker even if its update check fails.
    if (registration.active && navigator.onLine) return registration.update().catch(() => undefined);
  }).catch((error) => {
    if (navigator.onLine) console.warn('Service Workerを登録できませんでした。', error);
  });
}
