import type { Category } from '../emby/types.js';

export interface ChannelDef {
  id: string;
  number: number;
  name: string;
  category: Category | 'curated';
  kind: 'all' | 'curated';
  itemIds: string[];
  editable?: boolean;
  color: string;
  iconUrl: string | null;
  symbol: string | null;
  /** Series slots air a random episode each cycle (curated channels only). */
  randomEpisodes?: boolean;
}

export const CATEGORY_CHANNEL_COLORS: Record<Category, string> = {
  movies: '#ffaa05',
  tv: '#fa6b3b',
  anime: '#f0679f',
  standup: '#84bc34',
  theatre: '#0d8a69',
};

/** One broad channel per library; admins add any further curation explicitly. */
export function deriveChannels(categories: Record<Category, string[]>): ChannelDef[] {
  const definitions: Array<{ id: Category; name: string; symbol: string }> = [
    { id: 'movies', name: 'Movies', symbol: 'movie' },
    { id: 'tv', name: 'TV', symbol: 'tv' },
    { id: 'anime', name: 'Anime', symbol: 'comic_bubble' },
    { id: 'standup', name: 'Stand Up', symbol: 'comedy_mask' },
    { id: 'theatre', name: 'Theatre', symbol: 'theater_comedy' },
  ];

  return definitions.map(({ id, name, symbol }, index) => ({
    id,
    number: index + 1,
    name,
    category: id,
    kind: 'all',
    itemIds: [...categories[id]],
    color: CATEGORY_CHANNEL_COLORS[id],
    iconUrl: null,
    symbol,
  }));
}
