const transactionId = /^[a-f0-9]{64}$/i;
const positionIndex = /^(0|[1-9]\d{0,8})$/;

// Older asset links encode one endpoint in the path. Keep other fragment
// options (notably flow) and give this explicit endpoint precedence.
export function transactionLink(raw: string, fragment: string | null = null): { id: string; fragment: string | null } {
  const parts = raw.split(':');
  if (parts.length === 2) {
    const input = transactionId.test(parts[1]);
    const output = transactionId.test(parts[0]);
    if (input !== output) {
      const params = new URLSearchParams(fragment || '');
      params.delete('vin');
      params.delete('vout');
      params.set(input ? 'vin' : 'vout', parts[input ? 0 : 1]);
      return { id: parts[input ? 1 : 0].toLowerCase(), fragment: params.toString() };
    }
  }
  return { id: transactionId.test(raw) ? raw.toLowerCase() : raw, fragment };
}

type Position = { side: 'vin' | 'vout'; index: number } | 'invalid' | null;

export function transactionPosition(params: URLSearchParams): Position {
  const count = params.getAll('vin').length + params.getAll('vout').length;
  if (!count) { return null; }
  const side = params.has('vin') ? 'vin' : 'vout';
  const value = params.get(side);
  return count === 1 && positionIndex.test(value) ? { side, index: Number(value) } : 'invalid';
}
