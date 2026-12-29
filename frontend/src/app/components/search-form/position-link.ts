// Position routes are rebuilt from typed fields, never from an incoming href.
export interface Position {
  kind: 'gallery' | 'jointBlock' | 'jointInput' | 'byte' | 'payload' | 'spend' | 'blockData' | 'sources' | 'fold' | 'origin' | 'pair' | 'split' | 'compare' | 'city';
  route: string;
  id: string;
  caption: string;
  query: Record<string, string>;
}

const asset = /^[a-f\d]{64}_(?:0|[1-9]\d{0,8})$/i;
const serial = (value: string): boolean => /^(0|[1-9]\d{0,15})$/.test(value) && Number.isSafeInteger(Number(value));
const hash = /^[a-f\d]{64}$/i;
const reserved = ['gallery', 'peer', 'join', 'byte', 'spend', 'data', 'sources', 'fold', 'origin', 'pair', 'slot'];

// undefined = ordinary link. null = a position was supplied but cannot be restored.
export function positionLink(path: string, params: URLSearchParams, anchor: string,
  addressAllowed: (id: string) => boolean = () => false): Position | undefined | null {
  const split = params.getAll('view').includes('split');
  let positioned = false;
  params.forEach((value, key) => {
    if (reserved.includes(key.toLowerCase()) || (key.toLowerCase() === 'view' && ['split', 'print'].includes(value.toLowerCase()))) {
      positioned = true;
    }
  });
  // A dashboard link is a view, even when its focused height is also a valid block ID.
  const comparison = path === '/' && (params.has('compare') || params.has('sky'));
  const city = path === '/' && params.has('at') && !params.has('view') && !comparison;
  if (!positioned && !comparison && !city) { return; }
  const only = (...allowed: string[]): boolean => {
    let valid = true;
    params.forEach((_, key) => {
      if (!allowed.includes(key) || params.getAll(key).length !== 1) { valid = false; }
    });
    return valid;
  };
  if (comparison || city) {
    const height = /^(0|[1-9]\d{0,8})$/;
    const at = params.get('at');
    if (anchor || (at !== null && !height.test(at))) { return null; }
    if (city) {
      return only('at') ? { kind: 'city', route: '/', id: at, caption: '#' + at, query: { at } } : null;
    }
    if (!only('compare', 'sky', 'at', 'metric') || (params.has('compare') && params.has('sky'))) { return null; }
    const legacy = params.get('sky');
    const compare = params.get('compare') ?? (legacy === '1' ? 'latest' : legacy);
    const metric = params.get('metric');
    if ((compare !== 'latest' && !height.test(compare)) ||
        (metric !== null && !['regular', 'records', 'bytes', 'fees'].includes(metric)) ||
        (at !== null && compare !== 'latest' && (+at < +compare || +at - +compare >= 6))) {
      return null;
    }
    const id = compare === 'latest' && at !== null ? at : compare;
    const query = { ...(at !== null ? { at } : {}), compare, ...(metric ? { metric } : {}) };
    return { kind: 'compare', route: '/', id, caption: id === 'latest' ? '' : '#' + id, query };
  }
  const [, type, id] = /^\/(tx|block|address|cat20)(?:\/([\w]+))?\/?$/.exec(path) ?? [];
  if (path === '/' && !anchor && params.get('view') === 'print' && only('view')) {
    // A legacy demo URL is now an ordinary homepage link, with no pinned record.
    return undefined;
  }
  // On mobile the transaction page appends its layout preference. Keep only the byte position.
  const byteView = only('byte') || (params.get('mode') === 'details' && only('byte', 'mode'));
  if (type === 'tx' && hash.test(id) && byteView && (!anchor || anchor === '#bytes')) {
    const byte = params.get('byte');
    const payload = /^data-(0|[1-9]\d{0,7})$/.exec(byte);
    if (payload) {
      return { kind: 'payload', route: '/tx', id: id.toLowerCase(), caption: 'vout ' + payload[1] + ' · data', query: { byte } };
    }
    if (/^(0|[1-9]\d{0,9})$/.test(byte)) {
      return { kind: 'byte', route: '/tx', id: id.toLowerCase(), caption: byte + ' B', query: { byte } };
    }
  }
  if (type === 'tx' && hash.test(id) && (!anchor || anchor === '#join') && params.has('join') &&
      (only('join') || (params.get('mode') === 'details' && only('join', 'mode')))) {
    const join = params.get('join');
    if (/^(0|[1-9]\d{0,7})$/.test(join)) {
      return { kind: 'jointInput', route: '/tx', id: id.toLowerCase(), query: { join }, caption: 'vin ' + join };
    }
  }
  if (type === 'block' && (hash.test(id) || /^(0|[1-9]\d{0,8})$/.test(id)) &&
      split && !anchor && only('view', 'slot')) {
    const slot = params.get('slot');
    if (slot === null || /^[1-9]\d{0,8}$/.test(slot)) {
      const label = hash.test(id) ? id.slice(0, 10) + '…' : '#' + id;
      return { kind: 'split', route: '/block', id: id.toLowerCase(),
        query: slot ? { view: 'split', slot } : { view: 'split' }, caption: slot ? label + ' · TX ' + slot : label };
    }
  }
  if (type === 'block' && hash.test(id) && !anchor && only('join')) {
    const join = params.get('join');
    const pair = /^([1-9]\d{0,8}):([1-9]\d{0,8})$/.exec(join);
    if (pair && +pair[1] < +pair[2]) {
      return { kind: 'jointBlock', route: '/block', id: id.toLowerCase(), query: { join },
        caption: '#' + pair[1] + ' → #' + pair[2] };
    }
  }
  if (type === 'block' && hash.test(id) && !anchor && only('spend')) {
    const spend = params.get('spend');
    if (/^[1-9]\d{0,8}$/.test(spend)) {
      return { kind: 'spend', route: '/block', id: id.toLowerCase(), caption: '#' + spend, query: { spend } };
    }
  }
  if (type === 'block' && hash.test(id) && !anchor && only('data')) {
    const data = params.get('data');
    if (data === 'all' || /^[1-9]\d{0,8}(?::(?:0|[1-9]\d{0,7}))?$/.test(data)) {
      return { kind: 'blockData', route: '/block', id: id.toLowerCase(), query: { data },
        caption: data === 'all' ? 'data' : '#' + data.replace(':', ' · vout ') };
    }
  }
  if (type === 'address' && id && addressAllowed(id) && !anchor && only('sources')) {
    const sources = params.get('sources').toLowerCase();
    if (sources === 'all' || /^[a-f\d]{64}:(?:0|[1-9]\d{0,7})$/.test(sources)) {
      return { kind: 'sources', route: '/address', id, query: { sources },
        caption: sources === 'all' ? 'UTXO' : sources.slice(0, 8) + '… · vout ' + sources.split(':')[1] };
    }
  }
  if (type === 'cat20' && asset.test(id) && !anchor && only('fold')) {
    const fold = params.get('fold').toLowerCase();
    const match = /^(up|down|single)-([a-f\d]{64})$/.exec(fold);
    if (fold === '1' || match) {
      const marker = { up: '↑', down: '↓', single: '·' };
      return { kind: 'fold', route: '/cat20', id: id.toLowerCase(), query: { fold },
        caption: match ? marker[match[1]] + ' ' + match[2].slice(0, 10) + '…' : 'CAT20' };
    }
  }
  if (/^\/collections\/?$/.test(path) && !anchor && only('id', 'gallery', 'peer') &&
      asset.test(params.get('id')) && serial(params.get('gallery'))) {
    const key = params.get('id').toLowerCase();
    const gallery = params.get('gallery');
    const peer = params.get('peer')?.toLowerCase();
    if (peer === undefined || (asset.test(peer) && key !== peer)) {
      return { kind: 'gallery', route: '/collections', id: key,
        query: { id: key, gallery, ...(peer ? { peer } : {}) },
        caption: '#' + gallery + (peer ? ' ↔ ' + peer.slice(0, 6) + '…' : '') };
    }
  }
  if (/^\/collections\/?$/.test(path) && !anchor && asset.test(params.get('id')) && serial(params.get('nft'))) {
    const query = { id: params.get('id').toLowerCase(), nft: params.get('nft') };
    if (only('id', 'nft', 'pair') && params.has('pair')) {
      const pair = params.get('pair').toLowerCase();
      const parts = pair.split('.');
      const other = parts.length === 1 ? query.id : parts[0];
      const peer = parts[parts.length - 1];
      if (parts.length <= 2 && asset.test(other) && serial(peer) && (other !== query.id || peer !== query.nft)) {
        return { kind: 'pair', route: '/collections', id: query.id, query: { ...query, pair },
          caption: '#' + query.nft + ' ↔ ' + (other === query.id ? '' : other.slice(0, 6) + '… ') + '#' + peer };
      }
    }
    if (only('id', 'nft', 'origin') && params.get('origin') === '1') {
      return { kind: 'origin', route: '/collections', id: query.id, query: { ...query, origin: '1' }, caption: '#' + query.nft };
    }
  }
  if (path === '/' && split && !anchor && only('view', 'slot', 'at', 'block')) {
    const at = params.get('at');
    const slot = params.get('slot');
    const block = params.get('block');
    if (/^(0|[1-9]\d{0,8})$/.test(at) && /^[1-9]\d{0,8}$/.test(slot) && (block === null || hash.test(block))) {
      const query = { at, view: 'split', slot, ...(block ? { block: block.toLowerCase() } : {}) };
      return { kind: 'split', route: '/', id: at, query, caption: '#' + at + ' · TX ' + slot };
    }
  }
  return null;
}
