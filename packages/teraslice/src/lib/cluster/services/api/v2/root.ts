import type { TerasliceApiV2 } from '@terascope/types';
import type { AnyRouteDef } from '../../../../utils/v2_routes.js';

/**
 * Builds the `GET /v2` document: a JSON:API document with no `data`, whose
 * `links` has one entry per GET route that takes no path params, keyed by
 * its path, e.g. `links['cluster/state']`.
 */
export function generateV2Root(
    routes: readonly AnyRouteDef[],
    cluster: TerasliceApiV2.ClusterInfo
): TerasliceApiV2.RootDocument {
    const links: TerasliceApiV2.RootDocument['links'] = {
        self: '/v2',
        describedby: {
            href: '/v2/openapi.json',
            title: 'OpenAPI specification',
            type: 'application/vnd.oai.openapi+json'
        },
        docs: {
            href: '/v2/api-docs',
            title: 'Interactive API documentation',
            type: 'text/html'
        },
    };

    for (const route of routes) {
        if (route.method !== 'get' || route.path === '/' || route.path.includes(':')) continue;
        links[route.path.slice(1)] = { href: `/v2${route.path}`, title: route.summary };
    }

    return {
        jsonapi: { version: '1.1' },
        meta: {
            description: 'Teraslice V2 API. Follow the links to the available routes, request and response details are in the OpenAPI spec.',
            cluster,
        },
        links,
    };
}
