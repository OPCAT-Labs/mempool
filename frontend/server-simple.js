const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 4000;

// Backend endpoints configuration
const BACKEND_API = process.env.BACKEND_API || 'https://testnet.opcatlabs.io';
const ELECTRS_API = process.env.ELECTRS_API || 'http://157.245.154.198:3006';
const TRACKER_API = process.env.TRACKER_API || 'http://157.245.154.198:3000';

const distFolder = path.join(__dirname, 'dist/mempool/browser');
const defaultLang = 'en-US';

// Optional same-origin mount of the other OP_CAT network (R3700 frontend):
// with OPCAT_PEER_ORIGIN set, this host also serves the peer network under
// /<peer>/ (e.g. /zh/testnet/ on the mainnet host) and proxies /<peer>/api/*
// and /<peer>/api/v1/ws to the peer explorer. Unset = one network per host,
// and the frontend links to the other host instead.
const HOST_NETWORK = (process.env.OPCAT_DEFAULT_NETWORK || process.env.MEMPOOL_NETWORK) === 'testnet' ? 'testnet' : 'mainnet';
const PEER_NETWORK = HOST_NETWORK === 'testnet' ? 'mainnet' : 'testnet';
const PEER_ORIGIN = process.env.OPCAT_PEER_ORIGIN || '';

console.log(`[server] Starting simple Express server...`);
console.log(`[server] Serving files from: ${distFolder}`);
console.log(`[server] Backend API: ${BACKEND_API}`);
console.log(`[server] Electrs API: ${ELECTRS_API}`);
console.log(`[server] Tracker API: ${TRACKER_API}`);
console.log(`[server] Network: ${HOST_NETWORK}, peer mount: ${PEER_ORIGIN ? `/${PEER_NETWORK}/ -> ${PEER_ORIGIN}` : 'off'}`);

// ======================
// Peer network mount (optional)
// ======================

let peerProxy = null;
if (PEER_ORIGIN) {
  peerProxy = createProxyMiddleware({
    target: PEER_ORIGIN,
    changeOrigin: true,
    pathRewrite: { [`^/${PEER_NETWORK}/`]: '/' },
    onProxyReq: (proxyReq) => {
      proxyReq.removeHeader('cookie');
      proxyReq.removeHeader('authorization');
    },
  });

  const configFile = path.join(distFolder, 'resources/config.js');
  const baseConfig = fs.existsSync(configFile) ? fs.readFileSync(configFile, 'utf8') : 'window.__env = window.__env || {};\n';
  const withEnv = (config, env) => config + '\nObject.assign(window.__env, ' + JSON.stringify(env) + ');\n';
  const hostConfig = withEnv(baseConfig, { OPCAT_DEFAULT_NETWORK: HOST_NETWORK });
  const peerConfig = withEnv(baseConfig.replace(/window\.__env\.ROOT_NETWORK\s*=\s*[^;]*;/, ''), {
    ROOT_NETWORK: PEER_NETWORK,
    OPCAT_DEFAULT_NETWORK: HOST_NETWORK,
    SERVICES_API: '/api/v1/services',
    ...(PEER_NETWORK === 'testnet' ? { HISTORICAL_PRICE: false, ACCELERATOR_BUTTON: false } : {}),
  });
  const sendConfig = (config) => (req, res) => {
    res.type('application/javascript').set('Cache-Control', 'no-store').send(config);
  };
  app.get('/resources/config.js', sendConfig(hostConfig));
  app.get(`/${PEER_NETWORK}/resources/config.js`, sendConfig(peerConfig));

  // Peer API (incl. /api/tracker and /api/v1/*): read-only plus the bulk
  // txid lookup. Transaction broadcasts are never forwarded to the peer.
  app.use(`/${PEER_NETWORK}/api`, (req, res, next) => {
    const bulk = req.method === 'POST' && req.path === '/v1/txs/bulk';
    if (!bulk && req.method !== 'GET' && req.method !== 'HEAD') {
      return res.sendStatus(405);
    }
    return peerProxy(req, res, next);
  });

  // Pages and static files under /<peer>/ or /<lang>/<peer>/ are the same
  // build; strip the segment and remember the mount for the HTML shell.
  const mountPattern = new RegExp(`^(/[a-z]{2}(?:-[A-Z]{2})?)?/${PEER_NETWORK}(?=/|$)`);
  app.use((req, res, next) => {
    const match = req.path.match(mountPattern);
    if (match) {
      res.locals.mount = PEER_NETWORK;
      req.url = (match[1] || '') + (req.path.slice(match[0].length) || '/') + req.url.slice(req.path.length);
    }
    next();
  });
}

// ======================
// BTC hashrate reference
// ======================

// The mining page compares the OP_CAT hashrate with Bitcoin's. Fetch that
// reference server-side so browsers never call mempool.space directly: GET
// only, no client headers forwarded, one shared 5-minute cache, and only the
// field the frontend reads is returned.
const BTC_REFERENCE_URL = process.env.BTC_REFERENCE_URL || 'https://mempool.space/api/v1/mining/pools/24h';
const BTC_REFERENCE_TTL = 5 * 60 * 1000;
const BTC_REFERENCE_TIMEOUT = 8000;
let btcReference = null; // { at, body }
let btcReferencePending = null;

async function fetchBtcReference() {
  const response = await fetch(BTC_REFERENCE_URL, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(BTC_REFERENCE_TIMEOUT),
  });
  if (!response.ok) {
    throw new Error(`upstream status ${response.status}`);
  }
  const { lastEstimatedHashrate } = await response.json();
  if (typeof lastEstimatedHashrate !== 'number' || !Number.isFinite(lastEstimatedHashrate)) {
    throw new Error('upstream lastEstimatedHashrate missing');
  }
  return { lastEstimatedHashrate };
}

app.get('/api/v1/btc-reference/pools/24h', async (req, res) => {
  if (!btcReference || Date.now() - btcReference.at >= BTC_REFERENCE_TTL) {
    try {
      btcReferencePending = btcReferencePending || fetchBtcReference();
      btcReference = { at: Date.now(), body: await btcReferencePending };
    } catch (e) {
      console.error(`[server] BTC reference failed: ${e.message}`);
      return res.status(502).set('Cache-Control', 'no-store').json({ error: 'upstream unavailable' });
    } finally {
      btcReferencePending = null;
    }
  }
  res.set('Cache-Control', 'public, max-age=300').json(btcReference.body);
});

// ======================
// API Proxy Configuration
// ======================

// 1. Tracker API - /api/tracker/ -> TRACKER_API
app.use('/api/tracker', createProxyMiddleware({
  target: TRACKER_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api/tracker': '',
  },
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] Tracker: ${req.method} ${req.url} -> ${TRACKER_API}${req.path.replace('/api/tracker', '')}`);
  },
}));

// 2. Testnet API - /testnet/api/ -> BACKEND_API/api/v1/ (legacy, all methods)
// Skipped when the peer mount serves /testnet/api (mainnet host with
// OPCAT_PEER_ORIGIN set); that route is read-only and goes to the peer.
if (!(peerProxy && PEER_NETWORK === 'testnet')) {
  app.use('/testnet/api', createProxyMiddleware({
    target: BACKEND_API,
    changeOrigin: true,
    pathRewrite: {
      '^/testnet/api': '/api/v1',
    },
    onProxyReq: (proxyReq, req, res) => {
      console.log(`[proxy] Testnet: ${req.method} ${req.url} -> ${BACKEND_API}/api/v1${req.path.replace('/testnet/api', '')}`);
    },
  }));
}

// 3. Address UTXO endpoint - /api/address/.*/utxo -> ELECTRS_API
app.use(/^\/api\/address\/.*\/utxo$/, createProxyMiddleware({
  target: ELECTRS_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api': '',
  },
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] Address UTXO: ${req.method} ${req.url} -> ${ELECTRS_API}${req.path.replace('/api', '')}`);
  },
}));

// 3b. Scripthash UTXO endpoint - /api/scripthash/.*/utxo -> ELECTRS_API
// NOTE: the mount regex MUST be end-anchored ($). Express `app.use()` only
// matches a RegExp mount path when it spans the whole request path, so an
// unanchored prefix like /^\/api\/scripthash\// never matches and would fall
// through to the general /api backend rule (which has no utxo route -> 404).
app.use(/^\/api\/scripthash\/.*\/utxo$/, createProxyMiddleware({
  target: ELECTRS_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api': '',
  },
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] Scripthash UTXO: ${req.method} ${req.url} -> ${ELECTRS_API}${req.path.replace('/api', '')}`);
  },
}));

// 4. Scripthash txs endpoint - /api/scripthash/.*/txs -> BACKEND_API/api/v1/
app.use(/^\/api\/scripthash\/.*\/txs$/, createProxyMiddleware({
  target: BACKEND_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api': '/api/v1',
  },
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] Scripthash txs: ${req.method} ${req.url} -> ${BACKEND_API}/api/v1${req.path.replace('/api', '')}`);
  },
}));

// 5. Scripthash endpoints - /api/scripthash/ -> ELECTRS_API
app.use(/^\/api\/scripthash\//, createProxyMiddleware({
  target: ELECTRS_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api': '',
  },
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] Scripthash: ${req.method} ${req.url} -> ${ELECTRS_API}${req.path.replace('/api', '')}`);
  },
}));

// 6. Address txs endpoint - /api/address/.*/txs -> ELECTRS_API
app.use(/^\/api\/address\/.*\/txs/, createProxyMiddleware({
  target: ELECTRS_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api': '',
  },
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] Address txs: ${req.method} ${req.url} -> ${ELECTRS_API}${req.path.replace('/api', '')}`);
  },
}));

// 7. Address endpoints - /api/address/ -> ELECTRS_API
app.use(/^\/api\/address\//, createProxyMiddleware({
  target: ELECTRS_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api': '',
  },
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] Address: ${req.method} ${req.url} -> ${ELECTRS_API}${req.path.replace('/api', '')}`);
  },
}));

// 8. WebSocket for API v1 - /api/v1/ws -> BACKEND_API
// NOTE: `ws: true` is intentionally NOT set on any middleware. With ws:true,
// http-proxy-middleware lazily subscribes its own server 'upgrade' listener on
// the first HTTP request through the middleware, and that listener matches ALL
// upgrade requests (Express mount paths are not applied to upgrades). With
// several ws:true middlewares, one upgrade gets proxied multiple times onto the
// same socket, corrupting frames ("Invalid frame header" / "RSV1 must be clear").
// Upgrades are instead routed exactly once in server.on('upgrade') below.
const wsV1Proxy = createProxyMiddleware({
  target: BACKEND_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api/v1/ws': '/',
  },
});
app.use('/api/v1/ws', wsV1Proxy);

// 9. API v1 - /api/v1/ -> BACKEND_API/api/v1/
app.use('/api/v1', createProxyMiddleware({
  target: BACKEND_API,
  changeOrigin: true,
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] API v1: ${req.method} ${req.url} -> ${BACKEND_API}${req.path}`);
  },
}));

// 10. General API - /api/ -> BACKEND_API/api/v1/
app.use('/api', createProxyMiddleware({
  target: BACKEND_API,
  changeOrigin: true,
  pathRewrite: {
    '^/api': '/api/v1',
  },
  onProxyReq: (proxyReq, req, res) => {
    console.log(`[proxy] API: ${req.method} ${req.url} -> ${BACKEND_API}/api/v1${req.path.replace('/api', '')}`);
  },
}));

// 11. Main WebSocket - /ws -> BACKEND_API
const wsProxy = createProxyMiddleware({
  target: BACKEND_API,
  changeOrigin: true,
  pathRewrite: {
    '^/ws': '/',
  },
});
app.use('/ws', wsProxy);

// ======================
// Static File Serving
// ======================

// Serve resources with longer cache
app.use('/resources', express.static(path.join(distFolder, 'resources'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    // config.* and customize.* files should have shorter cache
    if (filePath.includes('config.') || filePath.includes('customize.')) {
      res.setHeader('Cache-Control', 'public, max-age=300'); // 5 minutes
    }
  }
}));

// Serve static files for each language
const supportedLanguages = ['zh', 'en-US', 'fr', 'ru', 'es', 'ar', 'ja', 'ko'];

// HTML is served by the fallback below (no-cache); content-hashed JS/CSS can
// be cached for a long time, everything else for 10 minutes.
const fingerprint = /\.[a-f0-9]{16}\.(?:js|css)$/;
const staticOptions = {
  maxAge: '10m',
  index: false,
  setHeaders: (res, filePath) => {
    if (fingerprint.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  },
};

// Serve language-specific static files
supportedLanguages.forEach(lang => {
  const langPath = path.join(distFolder, lang);
  app.use(`/${lang}`, express.static(langPath, staticOptions));
});

// Serve static files from default language (for root-level assets)
app.use(express.static(path.join(distFolder, defaultLang), staticOptions));

// Static API docs
app.get(['/api', '/api/'], (req, res) => {
  res.sendFile(path.join(distFolder, defaultLang, 'index.html'));
});

// Fallback for HTML routes only - don't intercept static files
app.get('*', (req, res) => {
  // Skip if it's a static file request
  const ext = path.extname(req.path);
  if (ext && ext !== '.html') {
    return res.status(404).send('File not found');
  }
  // Determine language from the first path segment or use default
  const urlLang = req.path.split('/')[1];
  const lang = supportedLanguages.includes(urlLang) ? urlLang : defaultLang;

  const indexPath = path.join(distFolder, lang, 'index.html');
  fs.readFile(indexPath, 'utf8', (err, html) => {
    if (err) {
      console.error(`[server] Error serving ${indexPath}:`, err.message);
      return res.status(404).send('Not found');
    }
    const mount = res.locals.mount;
    if (mount) {
      html = html.replace(/<base href="([^"]*)">/, `<base href="$1${mount}/">`)
        .replace('src="/resources/config.js"', `src="/${mount}/resources/config.js"`);
    }
    const isTestnet = mount ? mount === 'testnet' : HOST_NETWORK === 'testnet';
    if (isTestnet) {
      html = html.replaceAll('mempool.opcatlabs.io', 'testnet.opcatlabs.io')
        .replaceAll('Explore OP_CAT Layer blocks', 'Explore OP_CAT Layer testnet blocks')
        .replace('name="twitter:title" content="OP_CAT Layer Explorer"', 'name="twitter:title" content="Testnet · OP_CAT"');
    }
    res.set('Cache-Control', 'no-cache').type('html').send(html);
  });
});

// ======================
// Start Server
// ======================

const server = app.listen(PORT, () => {
  console.log(`\n========================================`);
  console.log(`  Mempool Frontend Server`);
  console.log(`========================================`);
  console.log(`  URL: http://localhost:${PORT}`);
  console.log(`  Static files: ${distFolder}`);
  console.log(`  Default language: ${defaultLang}`);
  console.log(`========================================\n`);
});

// Handle WebSocket upgrade — route each upgrade to exactly one proxy
server.on('upgrade', (req, socket, head) => {
  console.log(`[server] WebSocket upgrade request: ${req.url}`);
  if (peerProxy && req.url.startsWith(`/${PEER_NETWORK}/api/v1/ws`)) {
    delete req.headers.cookie;
    delete req.headers.authorization;
    // Strip the /<peer> prefix here instead of relying on pathRewrite during upgrade
    req.url = req.url.slice(PEER_NETWORK.length + 1);
    peerProxy.upgrade(req, socket, head);
  } else if (req.url.startsWith('/api/v1/ws')) {
    wsV1Proxy.upgrade(req, socket, head);
  } else if (req.url.startsWith('/ws')) {
    wsProxy.upgrade(req, socket, head);
  } else {
    socket.destroy();
  }
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[server] SIGTERM received, shutting down gracefully...');
  server.close(() => {
    console.log('[server] Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('\n[server] SIGINT received, shutting down gracefully...');
  server.close(() => {
    console.log('[server] Server closed');
    process.exit(0);
  });
});
