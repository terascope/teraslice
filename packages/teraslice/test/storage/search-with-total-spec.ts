import { jest } from '@jest/globals';
import { TestContext } from '@terascope/job-components';
import { JobsStorage, ExecutionStorage, StateStorage } from '../../src/lib/storage/index.js';

/**
 * searchWithTotal on the storage classes, with the backend stubbed so
 * no search cluster is needed
 */
describe('storage searchWithTotal', () => {
    const context = new TestContext('search-with-total') as any;
    // ExecutionStorage registers its metadata functions on construction,
    // which TestContext's executionContext doesn't have
    context.apis.executionContext.registerMetadataFns = jest.fn();
    let backendSearchPage: jest.Mock<(...args: any[]) => Promise<any>>;

    /** A search response as the backend's searchPage() returns it */
    function pageResponse(records: Record<string, any>[], total: number) {
        return {
            hits: {
                total: { value: total, relation: 'eq' },
                hits: records.map((record) => ({ _source: record })),
            },
        };
    }

    function stubBackend(storage: JobsStorage | ExecutionStorage | StateStorage) {
        backendSearchPage = jest.fn<(...args: any[]) => Promise<any>>();
        (storage as any).backend.searchPage = backendSearchPage;
    }

    describe('JobsStorage', () => {
        it('should pass the search through and return the page', async () => {
            const storage = new JobsStorage(context);
            stubBackend(storage);
            const result = { records: [{ job_id: 'a' }], total: 25 };
            backendSearchPage.mockResolvedValue(pageResponse(result.records, result.total));
            const search = {
                query: '_context:job', from: 20, size: 1, sort: '_created:desc', fields: ['job_id']
            };

            await expect(storage.searchWithTotal(search)).resolves.toEqual(result);

            expect(backendSearchPage).toHaveBeenCalledWith(search);
        });
    });

    describe('ExecutionStorage', () => {
        it('should pass the search through and return the page', async () => {
            const storage = new ExecutionStorage(context);
            stubBackend(storage);
            const result = { records: [{ ex_id: 'a' }], total: 3 };
            backendSearchPage.mockResolvedValue(pageResponse(result.records, result.total));
            const search = { query: '_context:ex', from: 2, size: 1 };

            await expect(storage.searchWithTotal(search)).resolves.toEqual(result);

            expect(backendSearchPage).toHaveBeenCalledWith(search);
        });
    });

    describe('StateStorage', () => {
        it('should return the page, sorted by _updated:desc', async () => {
            const storage = new StateStorage(context);
            stubBackend(storage);
            const result = { records: [{ slice_id: 'a' }], total: 12000 };
            backendSearchPage.mockResolvedValue(pageResponse(result.records, result.total));

            await expect(storage.searchWithTotal({ query: 'state:error', from: 0, size: 100 }))
                .resolves.toEqual(result);

            expect(backendSearchPage).toHaveBeenCalledWith({
                query: 'state:error', from: 0, size: 100, sort: '_updated:desc'
            });
        });

        it('should pass a given sort through', async () => {
            const storage = new StateStorage(context);
            stubBackend(storage);
            backendSearchPage.mockResolvedValue(pageResponse([], 0));

            await storage.searchWithTotal({ query: 'state:error', sort: 'slicer_order:asc' });

            expect(backendSearchPage.mock.calls[0][0].sort).toBe('slicer_order:asc');
        });
    });
});
