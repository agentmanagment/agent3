// Service Worker for offline functionality
const CACHE_NAME = 'webmanagement-cache-v4';
const urlsToCache = [
  '/',
  '/index.html',
  '/offline.html',
  '/dashboard.html',
  '/withdrawal.html',
  '/deposit.html',
  '/commission.html',
  '/css/style.css',
  '/js/login.js',
  '/js/common.js',
  '/js/dashboard.js',
  '/js/withdrawal.js',
  '/js/deposit.js',
  '/js/commission.js',
  '/js/service-worker.js',
  '/manifest.json',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-solid-900.woff2',
  'https://managment.io/img/logo.svg'
];

// Install event - cache all required resources
self.addEventListener('install', event => {
  console.log('Service Worker installing with cache version:', CACHE_NAME);
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('Cache opened, adding resources');
        
        // First, try to cache all resources except offline.html
        return cache.addAll(urlsToCache.filter(url => url !== '/offline.html'))
          .then(() => {
            console.log('Basic resources cached successfully');
            
            // Then, handle offline.html with special care
            const offlineRequest = new Request('/offline.html', {
              cache: 'no-cache',
              headers: new Headers({
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0'
              })
            });
            
            // Try to fetch and cache offline.html with multiple fallbacks
            return fetch(offlineRequest)
              .then(response => {
                if (!response || !response.ok) {
                  throw new Error('Failed to fetch offline.html');
                }
                console.log('Successfully fetched offline.html with fresh copy');
                return cache.put('/offline.html', response);
              })
              .catch(error => {
                console.error('First attempt to cache offline.html failed:', error);
                // Try again with a different approach
                return fetch('/offline.html')
                  .then(response => {
                    if (!response || !response.ok) {
                      throw new Error('Second attempt failed');
                    }
                    console.log('Second attempt to cache offline.html succeeded');
                    return cache.put('/offline.html', response);
                  })
                  .catch(err => {
                    console.error('All attempts to cache offline.html failed:', err);
                    // As a last resort, try to create a simple response
                    const offlineContent = `
                      <!DOCTYPE html>
                      <html>
                      <head>
                        <meta charset="UTF-8">
                        <title>You are offline</title>
                        <style>
                          body { font-family: sans-serif; text-align: center; padding: 20px; }
                          h1 { color: #c00; }
                          button { padding: 10px; margin-top: 20px; }
                        </style>
                      </head>
                      <body>
                        <h1>You are offline</h1>
                        <p>Please check your internet connection and try again.</p>
                        <button onclick="window.location.reload()">Retry</button>
                      </body>
                      </html>
                    `;
                    const fallbackResponse = new Response(offlineContent, {
                      headers: { 'Content-Type': 'text/html' }
                    });
                    console.log('Using emergency fallback offline page');
                    return cache.put('/offline.html', fallbackResponse);
                  });
              });
          });
      })
      .then(() => {
        console.log('Installation complete, skipping waiting to take control immediately');
        return self.skipWaiting();
      })
      .catch(error => {
        console.error('Service worker installation failed:', error);
      })
  );
});

// Activate event - clean up old caches and take control immediately
self.addEventListener('activate', event => {
  const cacheWhitelist = [CACHE_NAME];
  console.log('Service Worker activating with cache:', CACHE_NAME);
  
  event.waitUntil(
    Promise.all([
      // Clean up old caches
      caches.keys().then(cacheNames => {
        return Promise.all(
          cacheNames.map(cacheName => {
            if (cacheWhitelist.indexOf(cacheName) === -1) {
              console.log('Deleting old cache:', cacheName);
              return caches.delete(cacheName);
            }
          })
        );
      }),
      // Take control of all clients immediately
      self.clients.claim().then(() => {
        console.log('Service worker has claimed all clients');
        
        // Notify all clients that the service worker has been updated
        self.clients.matchAll().then(clients => {
          clients.forEach(client => {
            client.postMessage({
              type: 'SERVICE_WORKER_UPDATED',
              cache: CACHE_NAME
            });
          });
        });
      })
    ])
  );
});

// Fetch event - serve from cache or network
self.addEventListener('fetch', event => {
  // Skip cross-origin requests except for specific CDNs we need
  if (!event.request.url.startsWith(self.location.origin) && 
      !event.request.url.startsWith('https://cdnjs.cloudflare.com') && 
      !event.request.url.startsWith('https://managment.io')) {
    console.log('Skipping cross-origin request:', event.request.url);
    return;
  }
  
  // Special handling for HTML navigation requests
  if (event.request.mode === 'navigate' || 
      (event.request.method === 'GET' && 
       event.request.headers.get('accept') && 
       event.request.headers.get('accept').includes('text/html'))) {
    
    console.log('Handling HTML navigation request:', event.request.url);
    event.respondWith(
      // Try network first for HTML pages
      fetch(event.request)
        .then(response => {
          // Cache the latest version of the page
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(event.request, responseToCache);
            console.log('Cached latest version of:', event.request.url);
          });
          return response;
        })
        .catch(error => {
          console.log('Navigation request failed, returning offline page:', error);
          // If network fails, try to get from cache first
          return caches.match(event.request)
            .then(cachedResponse => {
              if (cachedResponse) {
                console.log('Returning cached HTML page:', event.request.url);
                return cachedResponse;
              }
              // If not in cache, return the offline page
              console.log('No cached version, returning offline page');
              return caches.match('/offline.html');
            });
        })
    );
    return;
  }
  
  // For all other requests (CSS, JS, images, etc.)
  event.respondWith(
    // Try cache first for non-HTML resources
    caches.match(event.request)
      .then(response => {
        // Cache hit - return the response from cache
        if (response) {
          console.log('Cache hit for:', event.request.url);
          return response;
        }

        console.log('Cache miss for:', event.request.url);
        // Clone the request because it's a one-time use stream
        const fetchRequest = event.request.clone();

        // Try to fetch from network
        return fetch(fetchRequest)
          .then(response => {
            // Check if we received a valid response
            if (!response || response.status !== 200 || response.type !== 'basic') {
              return response;
            }

            // Clone the response because it's a one-time use stream
            const responseToCache = response.clone();

            // Cache the fetched response
            caches.open(CACHE_NAME)
              .then(cache => {
                cache.put(event.request, responseToCache);
                console.log('Cached new resource:', event.request.url);
              });

            return response;
          })
          .catch(error => {
            // Network request failed, try to serve from cache again (redundant check but safer)
            console.log('Fetch failed for resource:', event.request.url, error);
            
            return caches.match(event.request)
              .then(cachedResponse => {
                if (cachedResponse) {
                  console.log('Returning cached version after network failure:', event.request.url);
                  return cachedResponse;
                }
                
                // If it's an image, we could return a placeholder image
                if (event.request.destination === 'image') {
                  console.log('Image request failed, could return placeholder');
                  // For now, return offline page, but in production you might want a placeholder image
                  return caches.match('/offline.html');
                }
                
                // For other resources, return the offline page
                console.log('No cached version available, returning offline page for:', event.request.url);
                return caches.match('/offline.html');
              });
          });
      })
  );
});