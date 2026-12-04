import { OptionsInit } from 'got';
import type { Teraslice } from '@terascope/types';

export type ApiVersion = 'v1' | 'v2';

/**
 * `V` is inferred from `apiVersion`, so a client made with `apiVersion: 'v2'`
 * returns the v2 response types. Without `apiVersion` it is `v1`, the
 * default. When `apiVersion` is only known at runtime, `V` is
 * `'v1' | 'v2'` and methods return either version's type.
 */
export interface ClientConfig<V extends ApiVersion = ApiVersion> {
    host?: string;
    baseUrl?: string;
    /** `v1` or `v2`, a leading slash is allowed. Defaults to `v1` */
    apiVersion?: V | `/${V}`;
    timeout?: number;
}

/** What a method returns, for each API version. Keyed by `ApiResponse`. */
export interface ApiResponses {
    v1: {
        info: Teraslice.Api.V1.ApiRootResponse;
        clusterState: Teraslice.ClusterState;
        clusterStats: Teraslice.Api.V1.ClusterStats;
        connectors: Teraslice.Api.V1.ConnectorListResponse;
        jobSchema: Teraslice.Api.V1.JobSchemaResponse;
        controllers: Teraslice.Api.V1.ExecutionList;
        newExecution: Teraslice.Api.V1.ApiJobCreateResponse;
        stopped: Teraslice.Api.V1.ApiStoppedResponse;
        paused: Teraslice.Api.V1.ApiPausedResponse;
        resumed: Teraslice.Api.V1.ApiResumeResponse;
        changeWorkers: Teraslice.Api.V1.ChangeWorkerResponse | string;
        updatedJob: Teraslice.Api.V1.ApiJobUpdateResponse;
        deletedJob: Teraslice.JobConfig;
        jobList: Teraslice.JobConfig[];
        execution: Teraslice.ExecutionConfig;
        executionList: Teraslice.ExecutionConfig[];
        errors: Teraslice.ErrorRecord[];
        tap: Teraslice.SliceTapResults;
        workers: Teraslice.WorkerNode[];
        assetList: Teraslice.AssetRecord[];
        assetId: Teraslice.AssetIDResponse;
    };
    v2: {
        info: Teraslice.Api.V2.ClusterInfo;
        clusterState: Teraslice.Api.V2.ClusterState;
        clusterStats: Teraslice.Api.V2.ClusterStats;
        connectors: Teraslice.Api.V2.ConnectorListResponse;
        jobSchema: Teraslice.Api.V2.JobSchemaResponse;
        controllers: Teraslice.Api.V2.ControllerStatsList;
        newExecution: Teraslice.Api.V2.NewExecution;
        stopped: Teraslice.Api.V2.StopJobResult;
        paused: Teraslice.Api.V2.PauseJobResult;
        resumed: Teraslice.Api.V2.ResumeJobResult;
        changeWorkers: Teraslice.Api.V2.ChangeJobWorkersResult | string;
        updatedJob: Teraslice.Api.V2.UpdatedJob;
        deletedJob: Teraslice.Api.V2.JobRecord;
        jobList: Teraslice.Api.V2.JobWithExecution[];
        execution: Teraslice.Api.V2.ExecutionRecord;
        executionList: Teraslice.Api.V2.ExecutionRecord[];
        errors: Teraslice.Api.V2.SliceStateRecord[];
        tap: Teraslice.Api.V2.SliceTapResult;
        workers: WorkerProcess[];
        assetList: Teraslice.Api.V2.AssetRecord[];
        assetId: Teraslice.Api.V2.AssetIDResponse;
    };
}

/** The query of a v2 route that takes no query params */
export type NoQuery = Record<string, never>;

/** See `QueryInput` */
type QueryValue<T> = T extends undefined
    ? T
    : string extends T
        ? T | boolean | number
        : number extends T
            ? T | `${number}`
            : T;

/**
 * A v2 query schema's input type, as the client takes it. The schemas
 * describe the query string, where every value is a string, e.g. `'true'`
 * for a boolean. The client sends `searchParams`, which turns `true` and `5`
 * into strings, so free-form string fields also take booleans and numbers,
 * and number fields take numeric strings. Keys, and fields limited to
 * certain values, are checked as the schema has them.
 */
export type QueryInput<Q> = { [K in keyof Q]: QueryValue<Q[K]> };

/**
 * What a method's query accepts, for each API version. Keyed by `ApiQuery`.
 * v2 rejects any param its route doesn't declare with a 400, so the v2
 * entries are the route's own query types.
 */
export interface ApiQueries {
    v1: {
        assetUpload: Teraslice.Api.V1.AssetUploadQuery;
        assetList: Teraslice.Api.V1.SearchQuery;
        assetTxt: Teraslice.Api.V1.TxtSearchParams | Teraslice.Api.V2.GetTxtAssetsQuery;
        connectors: Teraslice.Api.V1.ConnectorQueryOptions;
        jobList: Teraslice.Api.V1.JobSearchParams;
        /** `start()`, `pause()` and `resume()` */
        jobAction: Teraslice.Api.V1.SearchQuery;
        stop: Teraslice.Api.V1.StopQuery;
        tap: { size?: string | 'all' };
        jobErrors: Teraslice.Api.V1.SearchQuery;
        exErrors: Teraslice.Api.V1.SearchQuery;
        /** `executions.list()`: a status, or a query */
        executionList: string | Teraslice.Api.V1.SearchQuery;
        /** First argument of `executions.errors()`: an execution id, or a query */
        executionErrorsTarget: string | Teraslice.Api.V1.SearchQuery;
    };
    v2: {
        assetUpload: QueryInput<Teraslice.Api.V2.UploadAssetQuery>;
        assetList: QueryInput<Teraslice.Api.V2.GetAssetsQuery>;
        assetTxt: QueryInput<Teraslice.Api.V2.GetTxtAssetsQuery>;
        connectors: QueryInput<Teraslice.Api.V2.GetClusterConnectorsQuery>;
        jobList: QueryInput<Teraslice.Api.V2.GetJobsQuery>;
        jobAction: NoQuery;
        stop: QueryInput<Teraslice.Api.V2.StopJobQuery>;
        tap: QueryInput<Teraslice.Api.V2.GetJobTapQuery>;
        jobErrors: QueryInput<Teraslice.Api.V2.GetJobErrorsQuery>;
        exErrors: QueryInput<Teraslice.Api.V2.GetExecutionErrorsQuery>;
        executionList: string | QueryInput<Teraslice.Api.V2.GetExecutionsQuery>;
        /** /v2 has no route for every execution's errors, so it takes only an id */
        executionErrorsTarget: string;
    };
}

/** The query a method accepts on API version `V` */
export type ApiQuery<
    V extends ApiVersion,
    K extends keyof ApiQueries['v1']
> = ApiQueries[V][K];

/** A worker process from `/cluster/state`, with the id of its node */
export type WorkerProcess = Teraslice.Api.V2.ProcessNode & { node_id: string };

/** The type a method returns on API version `V` */
export type ApiResponse<
    V extends ApiVersion,
    K extends keyof ApiResponses['v1']
> = ApiResponses[V][K];

export type RequestOptions = OptionsInit;

/**
 * Query of `cluster.txt()`: the table's `fields` and `headers`, paging, and
 * the list route's own params (e.g. `deleted` for jobs). /v2 rejects a
 * param the route doesn't take, or a field its rows don't have.
 */
export type TxtQuery = Teraslice.Api.V2.GetTxtJobsQuery
    | Teraslice.Api.V2.GetTxtExecutionsQuery
    | Teraslice.Api.V2.GetTxtWorkersQuery
    | Teraslice.Api.V2.GetTxtNodesQuery
    | Teraslice.Api.V2.GetTxtControllersQuery
    | Teraslice.Api.V2.GetTxtAssetsQuery;

export type PostData = string | NodeJS.ReadableStream | Buffer;
