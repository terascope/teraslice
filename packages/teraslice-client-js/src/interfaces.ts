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
export type TxtQuery = Teraslice.Api.V2.GetTxtJobsQuery
    | Teraslice.Api.V2.GetTxtExecutionsQuery
    | Teraslice.Api.V2.GetTxtWorkersQuery
    | Teraslice.Api.V2.GetTxtNodesQuery
    | Teraslice.Api.V2.GetTxtControllersQuery
    | Teraslice.Api.V2.GetTxtAssetsQuery;

export type PostData = string | NodeJS.ReadableStream | Buffer;
