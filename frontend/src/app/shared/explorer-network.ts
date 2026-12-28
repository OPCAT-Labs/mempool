export const mainExplorer = 'https://mempool.opcatlabs.io';
export const testExplorer = 'https://testnet.opcatlabs.io';

// Recognise links copied from the other legacy loopback entry point. Never
// use the other port for navigation: wallets open other origins in a drawer.
export function previewPeer(current: string | undefined, port?: number): string | null {
  if (!current || !Number.isInteger(port) || port < 1 || port > 65535) { return null; }
  const url = new URL(current);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) { return null; }
  const from = url.origin;
  url.port = String(port);
  return from === url.origin ? null : url.origin;
}

export type ExplorerNetwork = 'mainnet' | 'testnet';

// Both entry points have a default network and can also mount the other
// network at a path. Do not carry record IDs, searches or fragments across.
export function networkDestination(testnet: boolean, languagePrefix: string, root?: ExplorerNetwork): string {
  if (!root) { return (testnet ? mainExplorer : testExplorer) + languagePrefix + '/'; }
  const next = testnet ? 'mainnet' : 'testnet';
  return languagePrefix + (root === next ? '' : '/' + next) + '/';
}

export function networkPrefix(network: string, root?: ExplorerNetwork): string {
  return root && network !== root && (network === 'testnet' || network === 'mainnet') ? '/' + network : '';
}
