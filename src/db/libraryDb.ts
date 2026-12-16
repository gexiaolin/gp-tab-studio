import Dexie, { type Table } from 'dexie';
import type {
  PracticeBookmark,
  PracticeSessionRecord,
  StoredBackingTrack,
  StoredSoundFont,
  StoredTab,
  TabPreferences,
} from '@/types/tab';

class GpTabStudioDatabase extends Dexie {
  tabs!: Table<StoredTab, string>;
  soundfonts!: Table<StoredSoundFont, string>;
  bookmarks!: Table<PracticeBookmark, string>;
  tabPrefs!: Table<TabPreferences, string>;
  backingTracks!: Table<StoredBackingTrack, string>;
  practiceSessions!: Table<PracticeSessionRecord, string>;

  constructor() {
    super('gp-tab-studio-db');
    this.version(1).stores({
      tabs: 'id, title, artist, format, favorite, createdAt, lastOpenedAt',
      soundfonts: 'id, name, createdAt',
    });
    this.version(2).stores({
      tabs: 'id, title, artist, format, favorite, createdAt, lastOpenedAt',
      soundfonts: 'id, name, createdAt',
      bookmarks: 'id, tabId, createdAt',
      tabPrefs: 'tabId, updatedAt',
    });
    this.version(3).stores({
      tabs: 'id, title, artist, format, favorite, createdAt, lastOpenedAt',
      soundfonts: 'id, name, createdAt',
      bookmarks: 'id, tabId, createdAt',
      tabPrefs: 'tabId, updatedAt',
      backingTracks: 'tabId, createdAt',
    });
    this.version(4).stores({
      tabs: 'id, title, artist, format, favorite, createdAt, lastOpenedAt',
      soundfonts: 'id, name, createdAt',
      bookmarks: 'id, tabId, createdAt',
      tabPrefs: 'tabId, updatedAt',
      backingTracks: 'tabId, createdAt',
      practiceSessions: 'id, tabId, dateKey, createdAt',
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
  await db.transaction(
    'rw',
    [db.tabs, db.bookmarks, db.tabPrefs, db.backingTracks],
    async () => {
      await db.tabs.delete(id);
      await db.bookmarks.where('tabId').equals(id).delete();
      await db.tabPrefs.delete(id);
      await db.backingTracks.delete(id);
    }
  );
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

export async function listBookmarksForTab(tabId: string): Promise<PracticeBookmark[]> {
  const rows = await db.bookmarks.where('tabId').equals(tabId).toArray();
  return rows.sort((a, b) => a.startBar - b.startBar || a.createdAt - b.createdAt);
}

export async function savePracticeBookmark(bookmark: PracticeBookmark): Promise<void> {
  await db.bookmarks.put(bookmark);
}

export async function deletePracticeBookmark(id: string): Promise<void> {
  await db.bookmarks.delete(id);
}

export async function getTabPreferences(tabId: string): Promise<TabPreferences | undefined> {
  return db.tabPrefs.get(tabId);
}

export async function saveTabPreferences(prefs: TabPreferences): Promise<void> {
  await db.tabPrefs.put(prefs);
}

export async function getBackingTrackForTab(
  tabId: string
): Promise<StoredBackingTrack | undefined> {
  return db.backingTracks.get(tabId);
}

export async function saveBackingTrack(record: StoredBackingTrack): Promise<void> {
  await db.backingTracks.put(record);
}

export async function updateBackingTrackMeta(
  tabId: string,
  patch: Partial<
    Pick<StoredBackingTrack, 'offsetMs' | 'syncRatio' | 'pitchSemitones' | 'volume' | 'enabled'>
  >
): Promise<void> {
  const existing = await db.backingTracks.get(tabId);
  if (!existing) return;
  await db.backingTracks.update(tabId, patch);
}

export async function deleteBackingTrackForTab(tabId: string): Promise<void> {
  await db.backingTracks.delete(tabId);
}

export async function recordPracticeSession(session: PracticeSessionRecord): Promise<void> {
  await db.practiceSessions.put(session);
}

export async function listAllPracticeSessions(): Promise<PracticeSessionRecord[]> {
  return db.practiceSessions.orderBy('createdAt').reverse().toArray();
}

export async function clearAllPracticeSessions(): Promise<void> {
  await db.practiceSessions.clear();
}
