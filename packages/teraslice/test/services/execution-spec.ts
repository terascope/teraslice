import 'jest-extended';
import { jest } from '@jest/globals';
import { TestContext } from '@terascope/job-components';
import { ExecutionService } from '../../src/lib/cluster/services/execution.js';

describe('ExecutionService', () => {
    describe('stopExecution', () => {
        const k8sError = new Error('Request k8s.list of jobs failed: connect ECONNREFUSED');

        function setup(clusterType: string) {
            const context = new TestContext('execution-service') as any;
            context.sysconfig.teraslice.cluster_manager_type = clusterType;

            const service = new ExecutionService(context, { clusterMasterServer: {} as any });
            const setStatus = jest.fn<(...args: any[]) => Promise<any>>();
            service.executionStorage = {
                get: async (exId: string) => ({ ex_id: exId, _status: 'running' }),
                getTerminalStatuses: () => ['completed', 'stopped'],
                setStatus
            } as any;
            service.clusterService = {
                stopExecution: async () => {
                    throw k8sError;
                }
            } as any;

            return { service, setStatus };
        }

        it('should say to force stop when a kubernetesV2 stop fails', async () => {
            const { service, setStatus } = setup('kubernetesV2');

            const promise = service.stopExecution('ex-1', {});

            await expect(promise).rejects.toThrow('stop it again with force=true');
            await expect(promise).rejects.toThrow(k8sError.message);
            await expect(promise).rejects.toMatchObject({ statusCode: 500 });
            expect(setStatus).toHaveBeenCalledWith('ex-1', 'stopping');
        });

        it.each([
            ['a forced kubernetesV2 stop', 'kubernetesV2', { force: true }],
            ['a native stop', 'native', {}],
        ])('should not change the error of %s', async (_name, clusterType, options) => {
            const { service } = setup(clusterType);

            await expect(service.stopExecution('ex-1', options)).rejects.toBe(k8sError);
        });

        it.each(['kubernetesV2', 'native'])('should stop a %s execution once', async (clusterType) => {
            const { service } = setup(clusterType);
            const stopExecution = jest.fn<(...args: any[]) => Promise<any>>()
                .mockResolvedValue(undefined);
            service.clusterService = { stopExecution } as any;
            const waitSpy = jest.spyOn(service, 'waitForExecutionStatus').mockResolvedValue(true);

            await service.stopExecution('ex-1', {});

            expect(stopExecution).toHaveBeenCalledTimes(1);
            expect(waitSpy).toHaveBeenCalledWith('ex-1');
        });
    });

    describe('execution allocator', () => {
        it('should log both errors when a failed allocation can not be saved', async () => {
            const context = new TestContext('execution-service') as any;
            const service = new ExecutionService(context, { clusterMasterServer: {} as any });
            service.executionStorage = {
                setStatus: async (exId: string, status: string) => {
                    if (status === 'failed') throw new Error('storage failed');
                    return { ex_id: exId };
                },
                executionMetaData: () => ({})
            } as any;
            service.clusterService = {
                readyForAllocation: () => true,
                allocateSlicer: async () => {
                    throw new Error('allocate failed');
                },
                stopExecution: async () => {}
            } as any;
            const warnSpy = jest.spyOn(service.logger, 'warn').mockImplementation(() => {});
            const errorSpy = jest.spyOn(service.logger, 'error').mockImplementation(() => {});
            service.enqueue({ ex_id: 'ex-1' } as any);

            await (service as any)._executionAllocator()();

            expect(warnSpy).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.stringContaining('allocate failed') }),
                'Failed to provision execution ex-1'
            );
            expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
                message: expect.stringContaining('storage failed')
            }));
        });

        it('should not reject when cleaning up a failed allocation also fails', async () => {
            const context = new TestContext('execution-service') as any;
            context.sysconfig.teraslice.cluster_manager_type = 'kubernetesV2';

            const service = new ExecutionService(context, { clusterMasterServer: {} as any });
            const setStatus = jest.fn<(...args: any[]) => Promise<any>>()
                .mockImplementation(async (exId) => ({ ex_id: exId }));
            const allocateSlicer = jest.fn<(...args: any[]) => Promise<any>>()
                .mockRejectedValue(new Error('allocate failed'));
            const stopExecution = jest.fn<(...args: any[]) => Promise<any>>()
                .mockRejectedValue(new Error('cleanup failed'));
            service.executionStorage = {
                setStatus,
                executionMetaData: (_stats: any, errMsg: string) => ({ _failureReason: errMsg })
            } as any;
            service.clusterService = {
                readyForAllocation: () => true, allocateSlicer, stopExecution
            } as any;
            const errorSpy = jest.spyOn(service.logger, 'error').mockImplementation(() => {});
            service.enqueue({ ex_id: 'ex-1' } as any);

            // an unhandled rejection here would exit the cluster master
            const allocator = (service as any)._executionAllocator();
            await expect(allocator()).resolves.toBeUndefined();

            expect(stopExecution).toHaveBeenCalledWith('ex-1');
            expect(setStatus).toHaveBeenCalledWith('ex-1', 'failed', {
                _failureReason: expect.stringContaining('allocate failed')
            });
            expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
                message: expect.stringContaining('cleanup failed')
            }));

            // the allocator can still process the next execution
            service.enqueue({ ex_id: 'ex-2' } as any);
            await allocator();
            expect(allocateSlicer).toHaveBeenCalledTimes(2);
        });
    });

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
});
