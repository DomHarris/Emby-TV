import type { Category } from './api/types.js';

export const categoryColor: Record<Category | 'curated', string> = {
  movies: 'var(--c-movies)',
  tv: 'var(--c-tv)',
  anime: 'var(--c-anime)',
  standup: 'var(--c-standup)',
  theatre: 'var(--c-theatre)',
  curated: 'var(--primary)',
};

/** Categories whose full-strength hue is dark enough to need paper text. */
export const categoryDarkBg: Record<Category | 'curated', boolean> = {
  movies: false,
  tv: false,
  anime: false,
  standup: false,
  theatre: true,
  curated: true,
};

export const categoryLabel: Record<Category, string> = {
  movies: 'Movie',
  tv: 'TV series',
  anime: 'Anime',
  standup: 'Stand up',
  theatre: 'Theatre',
};
