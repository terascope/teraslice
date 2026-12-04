import 'jest-extended';
import { jest } from '@jest/globals';
import { TSError } from '@terascope/core-utils';
import {
    backendNotFound, execution, notDeleted, pagination, resultWindowMessage, sliceErrors, withTotal
} from './fixtures.js';
import { makeResultWindowError } from '../../utils/search-errors.js';
import { useApiV2Server } from './server.js';

describe('HTTP API v2 executions', () => {
    const { context, request } = useApiV2Server();

    describe('GET /v2/ex', () => {
        const storageSearch = jest.fn<(...args: any[]) => Promise<any>>();
        const stateSearch = jest.fn<(...args: any[]) => Promise<any>>();
        const getExecutionContext = jest.fn<(...args: any[]) => Promise<any>>();
        const getLatestExecutionId = jest.fn<(...args: any[]) => Promise<any>>();

        beforeAll(() => {
            context.stores.executionStorage.search = storageSearch;
            context.stores.stateStorage.search = stateSearch;
            context.services.executionService.getExecutionContext = getExecutionContext;
            context.services.jobsService.getLatestExecutionId = getLatestExecutionId;
        });

        beforeEach(() => {
            storageSearch.mockReset().mockResolvedValue(withTotal([execution]));
            stateSearch.mockReset().mockResolvedValue(withTotal(sliceErrors));
            getExecutionContext.mockReset().mockResolvedValue(execution);
            getLatestExecutionId.mockReset();
        });

        it('should list executions with the default search options', async () => {
            const response = await request('GET', '/v2/ex');

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({ data: [execution], pagination: pagination() });
            expect(storageSearch).toHaveBeenCalledWith({
                query: `ex_id:* AND ${notDeleted}`, from: 0, size: 100, sort: '_updated:desc',
                includeTotal: true,
            });
        });

        it('should filter by job_id and status', async () => {
            const response = await request('GET', '/v2/ex', {
                searchParams: { job_id: 'job-1', status: 'running,failing' }
            });

            expect(response.statusCode).toEqual(200);
            expect(storageSearch).toHaveBeenCalledWith({
                query: `ex_id:* AND job_id:"job-1" AND (_status:"running" OR _status:"failing") AND ${notDeleted}`,
                from: 0,
                size: 100,
                sort: '_updated:desc',
                includeTotal: true,
            });
        });

        it.each(['job_id', 'status'])('should respond with a 400 rather than list every execution for an empty %s', async (param) => {
            const response = await request('GET', '/v2/ex', { searchParams: { [param]: '' } });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toContain(param);
            expect(storageSearch).not.toHaveBeenCalled();
        });

        it.each(['/v2/ex', '/v2/txt/ex'])('%s should respond with a 400 for an unknown status', async (path) => {
            const response = await request('GET', path, { searchParams: { status: 'running,borked' } });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toInclude('Unknown status "borked". Expected:');
            expect(storageSearch).not.toHaveBeenCalled();
        });

        it('should report the total and whether there are more pages', async () => {
            storageSearch.mockResolvedValue(withTotal([execution], 3));

            const response = await request('GET', '/v2/ex', {
                searchParams: { from: '1', size: '1' }
            });

            expect(response.body.pagination).toEqual(
                pagination({ total: 3, from: 1, size: 1, has_more: true })
            );
        });

        it('should explain a page past max_result_window', async () => {
            storageSearch.mockRejectedValue(makeResultWindowError(10000, 10100));

            const response = await request('GET', '/v2/ex', { searchParams: { from: '10000' } });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toBe(resultWindowMessage);
        });

        describe('GET /v2/ex/:exId', () => {
            it('should return an execution', async () => {
                const response = await request('GET', '/v2/ex/ex-1');

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual(execution);
                expect(getExecutionContext).toHaveBeenCalledWith('ex-1');
            });

            it('should respond with a 404 naming the execution when it does not exist', async () => {
                getExecutionContext.mockRejectedValue(backendNotFound());

                const response = await request('GET', '/v2/ex/nope');

                expect(response.statusCode).toEqual(404);
                expect(response.body.message).toContain('Execution "nope" was not found');
            });

            it('should pass a non-404 lookup error through unchanged', async () => {
                getExecutionContext.mockRejectedValue(
                    new TSError('Cluster unavailable', { statusCode: 503 })
                );

                const response = await request('GET', '/v2/ex/ex-1');

                expect(response.statusCode).toEqual(503);
                expect(response.body.message).toContain('Cluster unavailable');
            });

            it('should respond with a 400 for any query param', async () => {
                const response = await request('GET', '/v2/ex/ex-1', { searchParams: { ex: '_status' } });

                expect(response.statusCode).toEqual(400);
                expect(getExecutionContext).not.toHaveBeenCalled();
            });
        });

        describe('GET /v2/ex/:exId/errors', () => {
            it('should search errors for an execution with size and filter', async () => {
                const response = await request('GET', '/v2/ex/ex-2/errors', {
                    searchParams: { size: '10', filter: 'slicer_id:1' }
                });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({
                    data: sliceErrors,
                    pagination: pagination({ size: 10 }),
                });
                expect(stateSearch).toHaveBeenCalledWith({
                    query: '(state:error AND ex_id:"ex-2") AND (slicer_id:1)',
                    from: 0,
                    size: 10,
                    sort: '_updated:desc',
                    includeTotal: true,
                });
                expect(getLatestExecutionId).not.toHaveBeenCalled();
                expect(getExecutionContext).toHaveBeenCalledWith('ex-2');
            });

            it('should respond with a 404 rather than an empty page when the execution does not exist', async () => {
                getExecutionContext.mockRejectedValue(backendNotFound());

                const response = await request('GET', '/v2/ex/nope/errors');

                expect(response.statusCode).toEqual(404);
                expect(response.body.message).toContain('Execution "nope" was not found');
                expect(stateSearch).not.toHaveBeenCalled();
            });

            it('should return an empty page for an execution with no errors', async () => {
                stateSearch.mockResolvedValue(withTotal([]));

                const response = await request('GET', '/v2/ex/ex-2/errors');

                expect(response.statusCode).toEqual(200);
                expect(response.body.data).toEqual([]);
            });

            it('should pass a total past 10,000 through', async () => {
                stateSearch.mockResolvedValue(withTotal(sliceErrors, 12000));

                const response = await request('GET', '/v2/ex/ex-2/errors', {
                    searchParams: { size: '1' }
                });

                expect(response.body.pagination).toEqual(pagination({
                    total: 12000, size: 1, has_more: true
                }));
            });

            it('should respond with a 400 for an unknown query param', async () => {
                const response = await request('GET', '/v2/ex/ex-2/errors', {
                    searchParams: { state: 'error' }
                });

                expect(response.statusCode).toEqual(400);
                expect(stateSearch).not.toHaveBeenCalled();
            });

            it('should explain a page past max_result_window', async () => {
                stateSearch.mockRejectedValue(makeResultWindowError(10000, 10100));

                const response = await request('GET', '/v2/ex/ex-2/errors', {
                    searchParams: { from: '10000' }
                });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toBe(resultWindowMessage);
            });
        });
    });
});
