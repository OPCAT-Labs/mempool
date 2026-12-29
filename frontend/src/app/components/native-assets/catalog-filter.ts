/** Match desktop and mobile input without treating other Unicode digits as asset IDs. */
export function normalizeCatalogText(text: string): string {
  return text.trim().replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase();
}

type CatalogItem = { searchable: string; height: number | null; mint: number | null };

export function catalogFilter(query: string): (item: CatalogItem) => boolean {
  const words = normalizeCatalogText(query).split(/\s+/);
  return item => words.every(word => {
    if (/^#(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(word)) {
      const height = Number(word.slice(1).replace(/,/g, ''));
      return item.height === height || item.mint === height;
    }
    return item.searchable.includes(word);
  });
}

export function catalogHeight(value: number, tip: number | null): number | null {
  return Number.isSafeInteger(value) && value >= 0 && value < 2147483647 &&
    (tip === null || value <= tip) ? value : null;
}

export function catalogMint(value: number, deployed: number | null, tip: number | null): number | null {
  const mint = catalogHeight(value, tip);
  return mint !== null && deployed !== null && mint < deployed ? null : mint;
}
