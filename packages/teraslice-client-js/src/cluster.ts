import { startsWith } from '@terascope/core-utils';
import { Teraslice } from '@terascope/types';
import util from 'node:util';
import autoBind from 'auto-bind';
import Client from './client.js';
import { pages } from './pages.js';
import { RequestOptions, TxtQuery } from './interfaces.js';

function _deprecateSlicerName(fn: () => Promise<Teraslice.Api.V1.ExecutionList>) {
    const msg = 'api endpoints with /slicers are being deprecated in favor of the semantically correct term of /controllers';
    return util.deprecate(fn, msg);
}

/** The /v1 text tables; `assets` also matches `assets/<name>[/<version>]` */
const v1TxtTypes = ['assets', 'slicers', 'controllers', 'ex', 'jobs', 'nodes', 'workers'];

/** The text tables on /v2. `assets/<name>[/<version>]` is accepted too */
const v2TxtTypes = ['assets', 'controllers', 'ex', 'jobs', 'nodes', 'workers'];

export default class Cluster extends Client {
    constructor(config: Record<string, any>) {
        super(config);
        this.slicers = _deprecateSlicerName(this.slicers);
        autoBind(this);
    }

    async info(): Promise<Teraslice.Api.V1.ApiRootResponse> {
        const response = await this.get('/');
        // v2 nests the cluster info in the root document's meta
        return this.isV2 ? (response?.meta?.cluster ?? response) : response;
    }

    async state(): Promise<Teraslice.ClusterState> {
        return this.get('/cluster/state');
    }

    async stats(): Promise<Teraslice.Api.V1.ClusterStats> {
        return this.get('/cluster/stats');
    }

    async slicers(): Promise<Teraslice.Api.V1.ExecutionList> {
        // TODO: Teraslice v4 deletes /v1, remove slicers() in favor of controllers()
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        // This endpoint does not exist in /v2, so will throw a 405 Method Not Allowed error
        return this.get('/cluster/slicers');
    }

    /**
     * Every controller. On /v2 this fetches every page of
     * `controllersPage()` and joins them, so it matches v1's full list.
     */
    async controllers(): Promise<Teraslice.Api.V1.ExecutionList> {
        if (!this.isV2) return this.get('/cluster/controllers');

        const controllers: Teraslice.Api.V2.ControllerStatsPage['data'] = [];
        for await (const page of pages(this.controllersPage)) {
            controllers.push(...page.data);
        }
        return controllers as unknown as Teraslice.Api.V1.ExecutionList;
    }

    /**
     * Returns one page of controllers plus `pagination` metadata. To fetch
     * the next page, repeat the same query with `from` advanced by `size`;
     * continue while `pagination.has_more` is true. /v2 only.
     */
    async controllersPage(
        query: Teraslice.Api.V2.GetClusterControllersQuery = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V2.ControllerStatsPage> {
        return this.getPage('/cluster/controllers', this.makeOptions(query, searchOptions));
    }

    async connectors(
        query: Teraslice.Api.V1.ConnectorQueryOptions = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V1.ConnectorListResponse> {
        const options = { ...searchOptions, searchParams: query as Record<string, any> };
        return this.get('/cluster/connectors', options);
    }

    async jobSchema(
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V1.JobSchemaResponse> {
        return this.get('/cluster/job-schema', searchOptions);
    }

    /**
     * A list as a plain-text table. `type` is the list: `jobs`, `ex`,
     * `workers`, `nodes`, `controllers`, `slicers` or `assets` (or
     * `assets/<name>[/<version>]`). On /v2, `slicers` gets `controllers`, the
     * same table, and every table is paged.
     */
    async txt(type: string, query: TxtQuery = {}): Promise<string> {
        // TODO: Teraslice v4 deletes /v1, remove slicers
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        const name = this.isV2 && type === 'slicers' ? 'controllers' : type;
        const validTypes = this.isV2 ? v2TxtTypes : v1TxtTypes;
        const isValid = this.isV2
            ? validTypes.includes(name) || name.startsWith('assets/')
            : validTypes.some((validType) => startsWith(name, validType));
        if (!isValid) {
            const error = new Error(`"${type}" is not a valid type. Must be one of ${JSON.stringify(validTypes)}`);
            return Promise.reject(error);
        }

        return this.get(`/txt/${name}`, {
            responseType: 'text',
            searchParams: query as Record<string, any>,
        });
    }
}
