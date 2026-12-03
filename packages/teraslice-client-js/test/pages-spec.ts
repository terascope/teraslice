import type { TerasliceApiV2 } from '@terascope/types';
import { pages } from '../src/pages.js';
import { v2Page } from './fixtures/v2-page.js';

interface Query {
    size?: number;
    from?: number;
    status?: string;
}

type PageFn = (query?: Query) => Promise<TerasliceApiV2.Page<number>>;

/** Wraps a page method, recording the query of each call */
function recorded(fn: PageFn) {
    const calls: Query[] = [];
    const fetchPage = async (query: Query = {}) => {
        calls.push(query);
        return fn(query);
    };
    return Object.assign(fetchPage, { calls });
}

/** A page method over `records`, honoring `from` and `size` like the server */
function makeFetchPage(records: number[]) {
    return recorded(async (query: Query = {}) => {
        const from = query.from ?? 0;
        const size = query.size ?? 100;
        const data = records.slice(from, from + size);
        return v2Page(data, {
            total: records.length,
            from,
            size,
            has_more: from + data.length < records.length,
        });
    });
}

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
    const result: T[] = [];
    for await (const item of gen) result.push(item);
    return result;
}

describe('pages', () => {
    it('should yield a single page when there is no more', async () => {
        const fetchPage = makeFetchPage([1, 2, 3]);

        const result = await collect(pages(fetchPage));

        expect(result.map((p) => p.data)).toEqual([[1, 2, 3]]);
        expect(fetchPage.calls).toHaveLength(1);
        expect(fetchPage.calls).toEqual([{}]);
    });

    it('should yield an empty list as one empty page', async () => {
        const fetchPage = makeFetchPage([]);

        const result = await collect(pages(fetchPage));

        expect(result.map((p) => p.data)).toEqual([[]]);
        expect(fetchPage.calls).toHaveLength(1);
    });

    it('should follow has_more, advancing from and keeping the rest of the query', async () => {
        const fetchPage = makeFetchPage([1, 2, 3, 4, 5]);

        const result = await collect(pages(fetchPage, { size: 2, status: 'running' }));

        expect(result.map((p) => p.data)).toEqual([[1, 2], [3, 4], [5]]);
        expect(fetchPage.calls).toEqual([
            { size: 2, status: 'running' },
            { size: 2, status: 'running', from: 2 },
            { size: 2, status: 'running', from: 4 },
        ]);
    });

    it('should start at the query from', async () => {
        const fetchPage = makeFetchPage([1, 2, 3, 4, 5]);

        const result = await collect(pages(fetchPage, { size: 2, from: 1 }));

        expect(result.map((p) => p.data)).toEqual([[2, 3], [4, 5]]);
        expect(fetchPage.calls).toEqual([
            { size: 2, from: 1 },
            { size: 2, from: 3 },
        ]);
    });

    it('should advance by the records returned when a page is shorter than size', async () => {
        const fetchPage = recorded(async (query: Query = {}) => {
            if (!query.from) {
                return v2Page([1], { total: 3, from: 0, size: 2, has_more: true });
            }
            return v2Page([2, 3], { total: 3, from: query.from, size: 2, has_more: false });
        });

        const result = await collect(pages(fetchPage, { size: 2 }));

        expect(result.map((p) => p.data)).toEqual([[1], [2, 3]]);
        expect(fetchPage.calls[1]).toEqual({ size: 2, from: 1 });
    });

    it('should stop on an empty page even if has_more is true', async () => {
        const fetchPage = recorded(async () => v2Page<number>([], {
            total: 10, from: 0, size: 2, has_more: true
        }));

        const result = await collect(pages(fetchPage, { size: 2 }));

        expect(result).toHaveLength(1);
        expect(fetchPage.calls).toHaveLength(1);
    });

    it('should not fetch the next page until the current one is consumed', async () => {
        const fetchPage = makeFetchPage([1, 2, 3, 4]);

        for await (const page of pages(fetchPage, { size: 2 })) {
            expect(page.data).toEqual([1, 2]);
            break;
        }

        expect(fetchPage.calls).toHaveLength(1);
    });

    it('should reject when a page request fails', async () => {
        const fetchPage = recorded(async (query: Query = {}) => {
            if (query.from) throw new Error('boom');
            return v2Page([1, 2], { total: 4, from: 0, size: 2, has_more: true });
        });

        await expect(collect(pages(fetchPage, { size: 2 }))).rejects.toThrow('boom');
        expect(fetchPage.calls).toHaveLength(2);
    });
});
