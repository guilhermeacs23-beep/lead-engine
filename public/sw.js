// Service worker do Lead+ — só recebe os avisos da agenda.
// Fica de pé mesmo com a aba fechada (enquanto o navegador estiver aberto),
// que é o que faz o aviso aparecer "como o Outlook".

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (e) => {
  let d = {}
  try { d = e.data ? e.data.json() : {} } catch { d = { title: 'Lead+', body: e.data && e.data.text() } }
  e.waitUntil(self.registration.showNotification(d.title || 'Lead+', {
    body: d.body || '',
    tag: d.tag || 'lead-plus',
    renotify: true,
    // fica na tela até a pessoa fechar, como lembrete de reunião
    requireInteraction: true,
    icon: '/logo-lp.png',
    badge: '/logo-lp.png',
    data: { url: d.url || '/calendario' },
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const alvo = new URL(e.notification.data?.url || '/calendario', self.location.origin).href
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of abertas) {
      if (c.url.startsWith(self.location.origin)) { await c.focus(); return c.navigate(alvo) }
    }
    return self.clients.openWindow(alvo)
  })())
})
