import type { MempoolIdDelta } from '@interfaces/websocket.interface';

export interface MaterialChange {
  added: string[];
  removed: string[];
}

function normalizeId(id: unknown): string | null {
  return typeof id === 'string' && /^[0-9a-f]{64}$/i.test(id) ? id.toLowerCase() : null;
}

// One instance per live connection. Ignore duplicates, but allow the same ID
// to come back if it left the pool (e.g. after a chain reorganisation).
export class MaterialFeed {
  private last = -1;
  private counted = -1;
  private readonly present = new Set<string>();

  // Called only with validated totals, after the IDs in the same message.
  // If the first copy was missing usable totals, a retransmission may fill
  // that gap once. Independent statistics are authoritative on arrival.
  acceptTotals(delta?: MempoolIdDelta): boolean {
    if (delta && (delta.sequence !== this.last || this.counted === this.last)) { return false; }
    this.counted = this.last;
    return true;
  }

  accept(delta: MempoolIdDelta): MaterialChange | null {
    if (!Number.isSafeInteger(delta?.sequence) || delta.sequence <= this.last) {
      return null;
    }
    // A malformed push must not terminate the subscription or consume a retry.
    const lists = [delta.added, delta.removed, delta.mined, delta.replaced];
    if (!lists.some(Array.isArray) ||
        lists.some(list => list !== undefined && list !== null && !Array.isArray(list))) { return null; }
    const candidates: string[] = [];
    const removed = new Set<string>();
    for (const raw of delta.added ?? []) {
      const id = normalizeId(raw);
      if (id) { candidates.push(id); }
    }
    for (const list of [delta.removed, delta.mined]) {
      for (const raw of list ?? []) {
        const id = normalizeId(raw);
        if (id) { removed.add(id); }
      }
    }
    for (const pair of delta.replaced ?? []) {
      const previous = normalizeId(pair?.replaced);
      const next = normalizeId(pair?.by);
      if (!previous || !next || previous === next) { continue; }
      removed.add(previous);
      candidates.push(next);
    }
    // A real empty update and a replay of IDs already present both carry a
    // sequence. A list made up entirely of broken entries can still be retried.
    if (!candidates.length && !removed.size && lists.some(list => list?.length)) { return null; }
    this.last = delta.sequence;
    for (const id of removed) {
      this.present.delete(id);
    }
    const added: string[] = [];
    for (const id of candidates) {
      if (!removed.has(id) && !this.present.has(id)) {
        this.present.add(id);
        added.push(id);
      }
    }
    return added.length || removed.size ? { added, removed: [...removed] } : null;
  }
}

// IDs may lead or follow the aggregate snapshot. Launches must not tear
// down previously installed floors. A lower node total always wins immediately.
export function settledAmount(reported: number | null, inFlight: number, previous: number): number {
  if (!Number.isSafeInteger(reported) || reported <= 0) { return 0; }
  return Math.min(reported, Math.max(previous, reported - inFlight));
}

// Eight bays across the two façades. A window represents one transaction until
// all 48 are lit. Height still responds to both transaction count and bytes.
export function towerProfile(count: number | null, bytes: number | null): { rise: number; windows: number } {
  if (!Number.isSafeInteger(count) || count <= 0) {
    return { rise: 0, windows: 0 };
  }
  const volume = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const rise = 10 + 20 * (count / (count + 12)) + 18 * (volume / (volume + 24000));
  return { rise, windows: Math.min(count, 48) };
}

// Only the physical crane cycle depends on the total load.
export function assemblyDuration(count: number, bytes: number): number {
  if (!Number.isSafeInteger(count) || count <= 0) { return 0; }
  const volume = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  return Math.round(950 + 1200 * count / (count + 6) + 650 * (volume / (volume + 16000)));
}

// Concurrent flights may land in any order. The node reports an aggregate
// size, so divide the net increase for provisional geometry only. Settled
// geometry always reads the exact count and bytes from the node.
export class MaterialTransit {
  // The IDs and the pool totals can arrive in either order on an empty pool.
  // Keep only genuine IDs, and cancel spent or replaced ones before launch.
  private readonly waiting = new Set<string>();
  private readonly reserved = new Map<string, number>();
  private readonly queued = new Set<string>();
  heldBytes = 0;

  get pending(): number { return this.reserved.size; }
  get staged(): number { return this.queued.size; }
  get flying(): number { return this.pending - this.staged; }

  update(change: MaterialChange, addedBytes: number, ready = true): string[] {
    for (const id of change.removed) {
      this.waiting.delete(id);
      this.take(id);
    }
    for (const id of change.added) {
      if (!this.reserved.has(id)) { this.waiting.add(id); }
    }
    if (!ready || !this.waiting.size) { return []; }
    const fresh = [...this.waiting];
    this.waiting.clear();
    const share = Number.isFinite(addedBytes) ? Math.max(0, addedBytes) / fresh.length : 0;
    for (const id of fresh) {
      this.reserved.set(id, share);
      this.heldBytes += share;
    }
    return fresh;
  }

  // Each arrival leaves the sky immediately. Keep its space reserved until
  // the crane takes that load, so the roof cannot move under an active hoist.
  land(ids: Iterable<string>): void {
    for (const id of ids) {
      if (this.reserved.has(id)) { this.queued.add(id); }
    }
  }

  load(): Map<string, number> {
    const delivered = new Map<string, number>();
    for (const id of this.queued) {
      const bytes = this.take(id);
      if (bytes !== undefined) { delivered.set(id, bytes); }
    }
    return delivered;
  }

  private take(id: string): number | undefined {
    this.queued.delete(id);
    const bytes = this.reserved.get(id);
    if (this.reserved.delete(id)) {
      this.heldBytes = this.pending ? this.heldBytes - bytes : 0;
    }
    return bytes;
  }

  clear(): void {
    this.waiting.clear();
    this.reserved.clear();
    this.queued.clear();
    this.heldBytes = 0;
  }
}
