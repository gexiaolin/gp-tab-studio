import Dexie, { type Table } from 'dexie';
import type { StoredSoundFont, StoredTab } from '@/types/tab';

class GpTabStudioDatabase extends Dexie {
  tabs!: Table<StoredTab, string>;
  soundfonts!: Table<StoredSoundFont, string>;

  constructor() {
    super('gp-tab-studio-db');
    this.version(1).stores({
      tabs: 'id, title, artist, format, favorite, createdAt, lastOpenedAt',
      soundfonts: 'id, name, createdAt',
    });
  }
}

export const db = new GpTabStudioDatabase();

export async function saveLocalTab(tab: StoredTab): Promise<void> {
  await db.tabs.put(tab);
}

export async function listLocalTabs(): Promise<StoredTab[]> {
  return db.tabs.orderBy('lastOpenedAt').reverse().toArray();
}

export async function deleteLocalTab(id: string): Promise<void> {
  await db.tabs.delete(id);
}

export async function toggleTabFavorite(id: string): Promise<boolean> {
  const existing = await db.tabs.get(id);
  if (!existing) return false;
  const next = !existing.favorite;
  await db.tabs.update(id, { favorite: next });
  return next;
}

export async function touchTabOpened(
  id: string,
  meta?: Partial<Pick<StoredTab, 'title' | 'artist' | 'trackCount' | 'bpm'>>
): Promise<void> {
  const existing = await db.tabs.get(id);
  if (!existing) return;
  await db.tabs.update(id, {
    ...meta,
    lastOpenedAt: Date.now(),
  });
}

export async function saveCustomSoundFont(sf: StoredSoundFont): Promise<void> {
  await db.soundfonts.put(sf);
}

export async function listCustomSoundFonts(): Promise<StoredSoundFont[]> {
  return db.soundfonts.orderBy('createdAt').reverse().toArray();
}

export async function deleteCustomSoundFont(id: string): Promise<void> {
  await db.soundfonts.delete(id);
}
