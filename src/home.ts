import { mountImporter } from './import/ui';

mountImporter(document.getElementById('importer')!, { playHref: 'play.html' });

const serial = 'serial' in navigator;
document.getElementById('serial-missing')!.hidden = serial;

if ('serviceWorker' in navigator && !import.meta.env.DEV) void navigator.serviceWorker.register('sw.js').catch(() => {});
