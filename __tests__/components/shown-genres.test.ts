import { expect, it } from 'vitest';
import { shownGenres } from '@/components/series-batcave';

it('shows only real genres of a ComicVine series, and other providers\' lists as they are', () => {
    const list = ['DC All-In', 'Super-Hero', 'Boxing', 'Silent Issue', 'Science Fiction'];
    expect(shownGenres(list, 'COMICVINE')).toEqual(['Super-Hero', 'Science Fiction']);
    expect(shownGenres(['Boxing', 'Sports'], 'METRON')).toEqual(['Boxing', 'Sports']);
});
