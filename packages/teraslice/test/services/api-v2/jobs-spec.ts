import 'jest-extended';
import { jest } from '@jest/globals';
import { TSError } from '@terascope/core-utils';
import {
    backendNotFound, clusterUnavailable, execution, job, newExecution, notDeleted, pagination,
    resultWindowMessage, warning, withTotal
} from './fixtures.js';
import { makeResultWindowError } from '../../utils/search-errors.js';
import { useApiV2Server } from './server.js';

describe('HTTP API v2 jobs', () => {
    const { context, request } = useApiV2Server();

    describe('/v2/jobs', () => {
        const storageSearch = jest.fn<(...args: any[]) => Promise<any>>();
        const get = jest.fn<(...args: any[]) => Promise<any>>();
        const submitJob = jest.fn<(...args: any[]) => Promise<any>>();
        const updateJob = jest.fn<(...args: any[]) => Promise<any>>();
        const softDeleteJob = jest.fn<(...args: any[]) => Promise<any>>();
        const startJob = jest.fn<(...args: any[]) => Promise<any>>();
        const setActiveState = jest.fn<(...args: any[]) => Promise<any>>();
        const getLatestExecution = jest.fn<(...args: any[]) => Promise<any>>();
        const getJobWithExInfo = jest.fn<(...args: any[]) => Promise<any>>();
        const addExInfo = jest.fn<(...args: any[]) => Promise<any>>();

        beforeAll(() => {
            context.stores.jobsStorage.search = storageSearch;
            context.stores.jobsStorage.get = get;
            context.services.jobsService.submitJob = submitJob;
            context.services.jobsService.updateJob = updateJob;
            context.services.jobsService.softDeleteJob = softDeleteJob;
            context.services.jobsService.startJob = startJob;
            context.services.jobsService.setActiveState = setActiveState;
            context.services.jobsService.getLatestExecution = getLatestExecution;
            context.services.jobsService.getJobWithExInfo = getJobWithExInfo;
            context.services.jobsService.addExInfo = addExInfo;
        });

        beforeEach(() => {
            storageSearch.mockReset().mockResolvedValue(withTotal([job]));
            get.mockReset().mockResolvedValue({ job_id: 'job-1' });
            submitJob.mockReset().mockResolvedValue({ job_id: 'job-1' });
            updateJob.mockReset().mockResolvedValue({ job_id: 'job-1' });
            softDeleteJob.mockReset().mockResolvedValue({ job_id: 'job-1', _deleted: true });
            startJob.mockReset().mockResolvedValue({ job_id: 'job-1', ex_id: 'ex-1' });
            setActiveState.mockReset().mockResolvedValue({ job_id: 'job-1' });
            getLatestExecution.mockReset().mockResolvedValue({ ex_id: 'ex-1' });
            getJobWithExInfo.mockReset();
            addExInfo.mockReset();
        });

        describe('GET /v2/jobs', () => {
            it('should search jobs with the default options', async () => {
                const response = await request('GET', '/v2/jobs');

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({ data: [job], pagination: pagination() });
                expect(storageSearch).toHaveBeenCalledWith({
                    query: `job_id:* AND ${notDeleted}`, from: 0, size: 100, sort: '_updated:desc',
                    includeTotal: true,
                });
            });

            it('should filter active jobs for active=true', async () => {
                const response = await request('GET', '/v2/jobs', {
                    searchParams: { active: 'true' }
                });

                expect(response.statusCode).toEqual(200);
                expect(storageSearch).toHaveBeenCalledWith({
                    query: `job_id:* AND !active:false AND ${notDeleted}`,
                    from: 0,
                    size: 100,
                    sort: '_updated:desc',
                    includeTotal: true,
                });
            });

            it('should pass paging, sort, active, deleted and filter through', async () => {
                const response = await request('GET', '/v2/jobs', {
                    searchParams: {
                        size: '5', from: '10', sort: 'name:asc', active: 'false', deleted: 'true',
                        filter: 'name:foo',
                    }
                });

                expect(response.statusCode).toEqual(200);
                expect(storageSearch).toHaveBeenCalledWith({
                    query: '(job_id:* AND active:false AND _deleted:true) AND (name:foo)',
                    from: 10,
                    size: 5,
                    sort: 'name:asc',
                    includeTotal: true,
                });
            });

            it('should add the latest execution with only the fields in ?ex', async () => {
                addExInfo.mockResolvedValue([{ ...job, ex: { _status: 'running' } }]);

                const response = await request('GET', '/v2/jobs', { searchParams: { ex: '_status' } });

                expect(response.statusCode).toEqual(200);
                expect(response.body.data[0].ex).toEqual({ _status: 'running' });
                expect(storageSearch).toHaveBeenCalledWith({
                    query: `job_id:* AND ${notDeleted}`,
                    from: 0,
                    size: 100,
                    sort: '_updated:desc',
                    includeTotal: true,
                });
                expect(addExInfo).toHaveBeenCalledWith([job], ['_status']);
            });

            it('should add every execution field for an empty ?ex', async () => {
                addExInfo.mockResolvedValue([{ ...job, ex: execution }]);

                await request('GET', '/v2/jobs', { searchParams: { ex: '' } });

                expect(addExInfo).toHaveBeenCalledWith([job], undefined);
            });

            it('should respond with a 400 for an unknown ?ex field', async () => {
                const response = await request('GET', '/v2/jobs', { searchParams: { ex: 'bogus' } });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toInclude('Unknown field "bogus". Expected fields of ExecutionRecord');
                expect(addExInfo).not.toHaveBeenCalled();
            });

            it('should accept a nested ?ex field', async () => {
                addExInfo.mockResolvedValue([job]);

                const response = await request('GET', '/v2/jobs', { searchParams: { ex: 'metadata.foo' } });

                expect(response.statusCode).toEqual(200);
            });

            it('should leave large pages to the search cluster\'s max_result_window', async () => {
                const response = await request('GET', '/v2/jobs', { searchParams: { size: '50000' } });

                expect(response.statusCode).toEqual(200);
                expect(storageSearch.mock.calls[0][0].size).toBe(50000);
            });

            it('should explain a page past max_result_window', async () => {
                storageSearch.mockRejectedValue(makeResultWindowError(10000, 10100));

                const response = await request('GET', '/v2/jobs', { searchParams: { from: '10000' } });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toBe(resultWindowMessage);
            });

            it('should explain a page past max_result_window with ?ex', async () => {
                storageSearch.mockRejectedValue(makeResultWindowError(10000, 10100));

                const response = await request('GET', '/v2/jobs', {
                    searchParams: { from: '10000', ex: '_status' }
                });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toBe(resultWindowMessage);
                expect(addExInfo).not.toHaveBeenCalled();
            });

            it('should report the total and whether there are more pages', async () => {
                storageSearch.mockResolvedValue(withTotal([job, job], 5));

                const first = await request('GET', '/v2/jobs', { searchParams: { size: '2' } });
                const last = await request('GET', '/v2/jobs', {
                    searchParams: { from: '3', size: '2' }
                });

                expect(first.body.pagination).toEqual(
                    pagination({ total: 5, size: 2, has_more: true })
                );
                expect(last.body.pagination).toEqual(
                    pagination({ total: 5, from: 3, size: 2, has_more: false })
                );
            });

            it('should report the total with ?ex', async () => {
                storageSearch.mockResolvedValue(withTotal([job], 7));
                addExInfo.mockResolvedValue([{ ...job, ex: {} }]);

                const response = await request('GET', '/v2/jobs', {
                    searchParams: { ex: '_status', size: '1' }
                });

                expect(response.body.pagination).toEqual(
                    pagination({ total: 7, size: 1, has_more: true })
                );
            });

            it('should return just the total for size=0', async () => {
                storageSearch.mockResolvedValue(withTotal([], 12));

                const response = await request('GET', '/v2/jobs', { searchParams: { size: '0' } });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({
                    data: [],
                    pagination: pagination({ total: 12, size: 0, has_more: true }),
                });
                expect(storageSearch.mock.calls[0][0].size).toBe(0);
            });

            it('should use the default sort for an empty ?sort, like v1', async () => {
                await request('GET', '/v2/jobs', { searchParams: { sort: '' } });

                expect(storageSearch.mock.calls[0][0].sort).toBe('_updated:desc');
            });

            it.each([
                'name',
                'name:desc',
                '_created:asc,name',
            ])('should accept sort=%j', async (sort) => {
                const response = await request('GET', '/v2/jobs', { searchParams: { sort } });

                expect(response.statusCode).toEqual(200);
                expect(storageSearch.mock.calls[0][0].sort).toBe(sort);
            });

            it.each([
                ['sort', '_updated:sideways'],
                ['sort', 'name:'],
                ['sort', 'name:ASC'],
                ['sort', 'name:asc,'],
                ['sort', ':asc'],
                ['sort', 'a:b:asc'],
                ['size', 'ten'],
                ['size', '-1'],
                ['size', '1.5'],
                // empty must not coerce to 0 (an empty page)
                ['size', ''],
                ['size', ' '],
                ['from', '-1'],
                ['from', '2.5'],
                ['from', ''],
                ['active', ''],
                ['deleted', 'nope'],
            ])('should respond with a 400 for %s=%j', async (key, value) => {
                const response = await request('GET', '/v2/jobs', { searchParams: { [key]: value } });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toContain('Invalid request query');
                expect(response.body.message).toContain(key);
                expect(storageSearch).not.toHaveBeenCalled();
            });
        });

        describe('POST /v2/jobs', () => {
            const jobSpec = { name: 'test', operations: [{ _op: 'test-reader' }, { _op: 'noop' }] };

            it('should submit and start a job by default', async () => {
                submitJob.mockResolvedValue(newExecution);

                const response = await request('POST', '/v2/jobs', { json: jobSpec });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual(newExecution);
                expect(submitJob).toHaveBeenCalledWith(jobSpec, true);
            });

            it('should only store the job for start=false', async () => {
                const response = await request('POST', '/v2/jobs', {
                    json: jobSpec,
                    searchParams: { start: 'false' }
                });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({ job_id: 'job-1' });
                expect(submitJob).toHaveBeenCalledWith(jobSpec, false);
            });

            it('should pass the job through as sent, for the job validator', async () => {
                // extra keys are kept, and values the job schema coerces aren't checked here
                const sent = { ...jobSpec, workers: '5', __metadata: { cli: { cluster: 'localhost:5678' } } };

                const response = await request('POST', '/v2/jobs', { json: sent });

                expect(response.statusCode).toEqual(200);
                expect(submitJob).toHaveBeenCalledWith(sent, true);
            });

            it('should keep the status of a job validation error', async () => {
                submitJob.mockRejectedValue(
                    new TSError('Job cannot include a job_id on submit', { statusCode: 422 })
                );

                const response = await request('POST', '/v2/jobs', {
                    json: { ...jobSpec, job_id: 'job-1' }
                });

                expect(response.statusCode).toEqual(422);
                expect(response.body.message).toContain('job_id');
            });

            it.each([
                ['no body', undefined, 'expected object'],
                ['an empty body', {}, 'operations'],
                ['no operations', { name: 'test' }, 'operations'],
                ['an operation without _op', { operations: [{ _op: 'noop' }, { size: 1 }] }, '_op'],
            ])('should respond with a 400 for %s', async (_desc, body, expected) => {
                const response = await request('POST', '/v2/jobs', { json: body });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toContain('Invalid request body');
                expect(response.body.message).toContain(expected);
                expect(submitJob).not.toHaveBeenCalled();
            });

            it.each([
                ['start', ''],
                ['start', 'nope'],
                ['run', 'true'],
            ])('should respond with a 400 for %s=%j', async (key, value) => {
                const response = await request('POST', '/v2/jobs', {
                    json: jobSpec,
                    searchParams: { [key]: value }
                });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toContain('Invalid request query');
                expect(submitJob).not.toHaveBeenCalled();
            });
        });

        describe('GET /v2/jobs/:jobId', () => {
            it('should return a job', async () => {
                const response = await request('GET', '/v2/jobs/job-1');

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({ job_id: 'job-1' });
                expect(get).toHaveBeenCalledWith('job-1');
            });

            it('should respond with a 404 naming the job when it does not exist', async () => {
                get.mockRejectedValue(backendNotFound());

                const response = await request('GET', '/v2/jobs/nope');

                expect(response.statusCode).toEqual(404);
                expect(response.body.message).toContain('Job "nope" was not found');
            });

            it('should respond with a 404 naming the job when it does not exist with ?ex', async () => {
                getJobWithExInfo.mockRejectedValue(backendNotFound());
                get.mockRejectedValue(backendNotFound());

                const response = await request('GET', '/v2/jobs/nope', { searchParams: { ex: '' } });

                expect(response.statusCode).toEqual(404);
                expect(response.body.message).toContain('Job "nope" was not found');
                expect(get).toHaveBeenCalledWith('nope');
            });

            it('should add the latest execution with only the fields in ?ex', async () => {
                getJobWithExInfo.mockResolvedValue({
                    ...job, ex: { ex_id: 'ex-1', _status: 'running' }
                });

                const response = await request('GET', '/v2/jobs/job-1', {
                    searchParams: { ex: 'ex_id, _status' }
                });

                expect(response.statusCode).toEqual(200);
                expect(response.body.ex).toEqual({ ex_id: 'ex-1', _status: 'running' });
                expect(getJobWithExInfo).toHaveBeenCalledWith('job-1', ['ex_id', '_status']);
            });

            it('should respond with a 400 for an unknown ?ex field', async () => {
                const response = await request('GET', '/v2/jobs/job-1', {
                    searchParams: { ex: '_status,bogus' }
                });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toInclude('Unknown field "bogus". Expected fields of ExecutionRecord');
                expect(getJobWithExInfo).not.toHaveBeenCalled();
            });

            it('should add every execution field for an empty ?ex', async () => {
                getJobWithExInfo.mockResolvedValue({ ...job, ex: execution });

                const response = await request('GET', '/v2/jobs/job-1', {
                    searchParams: { ex: '' }
                });

                expect(response.statusCode).toEqual(200);
                expect(response.body.ex).toEqual(execution);
                expect(getJobWithExInfo).toHaveBeenCalledWith('job-1', undefined);
            });

            it('should respond with a 400 for an unknown query param', async () => {
                const response = await request('GET', '/v2/jobs/job-1', {
                    searchParams: { exe: '_status' }
                });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toContain('Unrecognized key: "exe"');
            });

            it('should pass a non-404 storage error through unchanged', async () => {
                get.mockRejectedValue(new TSError('Cluster unavailable', { statusCode: 503 }));

                const response = await request('GET', '/v2/jobs/job-1');

                expect(response.statusCode).toEqual(503);
                expect(response.body.message).toContain('Cluster unavailable');
            });
        });

        describe('PUT /v2/jobs/:jobId', () => {
            const update = { name: 'updated', operations: [{ _op: 'test-reader' }, { _op: 'noop' }] };

            it('should update a job', async () => {
                updateJob.mockResolvedValue({ ...job, ...update, warnings: [warning] });

                const response = await request('PUT', '/v2/jobs/job-1', { json: update });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toMatchObject({ name: 'updated', warnings: [warning] });
                expect(updateJob).toHaveBeenCalledWith('job-1', update);
            });

            it.each([
                ['an empty body', {}],
                // v1 stored this as the whole job, dropping its operations
                ['only active: false', { active: false }],
            ])('should respond with a 400 for %s', async (_desc, body) => {
                const response = await request('PUT', '/v2/jobs/job-1', { json: body });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toContain('Invalid request body');
                expect(updateJob).not.toHaveBeenCalled();
            });

            it('should keep the status of an update error', async () => {
                updateJob.mockRejectedValue(
                    new TSError('Job job-1 has been deleted and cannot be updated.', { statusCode: 410 })
                );

                const response = await request('PUT', '/v2/jobs/job-1', { json: update });

                expect(response.statusCode).toEqual(410);
            });
        });

        it('should soft delete a job', async () => {
            const response = await request('DELETE', '/v2/jobs/job-1');

            expect(response.statusCode).toEqual(200);
            expect(softDeleteJob).toHaveBeenCalledWith('job-1');
        });

        it('should keep the status of a soft delete error', async () => {
            softDeleteJob.mockRejectedValue(
                new TSError('Job job-1 is currently running', { statusCode: 409 })
            );

            const response = await request('DELETE', '/v2/jobs/job-1');

            expect(response.statusCode).toEqual(409);
            expect(response.body.message).toContain('currently running');
        });

        it('should start a job', async () => {
            const response = await request('POST', '/v2/jobs/job-1/_start');

            expect(response.statusCode).toEqual(200);
            expect(startJob).toHaveBeenCalledWith('job-1');
        });

        it('should respond with a 400 for any query param on _start', async () => {
            const response = await request('POST', '/v2/jobs/job-1/_start', {
                searchParams: { force: 'true' }
            });

            expect(response.statusCode).toEqual(400);
            expect(startJob).not.toHaveBeenCalled();
        });

        describe('when the job does not exist', () => {
            beforeEach(() => {
                get.mockRejectedValue(backendNotFound());
            });

            it.each([
                ['PUT', '', updateJob, { json: { name: 'updated', operations: [{ _op: 'test-reader' }, { _op: 'noop' }] } }],
                ['DELETE', '', softDeleteJob, {}],
                ['POST', '/_start', startJob, {}],
                ['POST', '/_active', setActiveState, {}],
                ['POST', '/_inactive', setActiveState, {}],
            ] as const)('%s /v2/jobs/:jobId%s should respond with a 404 naming the job', async (method, path, serviceFn, options) => {
                serviceFn.mockRejectedValue(backendNotFound());

                const response = await request(method, `/v2/jobs/nope${path}`, options);

                expect(response.statusCode).toEqual(404);
                expect(response.body.message).toContain('Job "nope" was not found');
                expect(get).toHaveBeenCalledWith('nope');
            });
        });

        it('should pass through a 404 that is not about the job when the job exists', async () => {
            startJob.mockRejectedValue(
                new TSError('Asset "missing-asset" was not found', { statusCode: 404 })
            );

            const response = await request('POST', '/v2/jobs/job-1/_start');

            expect(response.statusCode).toEqual(404);
            expect(response.body.message).toContain('Asset "missing-asset" was not found');
            expect(response.body.message).not.toContain('Job "job-1"');
            expect(get).toHaveBeenCalledWith('job-1');
        });

        it('should not look the job up when a job action succeeds', async () => {
            await request('POST', '/v2/jobs/job-1/_start');

            expect(get).not.toHaveBeenCalled();
        });

        describe('when the cluster is unavailable', () => {
            const jobSpec = { name: 'test', operations: [{ _op: 'test-reader' }, { _op: 'noop' }] };
            const { assertAvailable } = context.services.clusterService;

            beforeEach(() => {
                context.services.clusterService.assertAvailable = () => {
                    throw clusterUnavailable();
                };
            });

            afterEach(() => {
                context.services.clusterService.assertAvailable = assertAvailable;
            });

            it.each([
                ['POST', '', submitJob, { json: jobSpec }],
                ['POST', '?start=true', submitJob, { json: jobSpec }],
                ['DELETE', '/job-1', softDeleteJob, {}],
                ['POST', '/job-1/_start', startJob, {}],
            ] as const)('%s /v2/jobs%s should respond with a 503 and change nothing', async (method, path, serviceFn, options) => {
                const response = await request(method, `/v2/jobs${path}`, options);

                expect(response.statusCode).toEqual(503);
                expect(response.body.message).toContain('k8s API unavailable: connect ECONNREFUSED');
                expect(serviceFn).not.toHaveBeenCalled();
            });

            it('should still store a job for start=false', async () => {
                const response = await request('POST', '/v2/jobs', {
                    json: jobSpec,
                    searchParams: { start: 'false' }
                });

                expect(response.statusCode).toEqual(200);
                expect(submitJob).toHaveBeenCalledWith(jobSpec, false);
            });

            it.each([
                ['GET', '', {}],
                ['GET', '/job-1', {}],
                ['PUT', '/job-1', { json: jobSpec }],
                ['POST', '/job-1/_active', {}],
                ['POST', '/job-1/_inactive', {}],
            ])('%s /v2/jobs%s should still work', async (method, path, options) => {
                const response = await request(method, `/v2/jobs${path}`, options);

                expect(response.statusCode).toEqual(200);
            });
        });

        it('should set the active state of a job', async () => {
            await request('POST', '/v2/jobs/job-1/_active');
            await request('POST', '/v2/jobs/job-1/_inactive');

            expect(setActiveState).toHaveBeenNthCalledWith(1, 'job-1', true);
            expect(setActiveState).toHaveBeenNthCalledWith(2, 'job-1', false);
        });

        it('should return the latest execution of a job', async () => {
            const response = await request('GET', '/v2/jobs/job-1/ex');

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({ ex_id: 'ex-1' });
            expect(getLatestExecution).toHaveBeenCalledWith('job-1');
        });

        it('should respond with a 404 when the job has no latest execution', async () => {
            getLatestExecution.mockRejectedValue(
                new TSError('No execution was found for job job-1', { statusCode: 404 })
            );

            const response = await request('GET', '/v2/jobs/job-1/ex');

            expect(response.statusCode).toEqual(404);
            expect(response.body.message).toContain('No execution was found');
        });

        it('should respond with a 404 naming the job when it does not exist on /ex', async () => {
            getLatestExecution.mockRejectedValue(
                new TSError('No execution was found for job nope', { statusCode: 404 })
            );
            get.mockRejectedValue(backendNotFound());

            const response = await request('GET', '/v2/jobs/nope/ex');

            expect(response.statusCode).toEqual(404);
            expect(response.body.message).toContain('Job "nope" was not found');
        });
    });
});
