import type { ClusterManagerType } from '../cluster.js';
import type {
    AggregatedExecutionAnalytics, ExecutionAnalytics, ExecutionStatusEnum, RecoveryCleanupType
} from '../execution.js';
import type { JobConfig, JobWarning } from '../job.js';

/** ############ V1 ROUTE TYPES ############ */

export interface ApiRootResponse {
    arch: string;
    clustering_type: ClusterManagerType;
    name: string;
    node_version: string;
    platform: string;
    teraslice_version: string;
}

/** ############### Search ############### */

export interface APISearchParams {
    size?: number;
    from?: number;
    sort?: string;
}

export type SearchQuery = APISearchParams & Record<string, any>;

export interface JobSearchParams extends APISearchParams {
    deleted?: boolean;
    active?: boolean;
}

export interface TxtSearchParams extends APISearchParams {
    fields?: string | string[];
}

/** ############### Assets ############### */

export interface AssetStatusResponse {
    available: boolean;
}

// On asset upload
export interface AssetUploadQuery {
    blocking?: boolean;
}

export interface ApiAssetStatusResponse {
    available: boolean;
}

/** ############### Jobs & Executions ############### */

export interface ApiJobCreateResponse {
    job_id: string;
    ex_id?: string;
    warnings?: JobWarning[];
}

export interface ApiJobUpdateResponse extends JobConfig {
    warnings?: JobWarning[];
}

export interface ExecutionIDResponse {
    ex_id: string;
}

export interface StopQuery {
    timeout?: number;
    blocking?: boolean;
}

export interface RecoverQuery {
    cleanup?: RecoveryCleanupType;
}

export interface ApiPausedResponse {
    status: ExecutionStatusEnum.paused;
}

export interface ApiResumeResponse {
    status: ExecutionStatusEnum.running;
}

export interface ApiStoppedResponse {
    status: ExecutionStatusEnum.stopped | ExecutionStatusEnum.stopping;
}

export type ChangeWorkerQueryParams = 'add' | 'remove' | 'total';

export interface ChangeWorkerResponse {
    message: string;
}

export interface ApiChangeWorkerResponse {
    message: string;
}

/** ############### Cluster ############### */

export interface ExecutionAnalyticsResponse extends ExecutionAnalytics {
    ex_id: string;
    job_id: string;
    name: string;
}

export type ExecutionList = ExecutionAnalyticsResponse[];

export interface ClusterStats {
    controllers: AggregatedExecutionAnalytics;
    slicer: AggregatedExecutionAnalytics;
}

export interface ConnectorInfo {
    type: string;
    name: string;
    is_state_cluster?: boolean;
    is_asset_store?: boolean;
}

export type GroupedConnectors = Record<string, string[]>;

export interface ConnectorQueryOptions {
    type?: string;
    name?: string;
    groupBy?: string;
}

export interface ConnectorListResponse {
    connectors: ConnectorInfo[] | GroupedConnectors;
}

export interface JobSchemaResponse {
    version: string;
    job_schema: Record<string, any>;
}
