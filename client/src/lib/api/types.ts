export type Category = 'movies' | 'tv' | 'anime' | 'standup' | 'theatre';

export interface User {
  id: string;
  name: string;
  hasPassword: boolean;
  imageUrl: string | null;
}

export interface SessionUser {
  id: string;
  name: string;
  imageUrl: string | null;
  isAdmin: boolean;
}

export interface Channel {
  id: string;
  number: number;
  name: string;
  category: Category | 'curated';
  kind: 'all' | 'curated';
  itemCount: number;
  editable: boolean;
  pinned: boolean;
  color: string;
  iconUrl: string | null;
  symbol: string | null;
  randomEpisodes: boolean;
}

export interface EpisodeInfo {
  id: string;
  name: string;
  season: number | null;
  number: number | null;
  overview?: string | null;
}

export interface ItemSummary {
  id: string;
  name: string;
  type: string;
  category: Category;
  year: number | null;
  runtimeSeconds: number;
  genres: string[];
  imageUrl: string | null;
  backdropUrl: string | null;
  performer?: string;
  title?: string;
}

export interface GuideEntry {
  item: ItemSummary;
  episode?: EpisodeInfo;
  start: string;
  end: string;
  airingNow: boolean;
}

export interface GuideResponse {
  from: string;
  to: string;
  serverNow: string;
  channels: { channelId: string; entries: GuideEntry[] }[];
}

export interface ItemDetail extends ItemSummary {
  overview: string | null;
  airings: { channelId: string; start: string; end: string; episode?: EpisodeInfo }[];
  nextUp: {
    id: string;
    name: string;
    season: number | null;
    episode: number | null;
    overview: string | null;
  } | null;
  playableNow: boolean;
}

export interface CastTarget {
  sessionId: string;
  deviceName: string;
  client: string;
  userName: string | null;
}

export interface SavedItem {
  id: number;
  item: ItemSummary;
  channelId: string;
  slotStart: string;
  slotEnd: string;
  status: 'upcoming' | 'available';
  availableUntil: string;
}
