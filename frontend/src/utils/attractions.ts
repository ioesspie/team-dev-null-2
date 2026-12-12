/** Realistic default number of people served at once per attraction kind (mirrors the Rust backend). */
export function defaultAttractionCapacity(kind: string | undefined): number {
  switch (kind) {
    case 'ferris':
      return 24;
    case 'arcade':
      return 12;
    case 'food':
      return 8;
    case 'chill':
      return 30;
    case 'custom':
      return 12;
    default:
      return 10;
  }
}
