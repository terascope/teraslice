import 'jest-extended';
import { jest } from '@jest/globals';
import { TSError } from '@terascope/core-utils';
import { TestContext } from '@terascope/job-components';
import { ExecutionService } from '../../src/lib/cluster/services/execution.js';

describe('ExecutionService', () => {
    describe('getSliceTap', () => {
        const tapResults = {
            workerId: 'some-worker',
            sliceId: 'some-slice',
            records: [[{ id: 1, name: 'quote " and \\ backslash' }], []]
        };

        function setup(apiTimeout: number, latencyBuffer: number, currentStatus = 'running') {
            const context = new TestContext('execution-service') as any;
            context.sysconfig.teraslice.api_response_timeout = apiTimeout;
            context.sysconfig.teraslice.network_latency_buffer = latencyBuffer;

            const sendSliceTapRequest = jest.fn<(...args: any[]) => Promise<any>>()
                .mockResolvedValue({
                    payload: {
                        workerId: tapResults.workerId,
                        sliceId: tapResults.sliceId,
                        records: Buffer.from(JSON.stringify(tapResults.records))
                    }
                });

            const service = new ExecutionService(context, {
                clusterMasterServer: { sendSliceTapRequest } as any
            });
            service.executionStorage = {
                getActiveExecution: async (exId: string) => ({
                    ex_id: exId, _status: currentStatus
                })
            } as any;
            const warn = jest.spyOn(service.logger, 'warn').mockImplementation(() => {});

            return { service, sendSliceTapRequest, warn };
        }

        it.each([
            // api timeout, master send, exc send, tap
            [5 * 60_000, 284_000, 269_000, 269_000],
            [10 * 60_000, 584_000, 569_000, 569_000],
        ])('should stage the messaging deadlines one buffer apart when api_response_timeout is %dms', async (
            apiTimeout, cmSendTimeout, ecSendTimeout, tapTimeout
        ) => {
            const { service, sendSliceTapRequest, warn } = setup(apiTimeout, 15_000);

            const body = await service.getSliceTap('some-ex-id', { size: 10 });

            expect(JSON.parse(body.toString())).toEqual(tapResults);
            expect(sendSliceTapRequest).toHaveBeenCalledWith(
                'some-ex-id',
                { size: 10, sendTimeout: ecSendTimeout, tapTimeout },
                cmSendTimeout
            );
            expect(warn).not.toHaveBeenCalled();
        });

        it('should raise the tap timeout to the minimum and warn when api_response_timeout is too short', async () => {
            const { service, sendSliceTapRequest, warn } = setup(60_000, 15_000);

            await service.getSliceTap('some-ex-id', { size: 10 });

            // the layers stay one buffer apart once messenger adds the buffer to each send:
            // the tap ends at 30s, the execution controller gives up at 45s
            // and the cluster master at 60s
            expect(sendSliceTapRequest).toHaveBeenCalledWith(
                'some-ex-id',
                { size: 10, sendTimeout: 30_000, tapTimeout: 30_000 },
                45_000
            );
            expect(warn).toHaveBeenCalledOnce();
        });

        it('should keep the deadlines one buffer apart when network_latency_buffer is larger than the minimum', async () => {
            const { service, sendSliceTapRequest, warn } = setup(60_000, 45_000);

            await service.getSliceTap('some-ex-id', { size: 10 });

            // the tap ends at 30s, the execution controller gives up at 75s
            // and the cluster master at 120s
            expect(sendSliceTapRequest).toHaveBeenCalledWith(
                'some-ex-id',
                { size: 10, sendTimeout: 30_000, tapTimeout: 30_000 },
                75_000
            );
            expect(warn).toHaveBeenCalledOnce();
        });

        it('should throw when the cluster master is shutting down', async () => {
            const { service, sendSliceTapRequest } = setup(5 * 60_000, 15_000);
            sendSliceTapRequest.mockResolvedValue(null);

            await expect(service.getSliceTap('some-ex-id', { size: 10 }))
                .rejects.toThrow('teraslice is shutting down');
        });

        it('should reject with a 503 when the execution controller is offline', async () => {
            const { service, sendSliceTapRequest } = setup(5 * 60_000, 15_000);
            sendSliceTapRequest.mockRejectedValue(
                new Error('No client found by that id "some-ex-id"')
            );

            await expect(service.getSliceTap('some-ex-id', { size: 10 })).rejects.toMatchObject({
                statusCode: 503,
                message: 'Execution Controller client for ex "some-ex-id" went offline, please try again'
            });
        });

        it('should reject with a 503 when the selected worker is offline', async () => {
            const { service, sendSliceTapRequest } = setup(5 * 60_000, 15_000);
            sendSliceTapRequest.mockRejectedValue(new Error(
                'execution:slice:tap Message Response Failure: Error: No client found by that id "some-host__1"'
            ));

            await expect(service.getSliceTap('some-ex-id', { size: 10 })).rejects.toMatchObject({
                statusCode: 503,
                message: 'Selected Worker client for ex "some-ex-id" went offline, please try again'
            });
        });

        it('should pass through other tap errors unchanged', async () => {
            const { service, sendSliceTapRequest } = setup(5 * 60_000, 15_000);
            const err = new Error('execution:slice:tap Message Response Failure: boom');
            sendSliceTapRequest.mockRejectedValue(err);

            await expect(service.getSliceTap('some-ex-id', { size: 10 })).rejects.toBe(err);
        });

        it.each(['failing', 'paused', 'recovering'])('should tap a "%s" execution', async (current) => {
            const { service, sendSliceTapRequest } = setup(5 * 60_000, 15_000, current);

            const body = await service.getSliceTap('some-ex-id', { size: 10 });

            expect(JSON.parse(body.toString())).toEqual(tapResults);
            expect(sendSliceTapRequest).toHaveBeenCalledOnce();
        });

        it.each(['stopping', 'initializing', 'scheduling'])(
            'should reject tapping a "%s" execution with a 409',
            async (current) => {
                const { service, sendSliceTapRequest } = setup(5 * 60_000, 15_000, current);

                await expect(service.getSliceTap('some-ex-id', { size: 10 })).rejects.toMatchObject({
                    statusCode: 409,
                    message: `Execution some-ex-id is "${current}", it can only be tapped when "running" or "failing" or "paused" or "recovering"`
                });
                expect(sendSliceTapRequest).not.toHaveBeenCalled();
            }
        );
    });

    describe('pauseExecution / resumeExecution', () => {
        function setup(currentStatus: string) {
            const context = new TestContext('execution-service') as any;
            const sendExecutionPause = jest.fn<(...args: any[]) => Promise<any>>()
                .mockResolvedValue(undefined);
            const sendExecutionResume = jest.fn<(...args: any[]) => Promise<any>>()
                .mockResolvedValue(undefined);
            const setStatus = jest.fn<(...args: any[]) => Promise<any>>()
                .mockResolvedValue(undefined);

            const service = new ExecutionService(context, {
                clusterMasterServer: {
                    isClientReady: () => true,
                    sendExecutionPause,
                    sendExecutionResume
                } as any
            });
            service.executionStorage = {
                getActiveExecution: async (exId: string) => ({
                    ex_id: exId, _status: currentStatus
                }),
                setStatus
            } as any;

            return { service, sendExecutionPause, sendExecutionResume, setStatus };
        }

        it.each(['running', 'failing'])('should pause a "%s" execution', async (current) => {
            const { service, sendExecutionPause, setStatus } = setup(current);

            await expect(service.pauseExecution('ex-1')).resolves.toEqual({ status: 'paused' });
            expect(sendExecutionPause).toHaveBeenCalledWith('ex-1');
            expect(setStatus).toHaveBeenCalledWith('ex-1', 'paused');
        });

        it('should resume a paused execution', async () => {
            const { service, sendExecutionResume, setStatus } = setup('paused');

            await expect(service.resumeExecution('ex-1')).resolves.toEqual({ status: 'running' });
            expect(sendExecutionResume).toHaveBeenCalledWith('ex-1');
            expect(setStatus).toHaveBeenCalledWith('ex-1', 'running');
        });

        it.each(['paused', 'stopping', 'initializing', 'scheduling', 'recovering'])(
            'should reject pausing a "%s" execution with a 409',
            async (current) => {
                const { service, sendExecutionPause, setStatus } = setup(current);

                await expect(service.pauseExecution('ex-1')).rejects.toMatchObject({
                    statusCode: 409,
                    message: `Execution ex-1 is "${current}", it can only be paused when "running" or "failing"`
                });
                expect(sendExecutionPause).not.toHaveBeenCalled();
                expect(setStatus).not.toHaveBeenCalled();
            }
        );

        it.each(['running', 'stopping', 'failing', 'initializing', 'scheduling', 'recovering'])(
            'should reject resuming a "%s" execution with a 409',
            async (current) => {
                const { service, sendExecutionResume, setStatus } = setup(current);

                await expect(service.resumeExecution('ex-1')).rejects.toMatchObject({
                    statusCode: 409,
                    message: `Execution ex-1 is "${current}", it can only be resumed when "paused"`
                });
                expect(sendExecutionResume).not.toHaveBeenCalled();
                expect(setStatus).not.toHaveBeenCalled();
            }
        );
    });

    describe('stopExecution', () => {
        const unavailable = new TSError(
            'k8s API unavailable: connect ECONNREFUSED 10.96.0.1:443',
            { statusCode: 503 }
        );

        function setup(currentStatus: string, available: boolean) {
            const context = new TestContext('execution-service') as any;
            const setStatus = jest.fn<(...args: any[]) => Promise<any>>()
                .mockResolvedValue(undefined);
            const assertAvailable = jest.fn<() => void>(() => {
                if (!available) throw unavailable;
            });
            const stopExecution = jest.fn<(...args: any[]) => Promise<any>>(async () => {
                // the backend runs the same guard before any k8s call
                assertAvailable();
            });

            const service = new ExecutionService(context, {
                clusterMasterServer: {} as any
            });
            service.executionStorage = {
                get: async (exId: string) => ({ ex_id: exId, _status: currentStatus }),
                getTerminalStatuses: () => ['completed', 'stopped', 'rejected', 'failed', 'terminated'],
                setStatus
            } as any;
            service.clusterService = { assertAvailable, stopExecution } as any;
            const waitForExecutionStatus = jest.spyOn(service, 'waitForExecutionStatus')
                .mockResolvedValue(true);

            return {
                service, setStatus, assertAvailable, stopExecution, waitForExecutionStatus
            };
        }

        it('should set "stopping" and stop the execution when the cluster is available', async () => {
            const { service, setStatus, stopExecution, waitForExecutionStatus } = setup('running', true);

            await service.stopExecution('ex-1', { force: false });

            expect(setStatus).toHaveBeenCalledWith('ex-1', 'stopping');
            expect(stopExecution).toHaveBeenCalledWith('ex-1', { force: false });
            expect(waitForExecutionStatus).toHaveBeenCalledWith('ex-1');
        });

        it.each(['running', 'failing', 'paused'])(
            'should reject with a 503 and leave a "%s" execution unchanged when the cluster is unavailable',
            async (current) => {
                const {
                    service, setStatus, stopExecution, waitForExecutionStatus
                } = setup(current, false);

                await expect(service.stopExecution('ex-1', { force: false })).rejects.toMatchObject({
                    statusCode: 503,
                    message: 'k8s API unavailable: connect ECONNREFUSED 10.96.0.1:443'
                });
                expect(setStatus).not.toHaveBeenCalled();
                expect(stopExecution).not.toHaveBeenCalled();
                expect(waitForExecutionStatus).not.toHaveBeenCalled();
            }
        );

        it('should still no-op on a terminal execution when the cluster is unavailable', async () => {
            const { service, setStatus, stopExecution } = setup('stopped', false);

            await expect(service.stopExecution('ex-1', { force: false })).resolves.toBeUndefined();
            expect(setStatus).not.toHaveBeenCalled();
            expect(stopExecution).not.toHaveBeenCalled();
        });

        it('should reject a forced stop with a 503 without changing the status when the cluster is unavailable', async () => {
            const { service, setStatus, waitForExecutionStatus } = setup('running', false);

            await expect(service.stopExecution('ex-1', { force: true })).rejects.toMatchObject({
                statusCode: 503
            });
            expect(setStatus).not.toHaveBeenCalled();
            expect(waitForExecutionStatus).not.toHaveBeenCalled();
        });
    });

    describe('execution allocator', () => {
        function setup() {
            const context = new TestContext('execution-service') as any;
            let ready = false;
            const setStatus = jest.fn<(...args: any[]) => Promise<any>>(
                async (exId: string, status: string) => ({ ex_id: exId, _status: status })
            );
            const allocateSlicer = jest.fn<(...args: any[]) => Promise<any>>(
                async (ex: any) => ({ ...ex, slicer_port: 45680, slicer_hostname: 'ex-1-host' })
            );
            const allocateWorkers = jest.fn<(...args: any[]) => Promise<any>>()
                .mockResolvedValue(undefined);

            const service = new ExecutionService(context, {
                clusterMasterServer: {} as any
            });
            service.executionStorage = { setStatus } as any;
            service.clusterService = {
                readyForAllocation: () => ready,
                allocateSlicer,
                allocateWorkers
            } as any;
            jest.spyOn(service.logger, 'info').mockImplementation(() => {});

            const allocator = (service as any)._executionAllocator() as () => Promise<void>;
            const setReady = (value: boolean) => {
                ready = value;
            };

            return {
                service, allocator, setReady, setStatus, allocateSlicer, allocateWorkers
            };
        }

        it('should hold pending executions while the cluster is not ready, then schedule them once it is', async () => {
            const {
                service, allocator, setReady, setStatus, allocateSlicer, allocateWorkers
            } = setup();
            service.enqueue({ ex_id: 'ex-1' } as any);

            // several allocator ticks while the k8s API is down
            await allocator();
            await allocator();

            expect(service.pendingExecutionQueue.size()).toBe(1);
            expect(setStatus).not.toHaveBeenCalled();
            expect(allocateSlicer).not.toHaveBeenCalled();

            setReady(true);
            await allocator();

            expect(service.pendingExecutionQueue.size()).toBe(0);
            expect(setStatus).toHaveBeenCalledWith('ex-1', 'scheduling');
            expect(allocateSlicer).toHaveBeenCalledOnce();
            expect(allocateWorkers).toHaveBeenCalledOnce();
            expect(setStatus).toHaveBeenCalledWith('ex-1', 'initializing', expect.anything());
            expect(setStatus).not.toHaveBeenCalledWith('ex-1', 'failed', expect.anything());
        });
    });
});
