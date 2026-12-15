if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/member-app/sw.js').catch(() => {});
}
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  window.gymInstall = event;
});
window.addEventListener('appinstalled', () => {
  delete window.gymInstall;
});
