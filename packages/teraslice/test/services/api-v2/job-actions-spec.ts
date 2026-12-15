import 'jest-extended';
import { jest } from '@jest/globals';
import { TSError } from '@terascope/core-utils';
import {
    backendNotFound, clusterUnavailable, newExecution, pagination, sliceErrors, tapResult, withTotal
} from './fixtures.js';
import { useApiV2Server } from './server.js';

describe('HTTP API v2 job execution actions', () => {
    const { context, request } = useApiV2Server();

    describe('/v2/jobs/:jobId execution actions', () => {
        const exId = 'ex-1';

        const getLatestExecutionId = jest.fn<(...args: any[]) => Promise<any>>();
        const getExecutionContext = jest.fn<(...args: any[]) => Promise<any>>();
        const getTerminalStatuses = jest.fn<(...args: any[]) => any>();
        const stopExecution = jest.fn<(...args: any[]) => Promise<any>>();
        const pauseExecution = jest.fn<(...args: any[]) => Promise<any>>();
        const resumeExecution = jest.fn<(...args: any[]) => Promise<any>>();
        const addWorkers = jest.fn<(...args: any[]) => Promise<any>>();
        const removeWorkers = jest.fn<(...args: any[]) => Promise<any>>();
        const setWorkers = jest.fn<(...args: any[]) => Promise<any>>();
        const setLogLevel = jest.fn<(...args: any[]) => Promise<any>>();
        const getControllerStats = jest.fn<(...args: any[]) => Promise<any>>();
        const getSliceTap = jest.fn<(...args: any[]) => Promise<any>>();
        const storageSearch = jest.fn<(...args: any[]) => Promise<any>>();
        const jobsGet = jest.fn<(...args: any[]) => Promise<any>>();

        const workerMocks = { add: addWorkers, remove: removeWorkers, total: setWorkers };
        const workerCalls = () => Object.values(workerMocks).flatMap((mock) => mock.mock.calls);

        beforeAll(() => {
            context.services.jobsService.getLatestExecutionId = getLatestExecutionId;
            context.services.executionService.getExecutionContext = getExecutionContext;
            context.stores.executionStorage.getTerminalStatuses = getTerminalStatuses;
            context.services.executionService.stopExecution = stopExecution;
            context.services.executionService.pauseExecution = pauseExecution;
            context.services.executionService.resumeExecution = resumeExecution;
            context.services.executionService.addWorkers = addWorkers;
            context.services.executionService.removeWorkers = removeWorkers;
            context.services.executionService.setWorkers = setWorkers;
            context.services.executionService.setLogLevel = setLogLevel;
            context.services.executionService.getControllerStats = getControllerStats;
            context.services.executionService.getSliceTap = getSliceTap;
            context.stores.stateStorage.search = storageSearch;
            context.stores.jobsStorage.get = jobsGet;
        });

        beforeEach(() => {
            jobsGet.mockReset().mockResolvedValue({ job_id: 'job-1' });
            getLatestExecutionId.mockReset().mockResolvedValue(exId);
            getExecutionContext.mockReset().mockResolvedValue({ _status: 'stopped' });
            getTerminalStatuses.mockReset().mockReturnValue(['completed', 'stopped']);
            stopExecution.mockReset();
            pauseExecution.mockReset().mockResolvedValue({ status: 'paused' });
            resumeExecution.mockReset().mockResolvedValue({ status: 'running' });
            for (const [action, mock] of Object.entries(workerMocks)) {
                mock.mockReset().mockImplementation(
                    async (id: string, workerNum: number) => ({ workerNum, action, ex_id: id })
                );
            }
            setLogLevel.mockReset();
            getControllerStats.mockReset().mockResolvedValue([{ ex_id: exId }]);
            getSliceTap.mockReset().mockResolvedValue(Buffer.from(JSON.stringify(tapResult)));
            storageSearch.mockReset().mockResolvedValue(withTotal(sliceErrors));
        });

        const latestExRoutes = [
            ['POST', '/_pause'],
            ['POST', '/_stop'],
            ['GET', '/controller'],
            ['GET', '/errors'],
            ['GET', '/tap'],
        ] as const;

        it.each(latestExRoutes)('%s /v2/jobs/job-1%s should respond with a 404 when the job has no executions', async (method, path) => {
            // JobsService.getLatestExecution rejects when there's none
            getLatestExecutionId.mockRejectedValue(
                new TSError('No execution was found for job job-1', { statusCode: 404 })
            );

            const response = await request(method, `/v2/jobs/job-1${path}`);

            expect(response.statusCode).toEqual(404);
            expect(response.body.message).toContain('No execution was found for job job-1');
            expect(jobsGet).toHaveBeenCalledWith('job-1');
            expect(pauseExecution).not.toHaveBeenCalled();
            expect(stopExecution).not.toHaveBeenCalled();
            expect(getControllerStats).not.toHaveBeenCalled();
            expect(storageSearch).not.toHaveBeenCalled();
            expect(getSliceTap).not.toHaveBeenCalled();
        });

        it.each(latestExRoutes)('%s /v2/jobs/nope%s should respond with a 404 naming the job when it does not exist', async (method, path) => {
            getLatestExecutionId.mockRejectedValue(
                new TSError('No execution was found for job nope', { statusCode: 404 })
            );
            jobsGet.mockRejectedValue(backendNotFound());

            const response = await request(method, `/v2/jobs/nope${path}`);

            expect(response.statusCode).toEqual(404);
            expect(response.body.message).toContain('Job "nope" was not found');
            expect(pauseExecution).not.toHaveBeenCalled();
            expect(stopExecution).not.toHaveBeenCalled();
        });

        it('should still respond with a 404 when the execution has no id', async () => {
            getLatestExecutionId.mockResolvedValue(undefined);

            const response = await request('POST', '/v2/jobs/job-1/_pause');

            expect(response.statusCode).toEqual(404);
            expect(response.body.message).toContain('No execution was found for job job-1');
        });

        it('should not look the job up when the job has an execution', async () => {
            await request('POST', '/v2/jobs/job-1/_pause');

            expect(jobsGet).not.toHaveBeenCalled();
        });

        describe('POST /v2/jobs/:jobId/_stop', () => {
            it('should stop the latest execution', async () => {
                const response = await request('POST', '/v2/jobs/job-1/_stop', {
                    searchParams: { timeout: '1000' }
                });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({ status: 'stopped' });
                expect(stopExecution).toHaveBeenCalledWith(exId, { timeout: 1000, force: false });
            });

            it('should not force stop when force=false', async () => {
                await request('POST', '/v2/jobs/job-1/_stop', {
                    searchParams: { force: 'false' }
                });

                expect(stopExecution).toHaveBeenCalledWith(
                    exId, { timeout: undefined, force: false }
                );
            });

            it('should force stop when force=true', async () => {
                const response = await request('POST', '/v2/jobs/job-1/_stop', {
                    searchParams: { force: 'true' }
                });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({
                    message: `Force stop complete for exId ${exId}`,
                    status: 'stopped'
                });
                expect(stopExecution).toHaveBeenCalledWith(
                    exId, { timeout: undefined, force: true }
                );
            });

            it('should return the current status right away for blocking=false', async () => {
                getExecutionContext.mockResolvedValue({ _status: 'stopping' });

                const response = await request('POST', '/v2/jobs/job-1/_stop', {
                    searchParams: { blocking: 'false' }
                });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({ status: 'stopping' });
            });

            it.each([
                ['timeout', '-1'],
                ['timeout', 'soon'],
                ['timeout', ''],
                ['force', 'maybe'],
                ['blocking', ''],
            ])('should respond with a 400 for %s=%j', async (key, value) => {
                const response = await request('POST', '/v2/jobs/job-1/_stop', {
                    searchParams: { [key]: value }
                });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toContain(key);
                expect(stopExecution).not.toHaveBeenCalled();
            });
        });

        it('should pause and resume the latest execution', async () => {
            await request('POST', '/v2/jobs/job-1/_pause');
            await request('POST', '/v2/jobs/job-1/_resume');

            expect(pauseExecution).toHaveBeenCalledWith(exId);
            expect(resumeExecution).toHaveBeenCalledWith(exId);
        });

        describe('POST /v2/jobs/:jobId/_workers', () => {
            it.each(['add', 'remove', 'total'] as const)('should change the worker count with %s', async (key) => {
                const response = await request('POST', '/v2/jobs/job-1/_workers', {
                    searchParams: { [key]: '2' }
                });

                expect(response.statusCode).toEqual(200);
                expect(response.body).toEqual({
                    message: `2 workers have been ${key} for execution: ${exId}`
                });
                expect(workerMocks[key]).toHaveBeenCalledWith(exId, 2);
                expect(workerCalls()).toHaveLength(1);
            });

            // like v1: on kubernetesV2 this scales the workers to none
            it('should allow total=0', async () => {
                const response = await request('POST', '/v2/jobs/job-1/_workers', {
                    searchParams: { total: '0' }
                });

                expect(response.statusCode).toEqual(200);
                expect(setWorkers).toHaveBeenCalledExactlyOnceWith(exId, 0);
            });

            it.each([
                [{}, 'exactly one'],
                [{ add: '1', total: '3' }, 'exactly one'],
                [{ add: '0' }, 'add'],
                [{ add: 'nope' }, 'add'],
                [{ add: '' }, 'add'],
                [{ remove: 'two' }, 'remove'],
                [{ total: '1.5' }, 'total'],
                // unlike v1, where Number('') is 0, so an empty total scales to no workers
                [{ total: '' }, 'total'],
                [{ total: ' ' }, 'total'],
                [{ count: '2' }, 'Unrecognized key: "count"'],
            ])('should respond with a 400 for %j', async (searchParams, message) => {
                const response = await request('POST', '/v2/jobs/job-1/_workers', { searchParams });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toContain(message);
                expect(workerCalls()).toBeEmpty();
            });
        });

        describe('POST /v2/jobs/:jobId/_settings', () => {
            it('should set the log level', async () => {
                await request('POST', '/v2/jobs/job-1/_settings', {
                    searchParams: { log_level: 'debug' }
                });

                expect(setLogLevel).toHaveBeenCalledWith(exId, 'debug');
            });

            it.each<Record<string, string>>([{}, { log_level: 'loud' }])(
                'should respond with a 400 for %j',
                async (searchParams) => {
                    const response = await request('POST', '/v2/jobs/job-1/_settings', { searchParams });

                    expect(response.statusCode).toEqual(400);
                    expect(response.body.message).toContain('log_level');
                    expect(setLogLevel).not.toHaveBeenCalled();
                }
            );
        });

        describe('when the cluster is unavailable', () => {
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
                '/_stop',
                '/_stop?force=true',
                '/_workers?add=1',
                '/_workers?remove=1',
                '/_workers?total=1',
            ])('POST /v2/jobs/job-1%s should respond with a 503 and change nothing', async (path) => {
                const response = await request('POST', `/v2/jobs/job-1${path}`);

                expect(response.statusCode).toEqual(503);
                expect(response.body.message).toContain('k8s API unavailable: connect ECONNREFUSED');
                expect(stopExecution).not.toHaveBeenCalled();
                expect(workerCalls()).toBeEmpty();
            });

            it.each(['/_stop', '/_workers?add=1'])('POST /v2/jobs/job-1%s should respond with a 404 when the job has no executions', async (path) => {
                getLatestExecutionId.mockRejectedValue(
                    new TSError('No execution was found for job job-1', { statusCode: 404 })
                );

                const response = await request('POST', `/v2/jobs/job-1${path}`);

                expect(response.statusCode).toEqual(404);
                expect(response.body.message).toContain('No execution was found for job job-1');
            });

            // these message the execution controller, not the cluster backend
            it.each(['/_pause', '/_resume', '/_settings?log_level=debug'])('POST /v2/jobs/job-1%s should still work', async (path) => {
                const response = await request('POST', `/v2/jobs/job-1${path}`);

                expect(response.statusCode).toEqual(200);
            });
        });

        it('should search errors for the latest execution', async () => {
            const response = await request('GET', '/v2/jobs/job-1/errors');

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({ data: sliceErrors, pagination: pagination() });
            expect(storageSearch).toHaveBeenCalledWith({
                query: `state:error AND ex_id:"${exId}"`, from: 0, size: 100, sort: '_updated:desc',
                includeTotal: true,
            });
        });

        it('should return the controller stats for the latest execution', async () => {
            const response = await request('GET', '/v2/jobs/job-1/controller');

            expect(response.statusCode).toEqual(200);
            expect(getControllerStats).toHaveBeenCalledWith(exId);
        });

        describe('GET /v2/jobs/:jobId/tap', () => {
            it('should send the tap results as JSON with the default size', async () => {
                const response = await request('GET', '/v2/jobs/job-1/tap');

                expect(response.statusCode).toEqual(200);
                expect(response.headers['content-type']).toStartWith('application/json');
                expect(response.body).toEqual(tapResult);
                expect(getSliceTap).toHaveBeenCalledWith(exId, { size: 10 });
            });

            it.each(['all', '0'])('should tap every record for size=%j', async (size) => {
                const response = await request('GET', '/v2/jobs/job-1/tap', { searchParams: { size } });

                expect(response.statusCode).toEqual(200);
                expect(getSliceTap).toHaveBeenCalledWith(exId, { size: 0 });
            });

            it.each(['', '-1', 'some', '1.5'])('should respond with a 400 for size=%j', async (size) => {
                const response = await request('GET', '/v2/jobs/job-1/tap', { searchParams: { size } });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toContain('size');
                expect(getSliceTap).not.toHaveBeenCalled();
            });
        });
    });

    describe('POST /v2/jobs/:jobId/_recover', () => {
        const recoverJob = jest.fn<(...args: any[]) => Promise<any>>();
        const getExecutionContext = jest.fn<(...args: any[]) => Promise<any>>();
        const recoverExecution = jest.fn<(...args: any[]) => Promise<any>>();
        const assertJobCanRun = jest.fn<(...args: any[]) => Promise<void>>();
        const get = jest.fn<(...args: any[]) => Promise<any>>();
        const recoverFrom = { ex_id: 'ex-1', job_id: 'job-1' };

        beforeAll(() => {
            context.stores.jobsStorage.get = get;
            context.services.jobsService.recoverJob = recoverJob;
            context.services.jobsService.assertJobCanRun = assertJobCanRun;
            context.services.executionService.getExecutionContext = getExecutionContext;
            context.services.executionService.recoverExecution = recoverExecution;
        });

        beforeEach(() => {
            recoverJob.mockReset().mockResolvedValue(newExecution);
            get.mockReset().mockResolvedValue({ job_id: 'job-1' });
            assertJobCanRun.mockReset().mockResolvedValue(undefined);
            getExecutionContext.mockReset().mockResolvedValue(recoverFrom);
            recoverExecution.mockReset().mockResolvedValue(newExecution);
        });

        it('should recover the job with no cleanup type', async () => {
            const response = await request('POST', '/v2/jobs/job-1/_recover');

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual(newExecution);
            expect(recoverJob).toHaveBeenCalledWith('job-1', undefined);
        });

        it('should recover the job with a cleanup type', async () => {
            const response = await request('POST', '/v2/jobs/job-1/_recover', {
                searchParams: { cleanup_type: 'errors' }
            });

            expect(response.statusCode).toEqual(200);
            expect(recoverJob).toHaveBeenCalledWith('job-1', 'errors');
        });

        it('should recover a specific execution when ex_id is given', async () => {
            const response = await request('POST', '/v2/jobs/job-1/_recover', {
                searchParams: { ex_id: 'ex-1' }
            });

            expect(response.statusCode).toEqual(200);
            expect(assertJobCanRun).toHaveBeenCalledWith('job-1');
            expect(recoverExecution).toHaveBeenCalledWith(recoverFrom, undefined);
            expect(recoverJob).not.toHaveBeenCalled();
        });

        it('should respond with a 400 and not recover for an empty ex_id', async () => {
            const response = await request('POST', '/v2/jobs/job-1/_recover', {
                searchParams: { ex_id: '' }
            });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toContain('ex_id');
            expect(recoverExecution).not.toHaveBeenCalled();
            expect(recoverJob).not.toHaveBeenCalled();
        });

        it('should respond with a 409 and not recover when ex_id is given and the job can\'t run', async () => {
            assertJobCanRun.mockRejectedValue(new TSError(
                'Job job-1 is currently running, cannot have the same job concurrently running',
                { statusCode: 409 }
            ));

            const response = await request('POST', '/v2/jobs/job-1/_recover', {
                searchParams: { ex_id: 'ex-1' }
            });

            expect(response.statusCode).toEqual(409);
            expect(response.body.message).toContain('currently running');
            expect(recoverExecution).not.toHaveBeenCalled();
        });

        describe('when the cluster is unavailable', () => {
            const { assertAvailable } = context.services.clusterService;

            beforeEach(() => {
                context.services.clusterService.assertAvailable = () => {
                    throw clusterUnavailable();
                };
            });

            afterEach(() => {
                context.services.clusterService.assertAvailable = assertAvailable;
            });

            it.each(['', '?ex_id=ex-1'])('should respond with a 503 and not recover for _recover%s', async (query) => {
                const response = await request('POST', `/v2/jobs/job-1/_recover${query}`);

                expect(response.statusCode).toEqual(503);
                expect(response.body.message).toContain('k8s API unavailable: connect ECONNREFUSED');
                expect(assertJobCanRun).not.toHaveBeenCalled();
                expect(recoverJob).not.toHaveBeenCalled();
                expect(recoverExecution).not.toHaveBeenCalled();
            });

            it('should respond with a 404 when ex_id does not exist', async () => {
                getExecutionContext.mockRejectedValue(backendNotFound());

                const response = await request('POST', '/v2/jobs/job-1/_recover?ex_id=nope');

                expect(response.statusCode).toEqual(404);
                expect(response.body.message).toContain('Execution "nope" was not found');
            });
        });

        it('should pass through a 409 from recoverJob', async () => {
            recoverJob.mockRejectedValue(new TSError(
                'There are orphaned resources for job: job-1, exId: ex-0. Please wait for Kubernetes to clean up orphaned resources.',
                { statusCode: 409 }
            ));

            const response = await request('POST', '/v2/jobs/job-1/_recover');

            expect(response.statusCode).toEqual(409);
            expect(response.body.message).toContain('orphaned resources');
        });

        it('should respond with a 404 naming the job when it does not exist', async () => {
            get.mockRejectedValue(backendNotFound());
            recoverJob.mockRejectedValue(backendNotFound());

            const response = await request('POST', '/v2/jobs/nope/_recover');

            expect(response.statusCode).toEqual(404);
            expect(response.body.message).toContain('Job "nope" was not found');
            expect(get).toHaveBeenCalledWith('nope');
        });

        it('should respond with a 404 naming the execution when ex_id does not exist', async () => {
            getExecutionContext.mockRejectedValue(backendNotFound());

            const response = await request('POST', '/v2/jobs/job-1/_recover', {
                searchParams: { ex_id: 'nope' }
            });

            expect(response.statusCode).toEqual(404);
            expect(response.body.message).toContain('Execution "nope" was not found');
            expect(recoverExecution).not.toHaveBeenCalled();
        });

        it('should respond with a 400 when the execution belongs to another job', async () => {
            getExecutionContext.mockResolvedValue({ ex_id: 'ex-1', job_id: 'other-job' });

            const response = await request('POST', '/v2/jobs/job-1/_recover', {
                searchParams: { ex_id: 'ex-1' }
            });

            expect(response.statusCode).toEqual(400);
            expect(response.body).toMatchObject({
                message: 'Execution ex-1 does not belong to job job-1'
            });
            expect(recoverExecution).not.toHaveBeenCalled();
        });

        it.each(['', 'nope'])('should respond with a 400 for cleanup_type=%j', async (cleanupType) => {
            const response = await request('POST', '/v2/jobs/job-1/_recover', {
                searchParams: { cleanup_type: cleanupType }
            });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toContain('cleanup_type');
            expect(recoverJob).not.toHaveBeenCalled();
        });

        it('should reject the v1 cleanup alias', async () => {
            const response = await request('POST', '/v2/jobs/job-1/_recover', {
                searchParams: { cleanup: 'errors' }
            });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toContain('Unrecognized key: "cleanup"');
            expect(recoverJob).not.toHaveBeenCalled();
        });
    });
});
