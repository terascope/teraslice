import { OptionsInit } from 'got';
import type { Teraslice } from '@terascope/types';

export type ApiVersion = 'v1' | 'v2';

export interface ClientConfig {
    host?: string;
    baseUrl?: string;
    /** `v1` or `v2`, a leading slash is allowed. Defaults to `v1` */
    apiVersion?: ApiVersion | `/${ApiVersion}`;
    timeout?: number;
}

export type RequestOptions = OptionsInit;

/**
 * Query of `cluster.txt()`: the table's `fields` and `headers`, paging, and
 * the list route's own params (e.g. `deleted` for jobs). /v2 rejects a
 * param the route doesn't take, or a field its rows don't have.
 */
export type TxtQuery = Teraslice.ApiV2.GetTxtJobsQuery
    | Teraslice.ApiV2.GetTxtExecutionsQuery
    | Teraslice.ApiV2.GetTxtWorkersQuery
    | Teraslice.ApiV2.GetTxtNodesQuery
    | Teraslice.ApiV2.GetTxtControllersQuery
    | Teraslice.ApiV2.GetTxtAssetsQuery;

export type PostData = string | NodeJS.ReadableStream | Buffer;
