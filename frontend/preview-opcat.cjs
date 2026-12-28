// Local, read-only preview of the Angular production build with same-origin OP_CAT network switching.
// Run from frontend after generating config, installing packages and building locales.
const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const https = require('node:https');
const path = require('node:path');
const fs = require('node:fs');

const builds = path.join(__dirname, 'dist/mempool');
const synced = path.resolve(__dirname, '../../output/languages-auto/current');
const locales = ['zh', 'en-US', 'fr', 'ru', 'es', 'ar', 'ja', 'ko'];
// The automatic release is immutable. Explicit standalone builds go through
// the same language and chunk checks before either network can use them.
async function selection() {
  if (!process.env.PREVIEW_BUILD) {
    try {
      const root = await fs.promises.realpath(path.join(synced, '.explorer'));
      const releases = path.join(path.dirname(synced), 'releases');
      if (path.dirname(path.dirname(root)) !== releases || path.basename(root) !== '.explorer') {
        throw new Error('Unexpected synchronized build path');
      }
      return root;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  const root = await fs.promises.realpath(pointer);
  if (path.dirname(root) !== builds) throw new Error('Expected a build under dist/mempool');
  return root;
}
const pointer = path.join(builds, process.env.PREVIEW_BUILD || 'browser');
const fingerprint = /\.[a-f0-9]{16}\.(?:js|css)$/;
const assets = {
  index: false,
  redirect: false,
  setHeaders(res, file) {
    // Only Angular's fingerprinted build assets can outlive a new build.
    if (fingerprint.test(file)) {
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
  },
};

// A normal build directory stays fixed. For rolling local previews, atomically
// replace a symlink to a sibling build. Pin each reader to the resolved directory
// so an in-flight request never follows the new link half way through.
let releases = [];
async function readRelease(root) {
  const shells = new Map();
  const files = express.static(root, assets);
  const english = express.static(path.join(root, 'en-US'), assets);
  const chunks = new Map();
  const available = (await fs.promises.readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(entry.name));
  if (available.length !== locales.length || available.some(entry => !locales.includes(entry.name))) {
    throw new Error('Expected exactly eight OP_CAT locales');
  }
  await Promise.all(locales.map(async name => {
    const folder = path.join(root, name);
    const html = await fs.promises.readFile(path.join(folder, 'index.html'), 'utf8');
    const base = name === 'en-US' ? '/' : '/' + name + '/';
    const refs = Array.from(html.matchAll(/(?:src|href)="([\w.-]+\.(?:css|js))"/g), m => m[1]);
    if (!html.includes('<base href="' + base + '">') || !html.includes('src="/resources/config.js"') ||
        !html.includes('src="/resources/opcat/opcat-language.js"') ||
        !refs.some(file => /^main\..+\.js$/.test(file))) {
      throw new Error('Invalid preview shell for ' + name);
    }
    const entries = await fs.promises.readdir(folder, { withFileTypes: true });
    for (const file of entries) {
      if (!file.isFile() || !fingerprint.test(file.name)) continue;
      chunks.set('/' + name + '/' + file.name, files);
      if (name === 'en-US') chunks.set('/' + file.name, english);
    }
    await Promise.all(refs.map(async file => {
      if (!chunks.has('/' + name + '/' + file) || !(await fs.promises.stat(path.join(folder, file))).size) {
        throw new Error('Missing or empty ' + name + '/' + file);
      }
    }));
    shells.set(name, html);
  }));
  return { root, shells, files, english, chunks };
}

async function refresh() {
  const root = await selection();
  if (releases[0]?.root === root) return;
  const next = await readRelease(root);
  // A newer selection (including rollback) may have won during async I/O.
  if (root !== await selection()) return;
  // Bound lookup cost even during a long local preview session.
  releases = [next, ...releases.filter(r => r.root !== root).slice(0, 7)];
  console.log('OP_CAT preview ready:', root);
}

// After a service restart, old tabs can request content-hashed chunks from
// previous local builds. Historical HTML must never become a fallback shell.
let previous = [];
async function retainChunks() {
  const entries = await fs.promises.readdir(builds, { withFileTypes: true }).catch(() => []);
  const candidates = await Promise.all(entries.filter(e => e.isDirectory() && /^inline\d+[a-z]*$/.test(e.name))
    .map(async e => {
      const root = path.join(builds, e.name);
      return { root, time: (await fs.promises.stat(root)).mtimeMs };
    }));
  previous = candidates.sort((a, b) => b.time - a.time).slice(0, 8).map(c => c.root);
}

function serveAsset(req, res, next) {
  // Older tabs can still open lazy routes. Only retain versioned JS/CSS,
  // keyed by the complete locale path (two languages can share a filename).
  if (fingerprint.test(req.path)) {
    for (const release of releases) {
      const serve = release.chunks.get(req.path);
      if (serve && fs.existsSync(release.root)) return serve(req, res, next);
    }
    const match = req.path.match(/^\/(?:([a-z]{2}(?:-[A-Z]{2})?)\/)?([\w.-]+\.[a-f0-9]{16}\.(?:js|css))$/);
    if (match) {
      for (const root of previous) {
        const file = path.join(root, match[1] || 'en-US', match[2]);
        if (fs.existsSync(file)) return res.sendFile(file, { maxAge: '1y', immutable: true });
      }
    }
  }
  const current = releases[0];
  current.files(req, res, err => err ? next(err) : current.english(req, res, next));
}

const mainPort = Number(process.env.PORT || 4320);
const testPort = Number(process.env.TESTNET_PORT || (mainPort + 1));
if (mainPort === testPort) throw new Error('Each network needs its own preview port.');
const baseConfig = fs.readFileSync(path.join(__dirname, 'src/resources/config.js'), 'utf8');

const origins = {
  mainnet: 'https://mempool.opcatlabs.io',
  testnet: 'https://testnet.opcatlabs.io',
};

// Keep old bookmarks on both ports. Only the pathname changes when switching
// in a wallet. Each document carries its own network; no active-network cookie.
function serveNetwork(port, peerPort, defaultNetwork) {
  const app = express();
  const upstream = {
    target: origins[defaultNetwork], changeOrigin: true, secure: true, logLevel: 'error',
    router: req => origins[req.url.match(/^\/(mainnet|testnet)\//)?.[1] || defaultNetwork],
    pathRewrite: { '^/(mainnet|testnet)/': '/' },
  };
  const proxy = createProxyMiddleware({
    ...upstream,
    // Discard abandoned requests on reload. A client may close its response
    // after sending the entire GET, so req.aborted alone is insufficient.
    agent: new https.Agent({ keepAlive: true, maxSockets: 24, maxFreeSockets: 4, timeout: 25000 }),
    proxyTimeout: 26000,
    onProxyReq(upstream, req, res) {
      const cancel = () => upstream.destroy();
      if (res.destroyed) return cancel();
      // Historical charts can take over 10s to return their first byte.
      // A short retry window would cancel valid responses twice in a row.
      const snapshot = req.method === 'GET' && req.path === '/api/v1/init-data';
      const chart = req.method === 'GET' &&
        /^\/api\/v1\/(?:statistics|mining\/(?:hashrate|pools|blocks\/(?:fees|fee-rates|sizes-weights)))(?:\/|$)/.test(req.path);
      const tracker = req.path.startsWith('/api/tracker/');
      const firstByteMs = chart || tracker ? 24000 : snapshot ? 20000 : 15000;
      upstream.setTimeout(firstByteMs + 1000);
      res.once('close', cancel);
      const deadline = setTimeout(() => {
        if (!res.headersSent) upstream.destroy(Object.assign(new Error('Upstream timeout'), { code: 'ETIMEDOUT' }));
      }, firstByteMs);
      const cleanup = () => {
        clearTimeout(deadline);
        res.off('close', cancel);
      };
      upstream.once('close', cleanup);
      res.once('finish', cleanup);
    },
    onError(error, req, res) {
      if (res.destroyed || res.headersSent) return;
      if (req.method === 'GET' && !req.retried && ['ECONNRESET', 'ETIMEDOUT'].includes(error.code)) {
        req.retried = true;
        setTimeout(() => {
          if (!res.destroyed) proxy(req, res, () => res.sendStatus(502));
        }, 300);
        return;
      }
      res.sendStatus(502);
    },
  });
  for (const prefix of ['', '/mainnet', '/testnet']) {
    const network = prefix.slice(1) || defaultNetwork;
    const config = baseConfig.replaceAll(origins.mainnet, origins[network])
      .replace(/window\.__env\.ROOT_NETWORK\s*=\s*[^;]*;/, '') +
      '\nObject.assign(window.__env, ' + JSON.stringify({
        ROOT_NETWORK: network, OPCAT_DEFAULT_NETWORK: defaultNetwork,
        OPCAT_PEER_PORT: peerPort, SERVICES_API: '/api/v1/services',
        ...(network === 'testnet' ? { HISTORICAL_PRICE: false, ACCELERATOR_BUTTON: false } : {}),
      }) + ');\n';
    app.get(prefix + '/resources/config.js', (_, res) => {
      res.type('application/javascript').set('Cache-Control', 'no-store').send(config);
    });
  }

  app.use((req, res, next) => {
    if (/^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(?:testnet4|signet)(?:\/|$)/.test(req.path)) return res.sendStatus(404);
    const route = req.path.replace(/^\/(mainnet|testnet)(?=\/)/, '');
    if (!route.startsWith('/api/') && !route.startsWith('/resources/mining-pools/')) return next();
    // The bulk lookup accepts a list of transaction IDs. Never forward broadcasts.
    const bulk = req.method === 'POST' && route === '/api/v1/txs/bulk';
    if (!bulk && !['GET', 'HEAD'].includes(req.method)) return res.sendStatus(405);
    delete req.headers.cookie;
    delete req.headers.authorization;
    return proxy(req, res, next);
  });
  app.use('/resources', express.static(path.join(__dirname, 'src/resources'), { fallthrough: false }));
  // Optional local screenshots and review notes. Only serve the evidence folder.
  const report = [path.resolve(__dirname, '../../output/explorer-1200/rounds'), path.resolve(__dirname, '../../output/explorer-1100/rounds'), path.resolve(__dirname, '../../output/explorer-1000/rounds'), path.resolve(__dirname, '../../output/explorer-900/rounds'), path.resolve(__dirname, '../../output/explorer-800/rounds'), path.resolve(__dirname, '../../output/explorer-700/rounds'), path.resolve(__dirname, '../../output/explorer-600/rounds'), path.resolve(__dirname, '../../output/explorer-500/rounds'), path.resolve(__dirname, '../../output/explorer-400/rounds'), path.resolve(__dirname, '../../output/explorer-300/rounds'), path.resolve(__dirname, '../../output/explorer-200/rounds'), path.resolve(__dirname, '../../output/explorer-100/rounds'), path.resolve(__dirname, '../review/rounds')]
    .find(folder => fs.existsSync(path.join(folder, 'index.html')));
  if (report) app.use('/rounds', express.static(report, {
    fallthrough: false,
    setHeaders(res, file) {
      if (file.endsWith('.diff')) res.type('text/plain');
    },
  }));
  app.use((req, res, next) => {
    const match = req.path.match(/^(\/[a-z]{2}(?:-[A-Z]{2})?)?\/(mainnet|testnet)(?=\/|$)/);
    if (match) {
      if (!['GET', 'HEAD'].includes(req.method)) return res.sendStatus(405);
      const locale = match[1] || '';
      const rest = req.path.slice(match[0].length) || '/';
      if (/^\/(mainnet|testnet4?|signet)(\/|$)/.test(rest)) return res.sendStatus(404);
      res.locals.mount = match[2];
      req.url = locale + rest + req.originalUrl.slice(req.path.length);
    }
    next();
  });
  // Explicit index.html URLs must pass through the same network rewrite as
  // directory links. Serving the file directly would load the default chain.
  app.get('*', (req, res, next) => {
    if (/\.(?:js|mjs|map|css|txt|ico|webp|png|jpe?g|svg|woff2?|ttf|json)$/i.test(req.path)) {
      return next();
    }
    const locale = req.path.split('/')[1];
    const mount = res.locals.mount;
    res.set('Cache-Control', 'no-cache');
    const { shells } = releases[0];
    let html = shells.get(locale) || shells.get('en-US');
    if (mount) {
      html = html.replace(/<base href="([^"]*)">/, '<base href="$1' + mount + '/">')
        .replace('src="/resources/config.js"', 'src="/' + mount + '/resources/config.js"');
    }
    if ((mount || defaultNetwork) === 'testnet') {
      // Catena caches the static site name by origin. Keep it neutral and
      // let Angular label the current document and each detail page.
      html = html.replaceAll('mempool.opcatlabs.io', 'testnet.opcatlabs.io')
        .replaceAll('Explore OP_CAT Layer blocks', 'Explore OP_CAT Layer testnet blocks')
        .replace('name="twitter:title" content="OP_CAT Layer Explorer"', 'name="twitter:title" content="Testnet · OP_CAT"');
    }
    res.type('html').send(html);
  });

  app.use(serveAsset);

  const socketProxy = createProxyMiddleware({
    ...upstream,
    onError(_error, _req, socket) { socket.destroy(); },
  });
  const server = app.listen(port, '127.0.0.1', () => console.log('OP_CAT ' + defaultNetwork + ' at http://127.0.0.1:' + port + '/zh/'));
  server.on('upgrade', (req, socket, head) => {
    if (!/^\/(?:mainnet\/|testnet\/)?api\/v1\/ws$/.test(req.url)) return socket.destroy();
    delete req.headers.cookie;
    delete req.headers.authorization;
    socketProxy.upgrade(req, socket, head);
  });
}

async function start() {
  await retainChunks();
  await refresh();
  const check = () => refresh().catch(error => console.warn('Keeping the current preview:', error.message));
  const watch = { interval: 500, persistent: false };
  if (!process.env.PREVIEW_BUILD) fs.watchFile(synced, watch, check);
  fs.watchFile(pointer, watch, check);
  await check();
  serveNetwork(mainPort, testPort, 'mainnet');
  serveNetwork(testPort, mainPort, 'testnet');
}

start().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
