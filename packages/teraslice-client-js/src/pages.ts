import type { TerasliceApiV2 } from '@terascope/types';

/** A page method, such as `jobs.listPage` */
type PageFn = (query: any) => Promise<TerasliceApiV2.Page<unknown>>;

/**
 * Yields every page of a /v2 list, from `query.from` (default 0) to the last
 * page. `fetchPage` is a page method, such as `jobs.listPage`, and `query`
 * its query; each later request repeats the query with `from` advanced past
 * the records already returned, while `pagination.has_more` is true.
 *
 * ```ts
 * for await (const page of pages(client.jobs.listPage, { size: 500 })) {
 *     handle(page.data);
 * }
 * ```
 */
export async function* pages<F extends PageFn>(
    fetchPage: F,
    query: NonNullable<Parameters<F>[0]> = {} as NonNullable<Parameters<F>[0]>
): AsyncGenerator<Awaited<ReturnType<F>>, void, undefined> {
    let page = await fetchPage(query) as Awaited<ReturnType<F>>;
    yield page;

    let from: number = (query as { from?: number }).from ?? 0;
    // an empty page can't advance `from`, so stop rather than loop forever
    while (page.pagination.has_more && page.data.length > 0) {
        from += page.data.length;
        page = await fetchPage({ ...query, from }) as Awaited<ReturnType<F>>;
        yield page;
    }
}
