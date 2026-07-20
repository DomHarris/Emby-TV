import { describe, expect, it } from 'vitest';
import { groupMultipart, parsePartName } from '../src/schedule/multipart.js';

let seq = 0;
function ep(name: string, season: number | null, number: number | null, id?: string) {
  return { id: id ?? `ep${String(++seq).padStart(3, '0')}`, name, season, number };
}

describe('parsePartName', () => {
  it('parses trailing "(N)"', () => {
    expect(parsePartName('20 Hours in America (1)')).toEqual({
      base: '20 hours in america',
      prefix: null,
      part: 1,
    });
  });

  it('parses colon-prefixed serial names', () => {
    const parsed = parsePartName('An Unearthly Child: The Cave of Skulls (2)');
    expect(parsed?.part).toBe(2);
    expect(parsed?.prefix).toBe('an unearthly child');
  });

  it('parses "Part N", word and roman variants', () => {
    expect(parsePartName('The End of Time, Part One')?.part).toBe(1);
    expect(parsePartName('The End of Time, Part 2')?.part).toBe(2);
    expect(parsePartName('Agents in America, Part III')?.part).toBe(3);
    expect(parsePartName('Genesis Pt. 1')?.part).toBe(1);
    expect(parsePartName('Chimera Part 1 of 2')?.part).toBe(1);
  });

  it('returns null for ordinary titles', () => {
    expect(parsePartName('The Head and the Hair')).toBeNull();
    expect(parsePartName('Murphy Brown Lied to Us')).toBeNull();
    expect(parsePartName('Rosemary’s Baby')).toBeNull();
  });
});

describe('groupMultipart', () => {
  it('groups same-base two-parters in broadcast order', () => {
    const eps = [
      ep('A Girl from Arizona (2)', 4, 2, 'b'),
      ep('A Girl from Arizona (1)', 4, 1, 'a'),
      ep('Employee of the Bearimy', 4, 3, 'c'),
    ];
    const groups = groupMultipart(eps);
    expect(groups.map((g) => g.map((e) => e.id))).toEqual([['a', 'b'], ['c']]);
  });

  it('groups colon-prefixed serials with distinct subtitles', () => {
    const eps = [
      ep('An Unearthly Child: An Unearthly Child (1)', 1, 1),
      ep('An Unearthly Child: The Cave of Skulls (2)', 1, 2),
      ep('An Unearthly Child: The Forest of Fear (3)', 1, 3),
      ep('An Unearthly Child: The Firemaker (4)', 1, 4),
      ep('The Daleks: The Dead Planet (1)', 1, 5),
      ep('The Daleks: The Survivors (2)', 1, 6),
    ];
    const groups = groupMultipart(eps);
    expect(groups.map((g) => g.length).sort()).toEqual([2, 4]);
    const serial = groups.find((g) => g.length === 4)!;
    expect(serial.map((e) => e.name.at(-2))).toEqual(['1', '2', '3', '4']);
  });

  it('leaves a lone "Part III" gag title single', () => {
    const eps = [
      ep('The Candidate', 2, 21),
      ep('Agents in America, Part III', 2, 22),
      ep('Dark Victory', 2, 23),
    ];
    expect(groupMultipart(eps).every((g) => g.length === 1)).toBe(true);
  });

  it('does not chain across seasons or non-consecutive episode numbers', () => {
    const eps = [
      ep('Graduation Day (1)', 3, 21),
      ep('Graduation Day (2)', 4, 1),
      ep('What If (1)', 5, 3),
      ep('What If (2)', 5, 5),
    ];
    expect(groupMultipart(eps).every((g) => g.length === 1)).toBe(true);
  });

  it('requires the chain to start at part 1', () => {
    const eps = [ep('Redemption (2)', 5, 1), ep('Redemption (3)', 5, 2)];
    expect(groupMultipart(eps).every((g) => g.length === 1)).toBe(true);
  });

  it('keeps combined double-episode files single', () => {
    const eps = [
      ep('The Beginning', 5, 19),
      ep('100 (1),  100 (2)', 5, 20),
      ep('Respawn', 5, 21),
    ];
    expect(groupMultipart(eps).every((g) => g.length === 1)).toBe(true);
  });

  it('ignores duplicate library copies with the same numbering', () => {
    const eps = [
      ep('A Close Shave (3)', 2, 14, 'x'),
      ep('A Close Shave (3)', 2, 14, 'y'),
    ];
    expect(groupMultipart(eps).every((g) => g.length === 1)).toBe(true);
  });

  it('yields the id-sorted singleton list for series without multiparts', () => {
    const eps = [
      ep('Alpha', 1, 2, 'c'),
      ep('Beta', 1, 1, 'a'),
      ep('Gamma', 2, 1, 'b'),
    ];
    expect(groupMultipart(eps).map((g) => g[0].id)).toEqual(['a', 'b', 'c']);
  });

  it('is order-insensitive on input', () => {
    const eps = [
      ep('Two Part Story (1)', 3, 4, 'p1'),
      ep('Two Part Story (2)', 3, 5, 'p2'),
      ep('Filler', 3, 6, 'q'),
    ];
    const a = groupMultipart(eps);
    const b = groupMultipart([...eps].reverse());
    expect(a).toEqual(b);
  });
});
