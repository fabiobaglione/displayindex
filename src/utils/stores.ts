import type { MonitorPriceRecord, StoreId, StoreOffer } from '../types/monitor.ts';

export interface StoreColumn {
  id: StoreId;
  label: string;
  key: 'amazon' | 'mediaworld' | 'unieuro' | 'euronics';
}

export const STORES: StoreColumn[] = [
  { id: 'amazon.it', label: 'Amazon.it', key: 'amazon' },
  { id: 'mediaworld.it', label: 'MediaWorld.it', key: 'mediaworld' },
  { id: 'unieuro.it', label: 'Unieuro.it', key: 'unieuro' },
  { id: 'euronics.it', label: 'Euronics.it', key: 'euronics' },
];

/** Unieuro and Euronics are absent from records cached before those stores existed. */
export function offerFor(
  record: MonitorPriceRecord | null | undefined,
  store: StoreColumn
): StoreOffer | null {
  return record?.[store.key] ?? null;
}
