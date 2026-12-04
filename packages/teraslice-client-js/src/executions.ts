import {
    isString, isPlainObject, TSError, unset
} from '@terascope/core-utils';
import { Teraslice } from '@terascope/types';
import autoBind from 'auto-bind';
import Client from './client.js';
import Ex from './ex.js';
import {
    ApiQuery, QueryInput, ApiResponse, ApiVersion, ClientConfig, RequestOptions
} from './interfaces.js';

type ListOptions = undefined | ApiQuery<ApiVersion, 'executionList'>;

export default class Executions<V extends ApiVersion = 'v1'> extends Client<V> {
    constructor(config: ClientConfig<V> = {}) {
        super(config);
        autoBind(this);
    }

    /**
     * Similar to jobs.submit but returns an instance of Ex not a Job
    */
    async submit(jobSpec: Teraslice.JobConfigParams, shouldNotStart?: boolean): Promise<Ex<V>> {
        if (!jobSpec) {
            throw new TSError('Submit requires a jobSpec', {
                statusCode: 400
            });
        }
        const job: Teraslice.Api.V1.ApiJobCreateResponse = await this.post('/jobs', jobSpec, {
            searchParams: { start: !shouldNotStart }
        });
        // support older version of teraslice
        if (!job.ex_id) {
            const { ex_id: exId } = await this.get(`/jobs/${job.job_id}/ex`);
            return this.wrap(exId);
        }

        return this.wrap(job.ex_id);
    }

    async list(
        options?: ApiQuery<V, 'executionList'>
    ): Promise<ApiResponse<V, 'executionList'>> {
        const query = _parseListOptions(options);
        return this.getList('/ex', { searchParams: query } as RequestOptions);
    }

    async errors(
        exId?: ApiQuery<V, 'executionErrorsTarget'>,
        opts?: ApiQuery<V, 'exErrors'>
    ): Promise<ApiResponse<V, 'errors'>> {
        const options: Record<string, any> = {};
        if (isString(exId)) {
            if (isPlainObject(opts)) {
                options.searchParams = opts;
            }

            return this.getList(`/ex/${exId}/errors`, options as RequestOptions);
        }

        // TODO: Teraslice v4 deletes /v1, make exId required
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        if (this.isV2) {
            throw new TSError('/v2 requires an exId to get execution errors', {
                statusCode: 400
            });
        }

        if (isPlainObject(exId)) {
            options.searchParams = exId;
        }

        return this.get('/ex/errors', options as RequestOptions);
    }

    /**
     * Returns one page of executions plus `pagination` metadata. To fetch
     * the next page, repeat the same query with `from` advanced by `size`;
     * continue while `pagination.has_more` is true. /v2 only.
     */
    async listPage(
        query: QueryInput<Teraslice.Api.V2.GetExecutionsQuery> = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V2.ExecutionRecordPage> {
        return this.getPage('/ex', this.makeOptions(query, searchOptions));
    }

    /** One page of an execution's slice errors, like `listPage()`. /v2 only. */
    async errorsPage(
        exId: string,
        query: QueryInput<Teraslice.Api.V2.GetExecutionErrorsQuery> = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V2.SliceErrorPage> {
        return this.getPage(`/ex/${exId}/errors`, this.makeOptions(query, searchOptions));
    }

    /**
     * Wraps the execution id with convenience functions for accessing
     * the state on the server.
    */
    wrap(exId: string): Ex<V> {
        return new Ex<V>(this._config, exId);
    }
}

function _parseListOptions(options: ListOptions): Record<string, any> {
    // support legacy
    if (!options) return {};
    if (isString(options)) {
        if (options === '*') return {};
        return { status: options };
    }
    if (options.status === '*') unset(options, 'status');
    return options;
}
