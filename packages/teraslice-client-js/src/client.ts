import {
    isString, TSError, isPlainObject,
    isTest, trimStart, tryParseJSON,
    withoutNil,
} from '@terascope/core-utils';
import { STATUS_CODES } from 'node:http';
import { URL } from 'node:url';
import got, { type Got, HTTPError } from 'got';
import type { Teraslice } from '@terascope/types';
import { ApiVersion, ClientConfig, RequestOptions } from './interfaces.js';

/**
 * `V` is the API version the client uses, inferred from `config.apiVersion`.
 * It only picks the response types; the requests are made at runtime from
 * `config.apiVersion`.
 */
export default class Client<V extends ApiVersion = 'v1'> {
    private readonly _apiVersion: ApiVersion;
    private readonly _request: Got;
    protected readonly isV2: boolean;
    protected readonly _config: ClientConfig<V>;

    constructor(config: ClientConfig<V> = {}) {
        const configUrl = new URL(config.host || config.baseUrl || 'http://localhost:5678');
        configUrl.pathname = '';
        configUrl.hash = '';
        const prefixUrl = configUrl.toString();
        // TODO: Teraslice v4 deletes /v1, default to /v2 and remove the v1/v2 branching
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        this._config = config;
        this._apiVersion = parseApiVersion(config.apiVersion);
        this.isV2 = this._apiVersion === 'v2';
        this._request = got.extend({
            prefixUrl,
            headers: {
                'User-Agent': 'Teraslice Client',
                Accept: 'application/json',
            },
            retry: {
                limit: isTest ? 0 : 3,
                maxRetryAfter: 15000 // 15 seconds
            },
            timeout: {
                request: config.timeout
            },
            responseType: 'json'
        });
    }

    async get<T = any>(endpoint: string, options?: RequestOptions): Promise<T> {
        return this._makeRequest<T>('get', endpoint, options);
    }

    /**
     * GET a list route. On /v2, list routes return a page,
     * `{ data, pagination }`; this returns just `data`, so callers get an
     * array on either version.
     */
    protected async getList<T extends unknown[] = any[]>(
        endpoint: string,
        options?: RequestOptions
    ): Promise<T> {
        if (!this.isV2) return this.get<T>(endpoint, options);

        const page = await this.get<Teraslice.Api.V2.Page<T[number]>>(endpoint, options);
        return page.data as T;
    }

    /**
     * GET one page of a /v2 list route, `{ data, pagination }`. v1 list
     * routes return only an array, so this is a 400 on v1.
     */
    protected async getPage<P extends Teraslice.Api.V2.Page<unknown>>(
        endpoint: string,
        options?: RequestOptions
    ): Promise<P> {
        if (!this.isV2) {
            throw new TSError('Pages need apiVersion /v2, v1 list routes don\'t return pagination', {
                statusCode: 400
            });
        }
        return this.get<P>(endpoint, options);
    }

    async post<T = any>(endpoint: string, data?: unknown, options?: RequestOptions): Promise<T> {
        return this._makeRequest<T>('post', endpoint, options, data);
    }

    async put<T = any>(endpoint: string, data: unknown, options?: RequestOptions): Promise<T> {
        return this._makeRequest<T>('put', endpoint, options, data);
    }

    async delete<T = any>(endpoint: string, options?: RequestOptions): Promise<T> {
        return this._makeRequest<T>('delete', endpoint, options);
    }

    private async _makeRequest<T = any>(
        method: 'get' | 'post' | 'put' | 'delete',
        endpoint: string,
        searchOptions?: RequestOptions,
        data?: any
    ): Promise<T> {
        const errorMsg = validateRequestOptions(endpoint, searchOptions);
        if (errorMsg) {
            return Promise.reject(new TSError(errorMsg, {
                statusCode: 422
            }));
        }

        let options: RequestOptions;
        if (data != null && method.toLowerCase() !== 'get') {
            options = getRequestOptionsWithData(data, searchOptions ?? {});
        } else {
            options = { ...searchOptions };
        }

        // migrate to using searchParams
        if ((options as any).query) {
            options.searchParams = (options as any).query;
            delete (options as any).query;
        }

        // got doesn't like `undefined` values in the search params
        // so we need to remove them
        if (isPlainObject(options.searchParams)) {
            options.searchParams = withoutNil(options.searchParams as any);
        }

        const newEndpoint = getAPIEndpoint(endpoint, this._apiVersion);
        try {
            return await this._request[method](newEndpoint, {
                resolveBodyOnly: true,
                throwHttpErrors: true,
                ...options,
            } as any) as any as T;
        } catch (err) {
            if (err instanceof HTTPError) {
                throw makeErrorFromResponse(err.response);
            }

            throw err;
        }
    }

    protected parse(results: unknown): any {
        return tryParseJSON(results);
    }

    protected makeOptions(
        searchParams: Record<string, any> | undefined, options: RequestOptions
    ): RequestOptions {
        return { ...options, searchParams };
    }
}

function parseApiVersion(apiVersion?: string): ApiVersion {
    if (!apiVersion) return 'v1';

    const version = trimStart(apiVersion, '/');
    if (version !== 'v1' && version !== 'v2') {
        throw new TSError(`Invalid apiVersion "${apiVersion}", must be v1 or v2`, {
            statusCode: 400
        });
    }
    return version;
}

function getAPIEndpoint(uri: string, apiVersion: ApiVersion) {
    // remove start and ending slash
    const endpoint = uri ? uri.trim().replace(/(^\/)|(\/$)/, '') : '';

    // v1's text routes are only served unversioned, at /txt. /v2 has its own.
    const txtIndex = endpoint.indexOf('txt');
    const isTxt = txtIndex < 2 && txtIndex > -1;
    if (isTxt && apiVersion === 'v1') return endpoint;

    if (endpoint.startsWith(apiVersion)) return endpoint;
    return `${apiVersion}/${endpoint}`;
}

function getErrorFromResponse(response: any) {
    let { body } = response;

    if (body && isString(body)) {
        try {
            body = JSON.parse(body);
        } catch (err) {
            return { message: body };
        }
    }

    if (body && isPlainObject(body)) {
        if (isString(body.error)) {
            return {
                message: body.error
            };
        }
        return {
            message: body.message,
            code: body.error
        };
    }
    return {};
}

interface OldErrorOutput extends TSError {
    error: number;
    code: string;
    statusCode: number;
}

function makeErrorFromResponse(response: any): OldErrorOutput {
    const { statusCode } = response;
    const parsedError = getErrorFromResponse(response);
    const {
        message = STATUS_CODES[statusCode],
        code = statusCode
    } = parsedError;

    const error: Partial<OldErrorOutput> = new Error(message);

    error.error = code; // for legacy support
    error.code = code;
    error.statusCode = code;

    return error as OldErrorOutput;
}

// TODO: do more validations
function validateRequestOptions(endpoint: string, _options?: RequestOptions) {
    if (!endpoint) {
        return 'endpoint must not be empty';
    }
    if (!isString(endpoint)) {
        return 'endpoint must be a string';
    }
    return null;
}

function getRequestOptionsWithData(
    data: any, options: RequestOptions
): RequestOptions {
    if (isPlainObject(data) || Array.isArray(data)) {
        return { ...options, json: data };
    }
    return { ...options, body: data };
}
