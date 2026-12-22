import {
    TSError, getFullErrorStack, get,
    logError, withoutNil, isEmpty,
    multiFieldSort, isString, flatten,
    includes, cloneDeep, Logger,
    Queue
} from '@terascope/core-utils';
import type { RecoveryCleanupType } from '@terascope/job-components';
import { ClusterMaster } from '@terascope/teraslice-messaging';
import {
    ExecutionConfig, JobConfig, NodeState, SliceTapRequest, Teraslice
} from '@terascope/types';
import type { ExecutionStorage, StateStorage } from '../../storage/index.js';
import type {
    ClusterMasterContext, ControllerStats, SerializedSliceTapResults
} from '../../../interfaces.js';
import { makeLogger } from '../../workers/helpers/terafoundation.js';
import type { ClusterServiceType } from './cluster/index.js';
import { SliceTapOptions, StopExecutionOptions } from './interfaces.js';
import { HTTP_RESPONSE_MARGIN } from '../../utils/api-utils.js';
import { POST_SHUTDOWN_BUFFER } from '../../workers/helpers/worker-shutdown.js';

const MIN_SLICE_TAP_TIMEOUT = 30 * 1000;

/**
 * New execution result
 * @typedef NewExecutionResult
 * @property {string} job_id
 * @property {string} ex_id
 */

/*
 Execution Life Cycle for _status
 pending -> scheduling -> running -> [ paused -> running ] -> [ stopped | completed ]
 Exceptions
 rejected - when a execution is rejected prior to scheduling
 failed - when there is an error while the execution is running
 aborted - when a execution was running at the point when the cluster shuts down
 */

export class ExecutionService {
    logger: Logger;
    pendingExecutionQueue = new Queue<ExecutionConfig>();
    isNative: boolean;
    context: ClusterMasterContext;
    clusterMasterServer: ClusterMaster.Server;
    executionStorage!: ExecutionStorage;
    stateStorage!: StateStorage;
    clusterService!: ClusterServiceType;
    allocateInterval!: NodeJS.Timeout | undefined;
    reapInterval!: NodeJS.Timeout | undefined;

    constructor(
        context: ClusterMasterContext,
        { clusterMasterServer }: { clusterMasterServer: ClusterMaster.Server }
    ) {
        this.context = context;
        this.logger = makeLogger(context, 'execution_service');
        this.isNative = context.sysconfig.teraslice.cluster_manager_type === 'native';
        this.clusterMasterServer = clusterMasterServer;
    }

    async initialize() {
        const { executionStorage, stateStorage } = this.context.stores;

        if (executionStorage == null || stateStorage == null) {
            throw new Error('Missing required stores');
        }

        const { clusterService } = this.context.services;

        if (clusterService == null) {
            throw new Error('Missing required services');
        }

        this.executionStorage = executionStorage;
        this.stateStorage = stateStorage;
        this.clusterService = clusterService;

        this.logger.info('execution service is initializing...');

        // listen for an execution finished events
        // TODO: look closer at the types of the callback
        this.clusterMasterServer.onExecutionFinished(this._finishExecution.bind(this) as any);

        // lets call this before calling it
        // in the background
        await this.reapExecutions();

        const pending = await executionStorage.search({
            query: '_status:pending', size: 10000, sort: '_created:asc'
        });
        for (const execution of pending) {
            this.logger.info(`enqueuing ${execution._status} execution: ${execution.ex_id}`);
            this.enqueue(execution);
        }

        const queueSize = this.pendingExecutionQueue.size();

        if (queueSize > 0) {
            this.logger.info(`execution queue initialization complete, ${this.pendingExecutionQueue.size()} pending executions have been enqueued`);
        } else {
            this.logger.debug('execution queue initialization complete');
        }
        const executionAllocator = this._executionAllocator().bind(this);

        this.allocateInterval = setInterval(executionAllocator, 1000);
        this.reapInterval = setInterval(
            this.reapExecutions.bind(this),
            this.context.sysconfig.teraslice.shutdown_timeout
        );
    }

    enqueue(ex: ExecutionConfig) {
        const size = this.pendingExecutionQueue.size();
        this.logger.debug(ex, `enqueueing execution to be processed (queue size ${size})`);
        this.pendingExecutionQueue.enqueue(cloneDeep(ex));
    }

    getClusterAnalytics() {
        return this.clusterMasterServer.getClusterAnalytics();
    }

    /**
     * Stage the deadlines for a slice tap so each messaging layer of the chain
     * expires one network_latency_buffer before the one outside it, leaving that
     * buffer for its response to travel back up the chain. The cluster master
     * expires HTTP_RESPONSE_MARGIN before api_response_timeout, since its
     * response to the HTTP request doesn't cross the messenger.
     *
     * When api_response_timeout is too short, the tap timeout is raised to
     * a minimum rather than failing every tap. The layers inside the cluster
     * master stay in order, but the HTTP request may close before the tap
     * responds.
     */
    private _sliceTapDeadlines(): {
        sendTimeout: number;
        request: Omit<SliceTapRequest, 'size'>;
    } {
        const {
            api_response_timeout: apiTimeout,
            network_latency_buffer: latencyBuffer
        } = this.context.sysconfig.teraslice;

        // Messenger.send() waits timeout + latencyBuffer before giving up, so
        // convert each deadline into the send timeout that expires at that deadline
        const toSendTimeout = (deadline: number) => deadline - latencyBuffer;

        // work outward from the tap so each layer gives up one buffer after
        // the layer below it, even when the tap timeout is raised to the minimum
        const tapTimeout = Math.max(
            apiTimeout - (latencyBuffer * 2) - HTTP_RESPONSE_MARGIN,
            MIN_SLICE_TAP_TIMEOUT
        );
        const executionControllerDeadline = tapTimeout + latencyBuffer;
        const clusterMasterDeadline = executionControllerDeadline + latencyBuffer;

        if (clusterMasterDeadline > apiTimeout - HTTP_RESPONSE_MARGIN) {
            this.logger.warn(`api_response_timeout (${apiTimeout}ms) is too short for a ${tapTimeout}ms slice tap, the request may close before the tap responds`);
        }

        return {
            sendTimeout: toSendTimeout(clusterMasterDeadline),
            request: {
                sendTimeout: toSendTimeout(executionControllerDeadline),
                tapTimeout
            }
        };
    }

    /**
     * Tap a slice from an execution. Resolves with the JSON response
     * body (a serialized SliceTapResults) so the records the worker
     * serialized are never parsed by the cluster master.
     */
    async getSliceTap(exId: string, options: SliceTapOptions): Promise<Buffer> {
        const { size } = options;
        const { sendTimeout, request } = this._sliceTapDeadlines();
        const execution = await this.executionStorage.getActiveExecution(exId);

        this._assertExecutionStatus(execution, ['running', 'failing', 'paused', 'recovering'], 'tapped');

        function formatResponse(msg: any) {
            if (!msg) {
                throw new Error(`Slice tap for execution ${exId} cannot be completed, teraslice is shutting down`);
            }

            const { workerId, sliceId, records } = msg.payload as SerializedSliceTapResults;
            // remove closing angle bracket
            const head = JSON.stringify({ workerId, sliceId }).slice(0, -1);

            return Buffer.concat([
                Buffer.from(`${head},"records":`),
                records,
                Buffer.from('}')
            ]);
        }

        return this.clusterMasterServer
            .sendSliceTapRequest(exId, { size, ...request }, sendTimeout)
            .then(formatResponse)
            .catch((err: unknown) => {
                const message = err instanceof Error ? err.message : String(err);
                if (message.includes('No client found by that id')) {
                    // Differentiate between exc and worker offline by whether
                    // the error is wrapped in a "Message Response Failure"
                    const client = message.startsWith('No client found by that id')
                        ? 'Execution Controller'
                        : 'Selected Worker';
                    throw new TSError(`${client} client for ex "${exId}" went offline, please try again`, {
                        statusCode: 503
                    });
                }
                throw err;
            });
    }

    async waitForExecutionStatus(exId: string, _status?: string) {
        const status = _status || 'stopped';

        return new Promise((resolve) => {
            const checkCluster = async () => {
                const state = this.clusterService.getClusterState();
                const dict = Object.create(null);

                Object.values(state).forEach(
                    (node: NodeState) => node.active.forEach((worker: any) => {
                        if (worker.ex_id) {
                            dict[worker.ex_id] = true;
                        }
                    })
                );

                // if found, do not resolve
                if (dict[exId]) {
                    setTimeout(checkCluster, 3000);
                    return;
                }

                try {
                    await this.executionStorage.verifyStatusUpdate(exId, status);
                    await this.executionStorage.setStatus(exId, status);
                } catch (err) {
                    logError(this.logger, err, `failure setting execution, ${exId}, to ${status}`);
                } finally {
                    resolve(true);
                }
            };

            checkCluster();
        });
    }

    async shutdown() {
        this.logger.info('shutting down');

        clearInterval(this.allocateInterval);
        clearInterval(this.reapInterval);
        this.allocateInterval = undefined;
        this.reapInterval = undefined;

        // only the native clustering backend terminates living executions
        // on shutdown, so skip the ES search for the others
        if (!this.isNative) return;

        const query = this.executionStorage.getLivingStatuses().map((str) => `_status:${str}`)
            .join(' OR ');
        const executions = await this.executionStorage.search({ query });

        await Promise.all(executions.map(async (execution) => {
            this.logger.warn(`marking execution ex_id: ${execution.ex_id}, job_id: ${execution.job_id} as terminated`);
            const exId = execution.ex_id;
            const { hostname } = this.context.sysconfig.teraslice;

            // need to exclude sending a stop to cluster master host, the shutdown event
            // has already been propagated this can cause a condition of it waiting for
            // stop to return but it already has which pauses this service shutdown
            await this.stopExecution(exId, { excludeNode: hostname });
            await this.waitForExecutionStatus(exId, 'terminated');
        }));
    }

    findAllWorkers(): Teraslice.Api.V2.ExecutionNodeWorker[] {
        return flatten(Object.values(this.clusterService.getClusterState())
            .filter((node: NodeState) => node.state === 'connected')
            .map((node: NodeState) => {
                const workers = node.active.filter(Boolean);

                return workers.map((worker: any) => {
                    worker.node_id = node.node_id;
                    worker.hostname = node.hostname;
                    return worker;
                });
            }))
            .filter(Boolean);
    }

    async addWorkers(exId: string, workerNum: number) {
        return this.executionStorage.getActiveExecution(exId)
            .then((execution) => this.clusterService.addWorkers(execution, workerNum));
    }

    async setWorkers(exId: string, workerNum: number) {
        return this.executionStorage.getActiveExecution(exId)
            .then((execution) => this.clusterService.setWorkers(execution, workerNum));
    }

    async removeWorkers(exId: string, workerNum: number) {
        return this.executionStorage.getActiveExecution(exId)
            .then((execution) => this.clusterService.removeWorkers(execution.ex_id, workerNum));
    }

    /**
     * Check if the execution is in a terminal status
     *
     * @param {import('@terascope/job-components').ExecutionConfig} execution
     * @returns {boolean}
    */
    isExecutionTerminal(execution: ExecutionConfig) {
        const terminalList = this.executionStorage.getTerminalStatuses();
        return terminalList.find((tStat) => tStat === execution._status) != null;
    }

    // safely stop the execution without setting the ex status to stopping or stopped
    private async _finishExecution(exId: string, err?: Error) {
        if (err) {
            const error = new TSError(err, {
                reason: `terminal error for execution: ${exId}, shutting down execution`,
                context: {
                    ex_id: exId,
                }
            });
            this.logger.error(error);
        }

        const execution = await this.getExecutionContext(exId);

        if (!execution) {
            throw new Error(`Execution: ${exId} was not found to finish execution`);
        }

        const status = execution._status;

        if (['stopping', 'stopped'].includes(status)) {
            this.logger.debug(`execution ${exId} is already stopping which means there is no need to stop the execution`);
            return;
        }

        const runningStatuses = this.executionStorage.getRunningStatuses();

        if (runningStatuses.includes(status)) {
            // This should never happen. If we get here with a running status
            // something has gone wrong. Mark execution as failed before shutdown.
            this.logger.warn(`Cluster_master is changing status of execution ${exId} from ${status} to failed`);
            await this.executionStorage.setStatus(
                exId,
                'failed',
                this.executionStorage.executionMetaData(null, getFullErrorStack(err))
            );
        }

        this.logger.debug(`execution ${exId} finished, shutting down execution`);

        try {
            await this.clusterService.stopExecution(exId);
        } catch (stopErr) {
            const stopError = new TSError(stopErr, {
                reason: 'error finishing the execution',
                context: {
                    ex_id: exId,
                }
            });
            logError(this.logger, stopError);
        }
    }

    async stopExecution(exId: string, options: StopExecutionOptions) {
        const execution = await this.getExecutionContext(exId);

        if (!execution) {
            throw new Error(`Execution: ${exId} was not found`);
        }

        const isTerminal = this.isExecutionTerminal(execution);

        if (!options.force) {
            if (isTerminal) {
                this.logger.info(`execution ${exId} is in terminal status "${execution._status}", it cannot be stopped`);
                return;
            }

            if (execution._status === 'stopping') {
                this.logger.info('execution is already stopping...');
                // we are kicking this off in the background, not part of the promise chain
                this.waitForExecutionStatus(exId);
                return;
            }

            this.logger.debug(`stopping execution ${exId}...`, withoutNil(options));
            await this.executionStorage.setStatus(exId, 'stopping');
        } else {
            this.logger.info(`force stopping execution ${exId}...`, withoutNil(options));
        }

        // TODO: Handle a failure here better. https://github.com/terascope/teraslice/issues/4635
        try {
            await this.clusterService.stopExecution(exId, options);
        } catch (err) {
            if (this.isNative || options.force) throw err;
            // another stop without force returns early on the "stopping" status
            throw new TSError(err, {
                reason: `Execution ${exId} was left in "stopping" and its k8s resources may still be running, `
                    + 'stop it again with force=true'
            });
        }
        // we are kicking this off in the background, not part of the promise chain
        this.waitForExecutionStatus(exId);
    }

    async setLogLevel(exId: string, level: string) {
        const valid = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];
        if (!level || !valid.includes(level)) {
            throw new TSError(`Invalid log level "${level}", must be one of: ${valid.join(', ')}`, {
                statusCode: 400
            });
        }

        const execution = await this.executionStorage.getActiveExecution(exId);

        if (!this.clusterMasterServer.isClientReady(execution.ex_id)) {
            throw new TSError(`Execution ${exId} is not available`, { statusCode: 404 });
        }

        await this.clusterMasterServer.sendExecutionLogLevel(exId, level);

        return { exId, level };
    }

    /**
     * Throws a 409 unless the execution is currently in one of the allowed
     * statuses. Any other status would be overwritten while the execution
     * controller is acting on it (e.g. "stopping").
    */
    private _assertExecutionStatus(
        execution: ExecutionConfig,
        allowed: readonly ('running' | 'failing' | 'paused' | 'recovering')[],
        action: 'paused' | 'resumed' | 'tapped'
    ) {
        if (!(allowed as readonly string[]).includes(execution._status)) {
            const allowedStr = allowed.map((s) => `"${s}"`).join(' or ');
            throw new TSError(
                `Execution ${execution.ex_id} is "${execution._status}", it can only be ${action} when ${allowedStr}`,
                { statusCode: 409 }
            );
        }
    }

    async pauseExecution(exId: string) {
        const status = 'paused';
        const execution = await this.executionStorage.getActiveExecution(exId);

        this._assertExecutionStatus(execution, ['running', 'failing'], 'paused');

        if (!this.clusterMasterServer.isClientReady(execution.ex_id)) {
            throw new Error(`Execution ${execution.ex_id} is not available to pause`);
        }

        await this.clusterMasterServer.sendExecutionPause(exId);
        await this.executionStorage.setStatus(exId, status);

        return { status } as const;
    }

    async resumeExecution(exId: string) {
        const status = 'running';
        const execution = await this.executionStorage.getActiveExecution(exId);

        this._assertExecutionStatus(execution, ['paused'], 'resumed');

        if (!this.clusterMasterServer.isClientReady(execution.ex_id)) {
            throw new Error(`Execution ${execution.ex_id} is not available to resume`);
        }

        await this.clusterMasterServer.sendExecutionResume(execution.ex_id);
        await this.executionStorage.setStatus(execution.ex_id, status);

        return { status } as const;
    }

    async getControllerStats(exId?: string): Promise<ControllerStats[]> {
        // if no exId is provided it returns all running executions
        const specificId = exId ?? false;
        const exIds = await this.getRunningExecutions(exId);

        const clients = this.clusterMasterServer.onlineClients.filter(({ clientId }) => {
            if (specificId && clientId === specificId) return true;
            return includes(exIds, clientId);
        });

        function formatResponse(msg: any) {
            const payload = get(msg, 'payload', {});
            const identifiers = {
                ex_id: payload.ex_id,
                job_id: payload.job_id,
                name: payload.name
            };

            return Object.assign(identifiers, payload.stats);
        }

        if (isEmpty(clients)) {
            if (specificId) {
                throw new TSError(`Could not find active controller for ex_id: ${specificId}`, {
                    statusCode: 404
                });
            }
            return [];
        }

        const promises = clients.map((client) => {
            const { clientId } = client;
            return this.clusterMasterServer
                .sendExecutionAnalyticsRequest(clientId)
                .then(formatResponse);
        });

        const results = await Promise.all(promises);
        return multiFieldSort(results, ['name', 'started']).reverse() as ControllerStats[];
    }

    /**
     * Create a new execution context
     *
     * @param {string|import('@terascope/job-components').JobConfigParams} job
     * @return {Promise<NewExecutionResult>}
    */
    async createExecutionContext(job: JobConfig) {
        const ex = await this.executionStorage.create(job);
        this.enqueue(ex);
        return { job_id: ex.job_id, ex_id: ex.ex_id };
    }

    async getExecutionContext(exId: string): Promise<ExecutionConfig> {
        try {
            return await this.executionStorage.get(exId);
        } catch (err) {
            logError(this.logger, err, `error getting execution context for ex: ${exId}`);
            throw err;
        }
    }

    async softDeleteExecutionContext(exId: string): Promise<ExecutionConfig> {
        const exIds = await this.getRunningExecutions(exId);
        if (exIds.length > 0) {
            throw new TSError(`Execution ${exId} is currently running, cannot delete a running execution.`, {
                statusCode: 409
            });
        }
        return this.executionStorage.softDelete(exId);
    }

    async getRunningExecutions(exId: string | undefined) {
        let query = this.executionStorage.getRunningStatuses().map((state) => ` _status:${state} `)
            .join('OR');

        if (exId) {
            query = `ex_id:"${exId}" AND (${query.trim()})`;
        }

        const exs = await this.executionStorage.search({ query, sort: '_created:desc' });
        return exs.map((ex) => ex.ex_id);
    }

    /**
     * Recover the execution
     *
     * @param {string|import('@terascope/job-components').ExecutionConfig} exIdOrEx
     * @param {import('@terascope/job-components').RecoveryCleanupType} [cleanupType]
     * @return {Promise<NewExecutionResult>}
    */
    async recoverExecution(
        exIdOrEx: string | ExecutionConfig,
        cleanupType?: RecoveryCleanupType
    ) {
        const recoverFromEx = isString(exIdOrEx)
            ? await this.getExecutionContext(exIdOrEx)
            : cloneDeep(exIdOrEx) as ExecutionConfig;

        if (!recoverFromEx) {
            throw new Error(`Could not find execution: ${exIdOrEx} to recover from`);
        }

        const ex = await this.executionStorage.createRecoveredExecution(recoverFromEx, cleanupType);
        this.enqueue(ex);
        return { job_id: ex.job_id, ex_id: ex.ex_id };
    }

    private _executionAllocator() {
        let allocatingExecution = false;

        const allocator = async () => {
            const canAllocate = !allocatingExecution
                && this.pendingExecutionQueue.size() > 0
                && this.clusterService.readyForAllocation();
            if (!canAllocate) return;

            allocatingExecution = true;
            let execution = this.pendingExecutionQueue.dequeue() as ExecutionConfig;

            this.logger.info(`Scheduling execution: ${execution.ex_id}`);

            try {
                execution = await this.executionStorage.setStatus(execution.ex_id, 'scheduling');
                execution = await this.clusterService.allocateSlicer(execution);

                execution = await this.executionStorage.setStatus(execution.ex_id, 'initializing', {
                    slicer_port: execution.slicer_port,
                    slicer_hostname: execution.slicer_hostname
                });

                try {
                    await this.clusterService.allocateWorkers(execution, execution.workers);
                } catch (err) {
                    throw new TSError(err, {
                        reason: `Failure to allocateWorkers ${execution.ex_id}`
                    });
                }
            } catch (err) {
                const msg = `Failed to provision execution ${execution.ex_id}`;
                const error = new TSError(err, {
                    reason: msg
                });
                this.logger.warn(error, msg);

                try {
                    await this.executionStorage.setStatus(
                        execution.ex_id,
                        'failed',
                        this.executionStorage.executionMetaData(null, getFullErrorStack(error))
                    );
                } catch (failedErr) {
                    logError(this.logger, new TSError(failedErr, {
                        reason: `Failure to set execution ${execution.ex_id} status to failed after provision failed`
                    }));
                }

                const clusteringType = this.context.sysconfig.teraslice.cluster_manager_type;
                if (clusteringType === 'kubernetesV2'
                ) {
                    // Since this condition is only hit in cases where the pods
                    // are never scheduled, all this call to stopExecution
                    // accomplishes is to delete the k8s resources, which is
                    // probably just the k8s job for the execution controller.
                    // Calling delete on the worker deployment that doesn't
                    // exist is OK.
                    this.logger.warn(`Calling stopExecution on execution: ${execution.ex_id} to clean up k8s resources.`);
                    try {
                        await this.clusterService.stopExecution(execution.ex_id);
                    } catch (stopErr) {
                        // nothing awaits the allocator, so an error thrown here
                        // would be an unhandled rejection and exit the process
                        logError(this.logger, new TSError(stopErr, {
                            reason: `Failed to clean up k8s resources for execution ${execution.ex_id}, some may still exist`
                        }));
                    }
                }
            } finally {
                allocatingExecution = false;
                allocator();
            }
        };

        return allocator;
    }

    async reapExecutions() {
        // make sure to capture the error avoid throwing an
        // unhandled rejection
        try {
            // sometimes in development an execution gets stuck in stopping
            // status since the process gets force killed in before it
            // can be updated to stopped.
            const stopping = await this.executionStorage.search({ query: '_status:stopping' });

            for (const execution of stopping) {
                const updatedAt = new Date(execution._updated).getTime();
                const timeout = this.context.sysconfig.teraslice.shutdown_timeout
                    + POST_SHUTDOWN_BUFFER;
                const updatedWithTimeout = updatedAt + timeout;
                // Since we don't want to break executions that actually are "stopping"
                // we need to verify that the job has exceeded the shutdown timeout
                if (Date.now() > updatedWithTimeout) {
                    this.logger.info(`stopping stuck executing ${execution._status} execution: ${execution.ex_id}`);
                    await this.executionStorage.setStatus(execution.ex_id, 'stopped');
                }
            }
        } catch (err) {
            this.logger.error(err, 'failure reaping executions');
        }
    }

    async listExIdsForJobId(jobId: string) {
        return this.clusterService.listExIdsForJobId(jobId);
    }
}
