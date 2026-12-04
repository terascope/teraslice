import {
    isString, TSError, toString,
    pDelay, toHumanTime
} from '@terascope/core-utils';
import { Teraslice } from '@terascope/types';
import autoBind from 'auto-bind';
import Client from './client.js';
import {
    ApiQuery, QueryInput, ApiResponse, ApiVersion, ClientConfig, RequestOptions
} from './interfaces.js';

export default class Ex<V extends ApiVersion = 'v1'> extends Client<V> {
    private readonly _exId: string;

    constructor(config: ClientConfig<V>, exId: string) {
        validateExId(exId);

        super(config);
        autoBind(this);

        this._exId = exId;
    }

    id(): string {
        return this._exId;
    }

    /**
     * /v2 only allows actions on a job's current execution,
     * so the action goes through the job instead of the execution
     */
    // TODO: Teraslice v4 deletes /v1, remove the /ex return
    // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
    private async _actionPath(): Promise<string> {
        if (!this.isV2) return `/ex/${this._exId}`;

        const { job_id: jobId } = await this.config();
        const { ex_id: currentExId } = await this.get(`/jobs/${jobId}/ex`);

        if (currentExId !== this._exId) {
            throw new TSError(`/v2 only supports actions on the current execution of a job, ${this._exId} is not the current execution of job ${jobId}`, {
                statusCode: 400
            });
        }
        return `/jobs/${jobId}`;
    }

    async stop(
        query?: ApiQuery<V, 'stop'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'stopped'>> {
        const options = this.makeOptions(query, searchOptions);
        return this.post(`${await this._actionPath()}/_stop`, null, options);
    }

    async pause(
        query?: ApiQuery<V, 'jobAction'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'paused'>> {
        const options = this.makeOptions(query, searchOptions);
        return this.post(`${await this._actionPath()}/_pause`, null, options);
    }

    async resume(
        query?: ApiQuery<V, 'jobAction'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'resumed'>> {
        const options = this.makeOptions(query, searchOptions);
        return this.post(`${await this._actionPath()}/_resume`, null, options);
    }

    async recover(
        query: Teraslice.Api.V1.RecoverQuery = {},
        searchOptions: RequestOptions = {}
    ): Promise<Ex<V>> {
        let result: ApiResponse<V, 'newExecution'>;

        // TODO: Teraslice v4 deletes /v1, keep only the v2 branch
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        if (this.isV2) {
            const { job_id: jobId } = await this.config();
            const options = this.makeOptions({
                cleanup_type: query.cleanup,
                ex_id: this._exId
            }, searchOptions);
            result = await this.post(`/jobs/${jobId}/_recover`, null, options);
        } else {
            const options = this.makeOptions(query, searchOptions);
            result = await this.post(`/ex/${this._exId}/_recover`, null, options);
        }

        // support older version of teraslice
        if (!result.ex_id) {
            const { ex_id: exId } = await this.get(`/jobs/${result.job_id}/ex`);
            return new Ex<V>(this._config, exId);
        }

        return new Ex<V>(this._config, result.ex_id);
    }

    async status(requestOptions?: RequestOptions): Promise<Teraslice.ExecutionStatus> {
        const { _status: status } = await this.config(requestOptions);
        return status;
    }

    async slicer(requestOptions: RequestOptions = {}): Promise<ApiResponse<V, 'controllers'>> {
        // TODO: Teraslice v4 deletes /v1, remove slicer() and use controller()
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        if (this.isV2) return this.controller(requestOptions);
        return this.get(`/ex/${this._exId}/slicer`, requestOptions);
    }

    async controller(requestOptions: RequestOptions = {}): Promise<ApiResponse<V, 'controllers'>> {
        return this.get(`${await this._actionPath()}/controller`, requestOptions);
    }

    async tap(
        query?: ApiQuery<V, 'tap'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'tap'>> {
        return this.get(`${await this._actionPath()}/tap`, this.makeOptions(query, searchOptions));
    }

    async config(requestOptions: RequestOptions = {}): Promise<ApiResponse<V, 'execution'>> {
        return this.get(`/ex/${this._exId}`, requestOptions);
    }

    async workers(requestOptions: RequestOptions = {}): Promise<ApiResponse<V, 'workers'>> {
        const state: ApiResponse<V, 'clusterState'> = await this.get('/cluster/state', requestOptions);
        return filterProcesses(state, this._exId, 'worker') as ApiResponse<V, 'workers'>;
    }

    async errors(options?: ApiQuery<V, 'exErrors'>): Promise<ApiResponse<V, 'errors'>> {
        return this.getList(`/ex/${this._exId}/errors`, {
            searchParams: options,
        });
    }

    /**
     * Returns one page of slice errors plus `pagination` metadata. To fetch
     * the next page, repeat the same query with `from` advanced by `size`;
     * continue while `pagination.has_more` is true. /v2 only.
     */
    async errorsPage(
        query: QueryInput<Teraslice.Api.V2.GetExecutionErrorsQuery> = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V2.SliceErrorPage> {
        return this.getPage(`/ex/${this._exId}/errors`, this.makeOptions(query, searchOptions));
    }

    async changeWorkers(
        action: Teraslice.Api.V1.ChangeWorkerQueryParams,
        workerNum: number,
        requestOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'changeWorkers'>> {
        if (action == null || workerNum == null) {
            throw new TSError('Change workers requires action and count', {
                statusCode: 400
            });
        }
        if (!['add', 'remove', 'total'].includes(action)) {
            throw new TSError('Change workers requires action to be one of add, remove, or total', {
                statusCode: 400
            });
        }

        const query = { [action]: workerNum };
        requestOptions.responseType = 'text';
        const options = this.makeOptions(query, requestOptions);

        const response = await this.post(`${await this._actionPath()}/_workers`, null, options);
        // for backwards compatibility
        if (typeof response === 'string') {
            try {
                return this.parse(response);
            } catch (err) {
                // do nothing
            }
        }

        return response;
    }

    async waitForStatus(
        target: Teraslice.ExecutionStatus,
        intervalMs = 1000,
        timeoutMs = 0,
        requestOptions: RequestOptions = {}
    ): Promise<Teraslice.ExecutionStatus> {
        const terminal = {
            [Teraslice.ExecutionStatusEnum.terminated]: true,
            [Teraslice.ExecutionStatusEnum.failed]: true,
            [Teraslice.ExecutionStatusEnum.rejected]: true,
            [Teraslice.ExecutionStatusEnum.completed]: true,
            [Teraslice.ExecutionStatusEnum.stopped]: true,
        };

        const startTime = Date.now();
        const options = Object.assign({}, {
            responseType: 'json',
            timeout: {
                request: intervalMs < 1000 ? 1000 : intervalMs
            },
        }, requestOptions);

        const checkStatus = async (): Promise<Teraslice.ExecutionStatus> => {
            let result;
            try {
                result = await this.status(options);
            } catch (err) {
                if (/(timeout|timedout)/i.test(toString(err))) {
                    await pDelay(intervalMs);
                    return checkStatus();
                }
                throw err;
            }

            if (result === target) {
                return result;
            }

            // These are terminal states for a job so if we're not explicitly
            // watching for these then we need to stop waiting as the job
            // status won't change further.
            if (result in terminal) {
                throw new TSError(
                    `Execution cannot reach the target status, "${target}", because it is in the terminal state, "${result}"`,
                    { context: { lastStatus: result } }
                );
            }

            const elapsed = Date.now() - startTime;
            if (timeoutMs > 0 && elapsed >= timeoutMs) {
                throw new TSError(
                    `Execution status failed to change from status "${result}" to "${target}" within ${toHumanTime(timeoutMs)}`,
                    { context: { lastStatus: result } }
                );
            }

            await pDelay(intervalMs);
            return checkStatus();
        };

        return checkStatus();
    }
}

function validateExId(exId?: string) {
    if (!exId) {
        throw new TSError('Ex requires exId', {
            statusCode: 400
        });
    }
    if (!isString(exId)) {
        throw new TSError('Ex requires exId to be a string', {
            statusCode: 400
        });
    }
}

function filterProcesses<T>(
    state: Teraslice.ClusterState | Teraslice.Api.V2.ClusterState,
    exId: string,
    type: Teraslice.Assignment
) {
    const results: T[] = [];

    for (const node of Object.values(state)) {
        // TODO: fixme
        node.active.forEach((child: any) => {
            const { assignment, ex_id: procExId } = child;
            if ((assignment && assignment === type) && (procExId && procExId === exId)) {
                const jobProcess = Object.assign({}, child, { node_id: node.node_id });
                results.push(jobProcess as any);
            }
        });
    }

    return results;
}
