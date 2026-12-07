import { jest } from '@jest/globals';
import 'jest-extended';
import { debugLogger } from '@terascope/core-utils';
import {
    TerasliceElasticsearchStorage, buildSearchQuery
} from '../../src/lib/storage/backends/elasticsearch-store.js';

describe('TerasliceElasticsearchStorage', () => {
    describe('searching', () => {
        let store: TerasliceElasticsearchStorage;
        let search: jest.Mock<(...args: any[]) => Promise<any>>;
        const response = {
            hits: {
                total: { value: 57, relation: 'eq' },
                hits: [{ _index: 'test__jobs', _id: 'a', _source: { job_id: 'a' } }],
            },
        };

        beforeEach(() => {
            const context = { sysconfig: { teraslice: {} } } as any;
            store = new TerasliceElasticsearchStorage({
                context,
                indexName: 'test__jobs',
                recordType: 'job',
                idField: 'job_id',
                storageName: 'jobs',
                logger: debugLogger('elasticsearch-store-spec'),
            });
            search = jest.fn<(...args: any[]) => Promise<any>>();
            search.mockResolvedValue(response);
            store.api = { search } as any;
        });

        describe('->search', () => {
            it('should search the store\'s index and return the whole response', async () => {
                const params = buildSearchQuery({
                    query: 'job_id:*', from: 0, size: 2, sort: '_created:desc', fields: ['job_id']
                });

                await expect(store.search(params)).resolves.toBe(response);

                expect(search).toHaveBeenCalledWith({
                    index: 'test__jobs',
                    from: 0,
                    size: 2,
                    sort: '_created:desc',
                    q: 'job_id:*',
                    _source_includes: ['job_id'],
                });
            });

            describe('when counting the total', () => {
                async function sortFor(sort: string | undefined) {
                    search.mockClear();
                    await store.search(buildSearchQuery({ query: '*', sort, includeTotal: true }));
                    return search.mock.calls[0][0].sort;
                }

                it('should sort by the id field with no sort', async () => {
                    await expect(sortFor(undefined)).resolves.toBe('job_id:asc');
                    await expect(sortFor('')).resolves.toBe('job_id:asc');
                });

                it('should add the id field to the end of the sort', async () => {
                    await expect(sortFor('_updated:desc,name:asc'))
                        .resolves.toBe('_updated:desc,name:asc,job_id:asc');
                });

                it('should keep a sort that already sorts by the id field', async () => {
                    await expect(sortFor('job_id:desc')).resolves.toBe('job_id:desc');
                    await expect(sortFor('_updated:desc, job_id')).resolves.toBe('_updated:desc, job_id');
                });

                it('should not match a field that only starts with the id field', async () => {
                    await expect(sortFor('job_id_old:asc')).resolves.toBe('job_id_old:asc,job_id:asc');
                });
            });
        });
    });

    describe('buildSearchQuery', () => {
        it('should build a search with a query string', () => {
            expect(buildSearchQuery({
                query: 'job_id:*', from: 10, size: 2, sort: '_created:desc', fields: ['job_id']
            })).toEqual({
                from: 10,
                size: 2,
                sort: '_created:desc',
                q: 'job_id:*',
                _source_includes: ['job_id'],
            });
        });

        it('should build a search with a request body and default from and size', () => {
            const body = { query: { match_all: {} } };

            expect(buildSearchQuery({ query: body })).toEqual({
                from: 0,
                size: 10000,
                sort: undefined,
                body,
            });
        });

        it('should ask for an exact total with includeTotal', () => {
            const search = {
                query: 'job_id:*', from: 10, size: 2, sort: '_created:desc', fields: ['job_id']
            };

            expect(buildSearchQuery({ ...search, includeTotal: true })).toEqual({
                ...buildSearchQuery(search),
                track_total_hits: true,
            });
        });

        it('should check from, size and sort', () => {
            expect(() => buildSearchQuery({ query: '*', from: 1.5 }))
                .toThrow('from parameter must be a integer, got 1.5');
            expect(() => buildSearchQuery({ query: '*', size: 'ten' as any }))
                .toThrow('size parameter must be a integer, got ten');
            expect(() => buildSearchQuery({ query: '*', sort: 5 as any }))
                .toThrow('sort parameter must be a string, got 5');
        });
    });

    describe('when shutdown is forced', () => {
        const timeout = 500;
        let store: TerasliceElasticsearchStorage;
        let logger: ReturnType<typeof debugLogger>;

        beforeEach(() => {
            const context = { sysconfig: { teraslice: { shutdown_timeout: 30000 } } } as any;
            logger = debugLogger('elasticsearch-store-spec');
            store = new TerasliceElasticsearchStorage({
                context,
                indexName: 'test__analytics*',
                recordType: 'analytics',
                idField: 'ex_id',
                storageName: 'analytics',
                logger,
            });

            // one queued record, as the analytics store has after a slice
            (store as any).bulkQueue = [{ action: { index: { _index: 'test' } }, data: {} }];
        });

        it('should reject at the timeout when the bulk request hangs', async () => {
            let releaseBulk!: () => void;
            const bulkSend = jest.spyOn(store, 'bulkSend').mockImplementation(
                () => new Promise((resolve) => {
                    releaseBulk = () => resolve(1);
                })
            );
            const logError = jest.spyOn(logger, 'error');

            const start = Date.now();
            await expect(store.shutdown(true, timeout))
                .rejects.toThrow('analytics store shutdown timed out after 500ms, 1 records may not have been saved');

            expect(Date.now() - start).toBeLessThan(timeout + 200);
            expect(bulkSend).toHaveBeenCalledTimes(1);
            expect(logError).toHaveBeenCalledTimes(1);
            expect((store as any).bulkQueue).toBeArrayOfSize(0);
            expect((store as any).isShuttingDown).toBeTrue();

            releaseBulk();
        });

        it('should resolve when the bulk request succeeds', async () => {
            const bulkSend = jest.spyOn(store, 'bulkSend').mockResolvedValue(1);
            const logError = jest.spyOn(logger, 'error');

            await expect(store.shutdown(true, timeout)).resolves.toBeUndefined();

            expect(bulkSend).toHaveBeenCalledTimes(1);
            expect(logError).not.toHaveBeenCalled();
            expect((store as any).isShuttingDown).toBeTrue();
        });

        it('should log and reject with the bulk request error when it fails', async () => {
            jest.spyOn(store, 'bulkSend').mockRejectedValue(new Error('Bulk Error'));
            const logError = jest.spyOn(logger, 'error');

            await expect(store.shutdown(true, timeout)).rejects.toThrow('Bulk Error');

            expect(logError).toHaveBeenCalledTimes(1);
            expect((store as any).bulkQueue).toBeArrayOfSize(0);
        });

        it('should wait for a hung background flush and count its records', async () => {
            const releases: (() => void)[] = [];
            const bulkSend = jest.spyOn(store, 'bulkSend').mockImplementation(
                () => new Promise((resolve) => {
                    releases.push(() => resolve(1));
                })
            );
            const logError = jest.spyOn(logger, 'error');

            // the background flush takes the queued record and hangs
            const backgroundFlush = (store as any)._flush();
            (store as any).bulkQueue.push({ action: { index: { _index: 'test' } }, data: {} });

            const start = Date.now();
            await expect(store.shutdown(true, timeout))
                .rejects.toThrow('analytics store shutdown timed out after 500ms, 2 records may not have been saved');

            expect(Date.now() - start).toBeGreaterThanOrEqual(timeout - 50);
            expect(bulkSend).toHaveBeenCalledTimes(2);
            expect(logError).toHaveBeenCalledTimes(1);

            releases.forEach((release) => release());
            await backgroundFlush;
        });

        it('should resolve once a background flush in flight lands', async () => {
            const bulkSend = jest.spyOn(store, 'bulkSend').mockImplementation(
                () => new Promise((resolve) => {
                    setTimeout(() => resolve(1), 100);
                })
            );
            const logError = jest.spyOn(logger, 'error');

            // the background flush takes the only queued record
            const backgroundFlush = (store as any)._flush();
            let landed = false;
            backgroundFlush.then(() => {
                landed = true;
            });

            await expect(store.shutdown(true, timeout)).resolves.toBeUndefined();

            expect(landed).toBeTrue();
            expect(bulkSend).toHaveBeenCalledTimes(1);
            expect(logError).not.toHaveBeenCalled();
        });
    });
});
