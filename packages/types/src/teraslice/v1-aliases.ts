import type * as V1 from './api/v1.js';

/**
 * Aliases that keep the v1 API types reachable at their old
 * `Teraslice.<Name>` paths. Each one points at `Teraslice.Api.V1.<Name>`.
 * TODO: remove for teraslice v4
 */

/** @deprecated Use `Teraslice.Api.V1.ApiRootResponse` instead */
export type ApiRootResponse = V1.ApiRootResponse;

/** @deprecated Use `Teraslice.Api.V1.APISearchParams` instead */
export type APISearchParams = V1.APISearchParams;

/** @deprecated Use `Teraslice.Api.V1.SearchQuery` instead */
export type SearchQuery = V1.SearchQuery;

/** @deprecated Use `Teraslice.Api.V1.JobSearchParams` instead */
export type JobSearchParams = V1.JobSearchParams;

/** @deprecated Use `Teraslice.Api.V1.TxtSearchParams` instead */
export type TxtSearchParams = V1.TxtSearchParams;

/** @deprecated Use `Teraslice.Api.V1.AssetStatusResponse` instead */
export type AssetStatusResponse = V1.AssetStatusResponse;

/** @deprecated Use `Teraslice.Api.V1.AssetUploadQuery` instead */
export type AssetUploadQuery = V1.AssetUploadQuery;

/** @deprecated Use `Teraslice.Api.V1.ApiAssetStatusResponse` instead */
export type ApiAssetStatusResponse = V1.ApiAssetStatusResponse;

/** @deprecated Use `Teraslice.Api.V1.ApiJobCreateResponse` instead */
export type ApiJobCreateResponse = V1.ApiJobCreateResponse;

/** @deprecated Use `Teraslice.Api.V1.ApiJobUpdateResponse` instead */
export type ApiJobUpdateResponse = V1.ApiJobUpdateResponse;

/** @deprecated Use `Teraslice.Api.V1.ExecutionIDResponse` instead */
export type ExecutionIDResponse = V1.ExecutionIDResponse;

/** @deprecated Use `Teraslice.Api.V1.StopQuery` instead */
export type StopQuery = V1.StopQuery;

/** @deprecated Use `Teraslice.Api.V1.RecoverQuery` instead */
export type RecoverQuery = V1.RecoverQuery;

/** @deprecated Use `Teraslice.Api.V1.ApiPausedResponse` instead */
export type ApiPausedResponse = V1.ApiPausedResponse;

/** @deprecated Use `Teraslice.Api.V1.ApiResumeResponse` instead */
export type ApiResumeResponse = V1.ApiResumeResponse;

/** @deprecated Use `Teraslice.Api.V1.ApiStoppedResponse` instead */
export type ApiStoppedResponse = V1.ApiStoppedResponse;

/** @deprecated Use `Teraslice.Api.V1.ChangeWorkerQueryParams` instead */
export type ChangeWorkerQueryParams = V1.ChangeWorkerQueryParams;

/** @deprecated Use `Teraslice.Api.V1.ChangeWorkerResponse` instead */
export type ChangeWorkerResponse = V1.ChangeWorkerResponse;

/** @deprecated Use `Teraslice.Api.V1.ApiChangeWorkerResponse` instead */
export type ApiChangeWorkerResponse = V1.ApiChangeWorkerResponse;

/** @deprecated Use `Teraslice.Api.V1.ExecutionAnalyticsResponse` instead */
export type ExecutionAnalyticsResponse = V1.ExecutionAnalyticsResponse;

/** @deprecated Use `Teraslice.Api.V1.ExecutionList` instead */
export type ExecutionList = V1.ExecutionList;

/** @deprecated Use `Teraslice.Api.V1.ClusterStats` instead */
export type ClusterStats = V1.ClusterStats;

/** @deprecated Use `Teraslice.Api.V1.ConnectorInfo` instead */
export type ConnectorInfo = V1.ConnectorInfo;

/** @deprecated Use `Teraslice.Api.V1.GroupedConnectors` instead */
export type GroupedConnectors = V1.GroupedConnectors;

/** @deprecated Use `Teraslice.Api.V1.ConnectorQueryOptions` instead */
export type ConnectorQueryOptions = V1.ConnectorQueryOptions;

/** @deprecated Use `Teraslice.Api.V1.ConnectorListResponse` instead */
export type ConnectorListResponse = V1.ConnectorListResponse;

/** @deprecated Use `Teraslice.Api.V1.JobSchemaResponse` instead */
export type JobSchemaResponse = V1.JobSchemaResponse;
