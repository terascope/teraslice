import { jest } from '@jest/globals';
import { TestContext } from '@terascope/job-components';
import { JobsStorage, ExecutionStorage, StateStorage } from '../../src/lib/storage/index.js';
import { buildSearchQuery } from '../../src/lib/storage/backends/elasticsearch-store.js';

/**
 * search() on the storage classes, with the backend stubbed so no search
 * cluster is needed
 */
describe('storage search', () => {
    const context = new TestContext('storage-search') as any;
    // ExecutionStorage registers its metadata functions on construction,
    // which TestContext's executionContext doesn't have
    context.apis.executionContext.registerMetadataFns = jest.fn();
    let backendSearch: jest.Mock<(...args: any[]) => Promise<any>>;

    /** A search response as the backend's search() returns it */
    function searchResponse(records: Record<string, any>[], total: number) {
        return {
            hits: {
                total: { value: total, relation: 'eq' },
                hits: records.map((record) => ({ _source: record })),
            },
        };
    }

    function stubBackend(storage: JobsStorage | ExecutionStorage | StateStorage) {
        backendSearch = jest.fn<(...args: any[]) => Promise<any>>();
        (storage as any).backend.search = backendSearch;
    }

    describe('JobsStorage', () => {
        it('should return the records', async () => {
            const storage = new JobsStorage(context);
            stubBackend(storage);
            const records = [{ job_id: 'a' }];
            backendSearch.mockResolvedValue(searchResponse(records, 25));
            const search = {
                query: '_context:job', from: 20, size: 1, sort: '_created:desc', fields: ['job_id']
            };

            await expect(storage.search(search)).resolves.toEqual(records);

            expect(backendSearch).toHaveBeenCalledWith(buildSearchQuery(search));
        });

        it('should return the records and the total with includeTotal', async () => {
            const storage = new JobsStorage(context);
            stubBackend(storage);
            const result = { records: [{ job_id: 'a' }], total: 25 };
            backendSearch.mockResolvedValue(searchResponse(result.records, result.total));
            const search = {
                query: '_context:job',
                from: 20,
                size: 1,
                sort: '_created:desc',
                fields: ['job_id'],
                includeTotal: true as const,
            };

            await expect(storage.search(search)).resolves.toEqual(result);

            expect(backendSearch).toHaveBeenCalledWith(buildSearchQuery(search));
        });
    });

    describe('ExecutionStorage', () => {
        it('should return the records and the total with includeTotal', async () => {
            const storage = new ExecutionStorage(context);
            stubBackend(storage);
            const result = { records: [{ ex_id: 'a' }], total: 3 };
            backendSearch.mockResolvedValue(searchResponse(result.records, result.total));
            const search = {
                query: '_context:ex', from: 2, size: 1, includeTotal: true as const
            };

            await expect(storage.search(search)).resolves.toEqual(result);

            expect(backendSearch).toHaveBeenCalledWith(buildSearchQuery(search));
        });
    });

    describe('StateStorage', () => {
        it('should sort by _updated:desc', async () => {
            const storage = new StateStorage(context);
            stubBackend(storage);
            const records = [{ slice_id: 'a' }];
            backendSearch.mockResolvedValue(searchResponse(records, 1));

            await expect(storage.search({ query: 'state:error', from: 0, size: 100 }))
                .resolves.toEqual(records);

            expect(backendSearch).toHaveBeenCalledWith(buildSearchQuery({
                query: 'state:error', from: 0, size: 100, sort: '_updated:desc'
            }));
        });

        it('should return the records and the total with includeTotal', async () => {
            const storage = new StateStorage(context);
            stubBackend(storage);
            const result = { records: [{ slice_id: 'a' }], total: 12000 };
            backendSearch.mockResolvedValue(searchResponse(result.records, result.total));

            await expect(storage.search({
                query: 'state:error', from: 0, size: 100, includeTotal: true
            })).resolves.toEqual(result);

            expect(backendSearch).toHaveBeenCalledWith(buildSearchQuery({
                query: 'state:error', from: 0, size: 100, sort: '_updated:desc', includeTotal: true
            }));
        });

        it('should pass a given sort through', async () => {
            const storage = new StateStorage(context);
            stubBackend(storage);
            backendSearch.mockResolvedValue(searchResponse([], 0));

            await storage.search({ query: 'state:error', sort: 'slicer_order:asc', includeTotal: true });

            expect(backendSearch.mock.calls[0][0].sort).toBe('slicer_order:asc');
        });
    });
});
