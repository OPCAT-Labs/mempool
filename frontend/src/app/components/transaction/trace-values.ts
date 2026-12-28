// No payload is different from data we cannot decode. Keep the distinction in exports.
export function payloadLength(hex: unknown): number | null {
  if (hex === null || hex === undefined || hex === '') { return 0; }
  return typeof hex === 'string' && hex.length % 2 === 0 && !/[^a-f0-9]/i.test(hex) ? hex.length / 2 : null;
}

export function portQuery(raw: string): string {
  const text = raw.trim().normalize('NFKC');
  const port = /^(vin|vout|输入|输出|入力|出力)\s*(?:[:=#-]\s*)?(\d{1,9})$/i.exec(text);
  if (port) {
    return (/^(vin|输入|入力)$/i.test(port[1]) ? 'vin:' : 'vout:') + Number(port[2]);
  }
  const point = /^([a-f0-9]{64})\s*:\s*(\d{1,9})$/i.exec(text);
  if (point) { return point[1].toLowerCase() + ':' + Number(point[2]); }
  // Ordinary address fragments remain case-sensitive.
  return text;
}

export function validSat(value: number): number | null {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
