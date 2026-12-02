import Table from 'easy-table';
import {
    parseErrorInfo, parseList, logError,
    isString, get, toInteger, Logger,
    TSError, isNumber
} from '@terascope/core-utils';
import {
    ConnectorInfo, GroupedConnectors, ConnectorQueryOptions, Teraslice, TerasliceApiV2
} from '@terascope/types';
import { TerasliceRequest, TerasliceResponse } from '../../interfaces.js';
import type { SliceTapOptions } from '../cluster/services/interfaces.js';

// Used to reduce request timeout length so timeout errors return
// before api_response_timeout closes Teraslice API server socket
export const HTTP_RESPONSE_MARGIN = 1000;

/**
 * Returns a function that gives a record's value for each column. A missing
 * value prints as `emptyChar`.
 */
export type TableMappingFn = (item: any) => (field: string) => unknown;

export interface PrintTableOptions {
    /** The records, one per row */
    data: readonly Record<string, any>[];
    /** The columns, in order. A dotted path reads a nested value */
    fields: readonly string[];
    /** Whether to print the column names and the line under them */
    headers: boolean;
    /** Replaces the default lookup, `get(item, field, 'N/A')` */
    mappingFn?: TableMappingFn;
    /** Applied to each value the default lookup finds */
    formatValue?: (value: unknown) => unknown;
}

/**
 * A /v2 table cell: an object, or a list holding one, as compact JSON, since
 * the table would print it as `[object Object]`. Anything else is left as
 * it is, so a list of strings prints as `a,b`.
 */
export function toCellValue(value: unknown): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value) && !value.some((entry) => entry !== null && typeof entry === 'object')) {
        return value;
    }
    return JSON.stringify(value);
}

/**
 * Prints records as a plain-text table. An empty list prints just the
 * column names. `data` is left unchanged.
 */
export function printTable({
    data, fields, headers, mappingFn, formatValue = (value) => value
}: PrintTableOptions): string {
    // An empty list prints one blank row, so the table still has its columns
    const isEmpty = data.length === 0;
    const rows = isEmpty ? [{}] : data;
    const emptyChar = isEmpty ? '' : 'N/A';

    return Table.print(rows, (item, cell) => {
        const fn = mappingFn
            ? mappingFn(item)
            : (field: string) => formatValue(get(item, field, emptyChar));
        fields.forEach((field) => {
            cell(field, fn(field));
        });
    }, (table) => (headers ? table.toString() : table.print()));
}

export interface PrintPagedTableOptions<T extends Record<string, any>> extends Omit<PrintTableOptions, 'data'> {
    /** One page of a /v2 list */
    page: TerasliceApiV2.Page<T>;
    /**
     * The request's query string, without the `?`, for the footer's `next`
     * line (see `nextPageQuery()`)
     */
    requestQuery: string;
}

/**
 * Prints one page of a /v2 list as a plain-text table, then a footer such as:
 *
 * ```
 * Showing 101-200 of 1,523
 * next: ?sort=_created:desc&size=100&from=200
 * ```
 *
 * The `next` line is the whole query of the next page's request (see
 * `nextPageQuery()`), so it can replace the request's query as it is. It's
 * left out when there's no more, or `size` is 0. With `headers: false`
 * there's no footer either, so the output is only rows.
 */
export function printPagedTable<T extends Record<string, any>>({
    page, requestQuery, ...options
}: PrintPagedTableOptions<T>): string {
    const table = printTable({ formatValue: toCellValue, ...options, data: page.data });
    if (!options.headers) return table;

    return `${table}\n${pageFooter(page, requestQuery)}`;
}

/**
 * The query string of the request for the page starting at `from`: the
 * request's own query (`requestQuery`, without the `?`), as it was sent,
 * minus any old `from`, then `from`. Sending a param twice is a 400, so the
 * old value is removed rather than added to.
 */
export function nextPageQuery(requestQuery: string, from: number): string {
    const kept = requestQuery.split('&').filter((part) => {
        if (!part) return false;
        return decodeQueryKey(part.split('=')[0]) !== 'from';
    });
    return [...kept, `from=${from}`].join('&');
}

function decodeQueryKey(key: string): string {
    try {
        return decodeURIComponent(key.replace(/\+/g, ' '));
    } catch {
        return key;
    }
}

function pageFooter(
    { data, pagination }: TerasliceApiV2.Page<unknown>,
    requestQuery: string
): string {
    const {
        total, from, size, has_more: hasMore
    } = pagination;
    const shown = data.length === 0
        ? 'Showing 0'
        : `Showing ${from + 1}-${from + data.length}`;

    const lines = [`${shown} of ${total.toLocaleString('en-US')}`];
    if (hasMore && size > 0) {
        lines.push(`next: ?${nextPageQuery(requestQuery, from + size)}`);
    }
    return `${lines.join('\n')}\n`;
}

/**
 * The v1 table: reads `fields` and `headers` from the request's query.
 * Remove with v1. /v2 uses `printTable` or `printPagedTable`.
 */
export function makeTable(
    req: TerasliceRequest,
    defaults: string[],
    data: Record<string, any>[],
    mappingFn?: TableMappingFn
) {
    return printTable({
        data,
        fields: fieldsQuery(req.query, defaults),
        headers: req.query.headers !== 'false',
        mappingFn,
    });
}

function fieldsQuery(query: any, defaults: string[]): readonly string[] {
    // v1 /txt/workers passes no defaults on an unknown cluster type
    return parseFields(query.fields, defaults ?? []);
}

/**
 * The table columns from a comma-separated `fields` query value. Empty or
 * missing gives `defaults`.
 */
export function parseFields(
    fields: string | undefined,
    defaults: readonly string[]
): readonly string[] {
    if (!fields) return defaults;

    const results = parseList(fields);
    return results.length ? results : defaults;
}

export function handleTerasliceRequest(
    req: TerasliceRequest,
    res: TerasliceResponse,
    defaultErrorMsg = 'Failure to process TerasliceRequest',
    { errorCode = 500, successCode }: { errorCode?: number; successCode?: number } = {}
) {
    logTerasliceRequest(req);
    // `fn` returns whatever should be serialized as the response body: a string or
    // Buffer is sent as-is, anything else is sent as JSON. The value is intentionally `unknown`
    // because callers return a wide range of endpoint payloads (objects, arrays,
    // cluster state, etc.); the response shape is narrowed below.
    return async (fn: () => unknown) => {
        try {
            const result = await fn();

            // Without a `successCode`, keep the status `fn` set, which is
            // 200 unless it called `res.status` (e.g. a v2 `withStatus` result)
            if (successCode !== undefined) res.status(successCode);

            if (isString(result) || Buffer.isBuffer(result)) {
                res.send(result);
            } else {
                res.json(result);
            }
        } catch (err) {
            const { statusCode, message } = parseErrorInfo(err, {
                defaultErrorMsg,
                defaultStatusCode: errorCode,
            });

            if (statusCode >= 500) {
                logError(req.logger, err);
            } else {
                logError(req.logger, message);
            }

            sendError(res, statusCode, message, req.logger);
        }
    };
}

export function sendError(
    res: TerasliceResponse,
    code: number,
    message: string,
    logger?: Logger
) {
    if (res.headersSent) {
        const error = new TSError(message);
        error.statusCode = code;
        if (logger) {
            logger.error(error, 'TerasliceRequest send error after headers sent');
        } else {
            console.error(error, 'TerasliceRequest send error after headers sent');
        }
        return;
    }
    res.status(code).json({
        error: code,
        message
    });
}

function parseQueryInt(req: TerasliceRequest, key: string, defaultVal: number): number {
    const val = req.query[key];
    if (val == null || val === '') return defaultVal;
    const parsed = toInteger(val);
    // allow the invalid prop to be passed through
    // (because an error should thrown downstream)
    if (parsed === false) {
        return req.query[key] as unknown as number;
    }
    return parsed;
}

export function getSearchOptions(req: TerasliceRequest, defaultSort = '_updated:desc'): Record<string, any> {
    const sort = req.query.sort || defaultSort;
    const size = parseQueryInt(req, 'size', 100);
    const from = parseQueryInt(req, 'from', 0);
    const filter = req.query.filter || '';
    return { size, from, sort, filter };
}

/**
 * Validate the slice tap query options.
 * `size` defaults to 10, and "all" or 0 means every record.
 */
export function getSliceTapOptions(query: TerasliceRequest['query']): SliceTapOptions {
    const { size: input = 10 } = query as { size?: unknown };

    const isValidInput = isNumber(input)
        || (typeof input === 'string' && input.trim() !== '');
    const size = input === 'all' ? 0 : Number(input);

    if (!isValidInput || !Number.isInteger(size) || size < 0) {
        throw new TSError(`Argument "size" must be "all", 0, or a positive integer, received ${JSON.stringify(input)}`, {
            statusCode: 400
        });
    }

    return { size };
}

export function logTerasliceRequest(req: TerasliceRequest) {
    const queryInfo = Object.entries(req.query)
        .map(([key, val]) => `${key}: ${val}`)
        .join(', ');
    const { method, path } = req;
    req.logger.trace(`${method.toUpperCase()} ${path} endpoint has been called, ${queryInfo}`);
}

export function createJobActiveQuery(active: string) {
    if (active === 'true') {
        return 'job_id:* AND !active:false';
    }
    if (active === 'false') {
        return 'job_id:* AND active:false';
    }
    return 'job_id:*';
}

export function addDeletedToQuery(deleted: string, query: string) {
    if (deleted === 'false') {
        return `${query} AND (_deleted:false OR (* AND -_deleted:*))`;
    }
    return `${query} AND _deleted:true`;
}

const resultWindowPattern = /result window is too large/i;
const resultWindowNumbersPattern = /less than or equal to: \[(\d+)\] but was \[(\d+)\]/i;

/**
 * Searches that page past an index's `max_result_window` fail with a 400
 * whose message points at the scroll API, which API callers can't use.
 * Returns a 400 with a message that keeps the limit and suggests `filter`
 * instead; any other error is returned unchanged.
 */
export function explainResultWindowError(err: unknown): unknown {
    const { statusCode, message } = parseErrorInfo(err);
    if (statusCode !== 400 || !resultWindowPattern.test(message)) return err;

    const [, limit, requested] = message.match(resultWindowNumbersPattern) ?? [];
    const detail = limit && requested
        ? `from + size must be less than or equal to ${limit} (the index's max_result_window), got ${requested}`
        : 'from + size is larger than the index\'s max_result_window';

    return new TSError(`${detail}. Use filter to narrow the search.`, {
        statusCode: 400,
    });
}

/**
 * Combines a base query from an endpoint with an optional filter using AND from lucene.
 * @param query - The base Lucene query string
 * @param filter - Optional filter query to append. getSearchOptions() will return an empty string
 * if no filter is present.
 * @returns The combined query, or original query if filter is empty
 */
export function addFilterToQuery(query: string, filter: string): string {
    return filter ? `(${query}) AND (${filter})` : query;
}

/**
 * Builds the list of configured connectors from terafoundation.connectors, tagging the
 * state cluster and asset store connections. Optionally filters by type/name and, when
 * groupBy is "type", returns the grouped-by-type view instead of the flat array.
 */
export function buildConnectorList(
    sysconfig: Teraslice.SysConfig,
    { type, name, groupBy }: ConnectorQueryOptions = {}
): ConnectorInfo[] | GroupedConnectors {
    const { connectors } = sysconfig.terafoundation;
    const {
        state,
        asset_storage_connection: assetConnection,
        asset_storage_connection_type: assetType
    } = sysconfig.teraslice;

    // the connector type that holds the state connection (state is always an es/os cluster)
    const stateType = state?.connection
        ? Object.keys(connectors).find((t) => Object.hasOwn(connectors[t], state.connection))
        : undefined;

    let list: ConnectorInfo[] = [];

    for (const [connectorType, connections] of Object.entries(connectors)) {
        for (const connectionName of Object.keys(connections)) {
            const info: ConnectorInfo = { type: connectorType, name: connectionName };

            if (connectorType === stateType) {
                info.is_state_cluster = connectionName === state.connection;
            }
            if (assetType && connectorType === assetType) {
                info.is_asset_store = connectionName === assetConnection;
            }

            list.push(info);
        }
    }

    if (type) list = list.filter((connector) => connector.type === type);
    if (name) list = list.filter((connector) => connector.name === name);

    if (groupBy === 'type') {
        return list.reduce<GroupedConnectors>((grouped, connector) => {
            (grouped[connector.type] ??= []).push(connector.name);
            return grouped;
        }, {});
    }

    return list;
}
