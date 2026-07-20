import { describe, expect, it } from 'vitest';
import { deriveChannels } from '../src/channels/channels.js';
import type { Category } from '../src/emby/types.js';

describe('deriveChannels', () => {
  it('creates exactly one broad channel for each media library', () => {
    const categories: Record<Category, string[]> = {
      movies: ['movie-1'],
      tv: ['tv-1'],
      anime: ['anime-1'],
      standup: ['standup-1'],
      theatre: ['theatre-1'],
    };

    const channels = deriveChannels(categories);
    expect(channels.map(({ id, name, kind }) => ({ id, name, kind }))).toEqual([
      { id: 'movies', name: 'Movies', kind: 'all' },
      { id: 'tv', name: 'TV', kind: 'all' },
      { id: 'anime', name: 'Anime', kind: 'all' },
      { id: 'standup', name: 'Stand Up', kind: 'all' },
      { id: 'theatre', name: 'Theatre', kind: 'all' },
    ]);
    expect(channels.map((channel) => channel.symbol)).toEqual([
      'movie',
      'tv',
      'comic_bubble',
      'comedy_mask',
      'theater_comedy',
    ]);
    expect(channels.map((channel) => channel.itemIds)).toEqual(Object.values(categories));
  });
});
