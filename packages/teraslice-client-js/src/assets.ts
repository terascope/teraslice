import { TSError, isEmpty, isString } from '@terascope/core-utils';
import { Teraslice } from '@terascope/types';
import path from 'node:path';
import autoBind from 'auto-bind';
import Client from './client.js';
import {
    ApiQuery, QueryInput, ApiResponse, ApiVersion, PostData, RequestOptions, ClientConfig
} from './interfaces.js';

export default class Assets<V extends ApiVersion = 'v1'> extends Client<V> {
    constructor(config: ClientConfig<V> = {}) {
        super(config);
        autoBind(this);
    }

    async upload(
        data: PostData,
        query?: ApiQuery<V, 'assetUpload'>
    ): Promise<ApiResponse<V, 'assetId'>> {
        if (isEmpty(data)) {
            throw new TSError('Asset stream must not be empty', {
                statusCode: 400
            });
        }

        // the body is the raw zip; the API rejects JSON and form data
        const results = await this.post('/assets', data, {
            searchParams: query as Record<string, any>,
            headers: { 'Content-Type': 'application/octet-stream' },
        });

        return this.parse(results);
    }

    async remove(
        id: string,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'assetId'>> {
        if (isEmpty(id)) {
            throw new TSError('Asset delete requires a ID', {
                statusCode: 400
            });
        }

        const results = await this.delete(`/assets/${id}`, searchOptions);

        return this.parse(results);
    }

    /**
     * Up to `size` asset records (100 by default), on either version. On /v2,
     * `listPage()` returns the pagination to fetch the rest.
     */
    async list(
        query?: ApiQuery<V, 'assetList'>,
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'assetList'>> {
        return this.getList('/assets', this.makeOptions(query, searchOptions));
    }

    /**
     * Returns one page of asset records plus `pagination` metadata. To fetch
     * the next page, repeat the same query with `from` advanced by `size`;
     * continue while `pagination.has_more` is true. /v2 only.
     */
    async listPage(
        query: QueryInput<Teraslice.Api.V2.GetAssetsQuery> = {},
        searchOptions: RequestOptions = {}
    ): Promise<Teraslice.Api.V2.AssetRecordPage> {
        return this.getPage('/assets', this.makeOptions(query, searchOptions));
    }

    async getAsset(
        name: string,
        version = '',
        searchOptions: RequestOptions = {}
    ): Promise<ApiResponse<V, 'assetList'>> {
        if (!name || !isString(name)) {
            throw new TSError('Name is required, and must be of type string', {
                statusCode: 400
            });
        }
        if (version && !isString(version)) {
            throw new TSError('Version if provided must be of type string', {
                statusCode: 400
            });
        }

        const assetUrl = path.join('/assets', name, version);

        // up to `size` records (100 by default), on either API version
        return this.getList(assetUrl, searchOptions);
    }

    async txt(
        name = '',
        version = '',
        query?: ApiQuery<V, 'assetTxt'>,
        searchOptions: RequestOptions = {}
    ): Promise<string> {
        if (name && !isString(name)) {
            throw new TSError('Name must be of type string', {
                statusCode: 400
            });
        }
        if (version && !isString(version)) {
            throw new TSError('Version must be of type string', {
                statusCode: 400
            });
        }

        const options = Object.assign({ responseType: 'text' }, searchOptions, {
            searchParams: query
        });
        const pathing = path.join('/txt/assets', name, version);

        return super.get(pathing, options);
    }
}
