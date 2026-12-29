type Network = 'mainnet' | 'testnet';

interface ExplorerOrigins {
  mainnet: string;
  testnet: string;
  current?: string;
  peer?: string | null;
  root?: Network;
}

// A relative record belongs to the active view. Absolute links retain the
// origin's default network even if the user has switched within that origin.
export function networkLink(text: string, active: Network, origins: ExplorerOrigins):
    { link: URL; path: string; network: Network } | null {
  if (text.startsWith('//') || /\/(?:\.|%2e){1,2}(?:\/|$|[?#])/i.test(text) || /[\\\s]/.test(text)) {
    return null;
  }
  let link: URL;
  try {
    link = new URL(text, origins[active]);
  } catch {
    return null;
  }
  if (link.username || link.password) { return null; }

  let network: Network;
  if (link.origin === origins.mainnet) {
    network = 'mainnet';
  } else if (link.origin === origins.testnet) {
    network = 'testnet';
  } else if (link.origin === origins.current && ['127.0.0.1', 'localhost', '[::1]'].includes(link.hostname)) {
    network = origins.root ?? active;
  } else if (link.origin === origins.peer) {
    network = (origins.root ?? active) === 'mainnet' ? 'testnet' : 'mainnet';
  } else {
    return null;
  }

  const path = link.pathname.replace(/^\/(?!tx\b)[a-z]{2}(?:-[a-z]{2,4})?(?=\/?$|\/(?:mainnet|testnet|block|tx|address|cat20|collections)\b)/i, '') || '/';
  const prefix = /^\/(mainnet|testnet)(?=\/|$)/.exec(path);
  if (!prefix) { return { link, network, path }; }
  return { link, network: prefix[1] === 'testnet' ? 'testnet' : 'mainnet', path: path.slice(prefix[0].length) || '/' };
}
