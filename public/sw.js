// Necessário para o Android oferecer "Instalar aplicativo". Não guarda nada em cache:
// o painel sempre mostra a situação real do WhatsApp.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
