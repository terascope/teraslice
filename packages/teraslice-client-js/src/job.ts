import util from 'node:util';
import autoBind from 'auto-bind';
import {
    pDelay, isString, toString,
    TSError, toHumanTime
} from '@terascope/core-utils';
import { Teraslice } from '@terascope/types';
import {
    ApiQuery, QueryInput, ApiResponse, ApiVersion, ClientConfig, RequestOptions
} from './interfaces.js';
import Client from './client.js';

/*
 * This is basically a wrapper around the job_id that acts as a proxy
 * to the server. It looks like an object but does not store the job
 * state internally. Any access to the state currently goes to the server.
 * Depending on how usage of this API develops we may want to reconsider this.
 */

function _deprecateSlicerName<F extends (...args: any[]) => any>(fn: F): F {
    const msg = 'api endpoints with /slicers are being deprecated in favor of the semantically correct term of /controllers';
    return util.deprecate(fn, msg);
}

export default class Job<V extends ApiVersion = 'v1'> extends Client<V> {
    private readonly _jobId: string;

    constructor(config: ClientConfig<V>, jobId: string) {
        super(config);
        if (!jobId || !isString(jobId)) {
            throw new TSError('Job requires jobId to be a string', {
                statusCode: 400
            });
        }
        this._jobId = jobId;
        this.slicer = _deprecateSlicerName(this.slicer);
        autoBind(this);
    }

    id(): string {
        return this._jobId;
    }

    async slicer(requestOptions: RequestOptions = {}): Promise<ApiResponse<V, 'controllers'>> {
        // TODO: Teraslice v4 deletes /v1, remove slicer() in favor of controller()
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        if (this.isV2) return this.controller(requestOptions);
        return this.get(`/jobs/${this._jobId}/slicer`, requestOptions);
    }

    async controller(requestOptions: RequestOptions = {}): Promise<ApiResponse<V, 'controllers'>> {
        return this.get(`/jobs/${this._jobId}/controller`, requestOptions);
    }

    async start(
        query?: ApiQuery<V, 'jobAction'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'newExecution'>> {
        const options = this.makeOptions(query, searchOptions);
        return this.post(`/jobs/${this._jobId}/_start`, null, options);
    }

    async stop(
        query?: ApiQuery<V, 'stop'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'stopped'>> {
        const options = this.makeOptions(query, searchOptions);
        return this.post(`/jobs/${this._jobId}/_stop`, null, options);
    }

    async pause(
        query?: ApiQuery<V, 'jobAction'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'paused'>> {
        const options = this.makeOptions(query, searchOptions);
        return this.post(`/jobs/${this._jobId}/_pause`, null, options);
    }

    async resume(
        query?: ApiQuery<V, 'jobAction'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'resumed'>> {
        const options = this.makeOptions(query, searchOptions);
        return this.post(`/jobs/${this._jobId}/_resume`, null, options);
    }

    async recover(
        query: Teraslice.Api.V1.RecoverQuery = {},
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'newExecution'>> {
        // TODO: Teraslice v4 deletes /v1, send cleanup_type only
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        const params = this.isV2 ? { cleanup_type: query.cleanup } : query;
        const options = this.makeOptions(params, searchOptions);
        return this.post(`/jobs/${this._jobId}/_recover`, null, options);
    }

    async update(
        jobSpec: Teraslice.JobConfig | Teraslice.Api.V2.JobConfigBody
    ): Promise<ApiResponse<V, 'updatedJob'>> {
        return this.put(`/jobs/${this._jobId}`, jobSpec);
    }

    async updatePartial(
        jobSpec: Partial<Teraslice.JobConfig>
    ): Promise<ApiResponse<V, 'updatedJob'>> {
        const current = await this.config();
        // A stored job holds only what was submitted (no defaults), so this
        // isn't a full JobConfig, but it is a valid PUT body
        const body: Teraslice.Api.V2.JobConfigBody = Object.assign({}, current, jobSpec);
        return this.update(body);
    }

    async deleteJob(): Promise<ApiResponse<V, 'deletedJob'>> {
        return this.delete(`/jobs/${this._jobId}`);
    }

    async execution(requestOptions: RequestOptions = {}): Promise<ApiResponse<V, 'execution'>> {
        return this.get(`/jobs/${this._jobId}/ex`, requestOptions);
    }

    /** The id of the job's latest execution */
    async exId(requestOptions: RequestOptions = {}): Promise<string> {
        const { ex_id: exId } = await this.get(`/jobs/${this._jobId}/ex`, requestOptions);
        return exId;
    }

    async status(requestOptions: RequestOptions = {}): Promise<Teraslice.ExecutionStatus> {
        const { _status: status } = await this.get(`/jobs/${this._jobId}/ex`, requestOptions);
        return status;
    }

    async waitForStatus(
        target: Teraslice.ExecutionStatus[] | Teraslice.ExecutionStatus,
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
        let exId: string;

        const checkStatus = async (): Promise<Teraslice.ExecutionStatus> => {
            let result;
            try {
                const ex = await this.get<Teraslice.ExecutionConfig>(`/jobs/${this._jobId}/ex`, options);
                if (exId && ex.ex_id !== exId) {
                    console.warn(`[WARNING] the execution ${ex.ex_id} has changed from ${exId}`);
                }
                exId = ex.ex_id;
                result = ex._status;
            } catch (err) {
                if (/(timeout|timedout)/i.test(toString(err))) {
                    await pDelay(intervalMs);
                    return checkStatus();
                }
                throw err;
            }

            if (result === target || (Array.isArray(target) && target.includes(result))) {
                return result;
            }

            // These are terminal states for a job so if we're not explicitly
            // watching for these then we need to stop waiting as the job
            // status won't change further.
            if (result in terminal) {
                throw new TSError(
                    `Job cannot reach the target status, "${target}", because it is in the terminal state, "${result}"`,
                    { context: { lastStatus: result } }
                );
            }

            const elapsed = Date.now() - startTime;
            if (timeoutMs > 0 && elapsed >= timeoutMs) {
                throw new TSError(
                    `Job status failed to change from status "${result}" to "${target}" within ${toHumanTime(timeoutMs)}`,
                    { context: { lastStatus: result } }
                );
            }

            await pDelay(intervalMs);
            return checkStatus();
        };

        return checkStatus();
    }

    /**
     * Get the job. With `query.ex`, the latest execution is added as `ex`,
     * limited to the listed fields (comma-separated; empty for every field).
     */
    async config(
        query: QueryInput<Teraslice.Api.V2.GetJobQuery> = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V2.JobWithExecution> {
        return this.get(`/jobs/${this._jobId}`, this.makeOptions(query, searchOptions));
    }

    async errors(
        query?: ApiQuery<V, 'jobErrors'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'errors'>> {
        return this.getList(`/jobs/${this._jobId}/errors`, this.makeOptions(query, searchOptions));
    }

    /**
     * Returns one page of the current execution's slice errors plus
     * `pagination` metadata. To fetch the next page, repeat the same query
     * with `from` advanced by `size`; continue while `pagination.has_more`
     * is true. /v2 only.
     */
    async errorsPage(
        query: QueryInput<Teraslice.Api.V2.GetJobErrorsQuery> = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V2.SliceErrorPage> {
        return this.getPage(`/jobs/${this._jobId}/errors`, this.makeOptions(query, searchOptions));
    }

    async tap(
        query?: ApiQuery<V, 'tap'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'tap'>> {
        return this.get(`/jobs/${this._jobId}/tap`, this.makeOptions(query, searchOptions));
    }

    async workers(requestOptions: RequestOptions = {}): Promise<ApiResponse<V, 'workers'>> {
        const state: ApiResponse<V, 'clusterState'> = await this.get('/cluster/state', requestOptions);
        return filterProcesses(state, this._jobId, 'worker') as ApiResponse<V, 'workers'>;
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

        const response = await this.post(`/jobs/${this._jobId}/_workers`, null, options);
        // for backwards compatability
        if (typeof response === 'string') {
            try {
                return this.parse(response);
            } catch (err) {
                // do nothing
            }
        }

        return response;
    }
}

function filterProcesses<T>(
    state: Teraslice.ClusterState | Teraslice.Api.V2.ClusterState,
    jobId: string,
    type: Teraslice.Assignment
) {
    const results: T[] = [];

    for (const [, node] of Object.entries(state)) {
        // TODO: fix this
        node.active.forEach((child: any) => {
            if (child.job_id) {
                const { assignment, job_id: procJobId } = child;
                if ((assignment && assignment === type) && (procJobId && procJobId === jobId)) {
                    const jobProcess = Object.assign({}, child, { node_id: node.node_id });
                    results.push(jobProcess);
                }
            }
        });
    }

    return results;
}
