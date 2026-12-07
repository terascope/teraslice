import { TSError } from '@terascope/core-utils';
import { Teraslice } from '@terascope/types';
import autoBind from 'auto-bind';
import Client from './client.js';
import Job from './job.js';
import {
    ApiQuery, QueryInput, ApiResponse, ApiVersion, RequestOptions, ClientConfig
} from './interfaces.js';

export default class Jobs<V extends ApiVersion = 'v1'> extends Client<V> {
    constructor(config: ClientConfig<V> = {}) {
        super(config);
        autoBind(this);
    }

    async submit(jobSpec: Teraslice.JobConfigParams, shouldNotStart?: boolean): Promise<Job<V>> {
        if (!jobSpec) {
            throw new TSError('Submit requires a jobSpec', {
                statusCode: 400
            });
        }

        const job: Teraslice.Api.V1.ApiJobCreateResponse = await this.post('/jobs', jobSpec, {
            searchParams: { start: !shouldNotStart }
        });

        return this.wrap(job.job_id);
    }

    // TODO: Teraslice v4 this exists to avoid a breaking change to submit() which returns just
    // the Job. This is only used by teraslice-cli. In Teraslice v4, submit() should
    // be updated to return warnings and this method removed.
    // See https://github.com/terascope/teraslice/issues/4501
    async submitWithWarnings(
        jobSpec: Teraslice.JobConfigParams,
        shouldNotStart?: boolean
    ): Promise<{ job: Job<V>; warnings: Teraslice.JobWarning[] }> {
        if (!jobSpec) {
            throw new TSError('Submit requires a jobSpec', {
                statusCode: 400
            });
        }

        const response: Teraslice.Api.V1.ApiJobCreateResponse = await this.post('/jobs', jobSpec, {
            searchParams: { start: !shouldNotStart }
        });

        return {
            job: this.wrap(response.job_id),
            warnings: response.warnings ?? []
        };
    }

    async list(
        query?: ApiQuery<V, 'jobList'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'jobList'>> {
        return this.getList('/jobs', this.makeOptions(query, searchOptions));
    }

    /**
     * Returns one page of jobs plus `pagination` metadata. To fetch the
     * next page, repeat the same query with `from` advanced by `size`;
     * continue while `pagination.has_more` is true. /v2 only.
     */
    async listPage(
        query: QueryInput<Teraslice.Api.V2.GetJobsQuery> = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V2.JobWithExecutionPage> {
        return this.getPage('/jobs', this.makeOptions(query, searchOptions));
    }

    /**
     * Wraps the job_id with convenience functions for accessing
     * the state on the server.
    */
    wrap(jobId: string): Job<V> {
        return new Job<V>(this._config, jobId);
    }
}
