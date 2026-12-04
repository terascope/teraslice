import 'jest-extended';
import { createV2Registry } from '../../../src/lib/cluster/services/api/v2/routes.js';
import { createV2AssetRegistry } from '../../../src/lib/cluster/services/api/v2/asset-routes.js';
import { replyForwarded, splitUrl, useApiV2Server } from './server.js';

describe('HTTP API v2 asset proxy', () => {
    const v2 = useApiV2Server();
    const { request } = v2;

    // The assets service serves these; the master only forwards them
    describe('/v2 asset proxy', () => {
        beforeEach(() => {
            v2.assetsRequests = [];
            v2.assetsReply = replyForwarded;
        });

        it.each([
            ['GET', '/v2/assets?size=5&sort=name:asc'],
            ['GET', '/v2/assets/my-asset'],
            ['GET', '/v2/assets/my-asset/1.0.0'],
            ['DELETE', `/v2/assets/${'a'.repeat(40)}`],
            ['GET', '/v2/txt/assets?fields=name,version'],
            ['GET', '/v2/txt/assets/my-asset/1.0.0'],
        ])('should forward %s %s with its full path', async (method, path) => {
            const response = await request(method, path);

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({ forwarded: true });
            expect(v2.assetsRequests).toEqual([
                { method, ...splitUrl(path), body: Buffer.alloc(0) },
            ]);
        });

        it('should forward an upload body as-is and keep the status', async () => {
            // not valid utf8, to check it isn't decoded on the way
            const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x80]);
            v2.assetsReply = (_req, res) => {
                res.writeHead(201, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ asset_id: 'a'.repeat(40) }));
            };

            const response = await request('POST', '/v2/assets?blocking=false', { body: zip });

            // together, so a failure shows the error message with the status
            expect({ status: response.statusCode, body: response.body })
                .toEqual({ status: 201, body: { asset_id: 'a'.repeat(40) } });
            expect(v2.assetsRequests).toEqual([
                { method: 'POST', ...splitUrl('/v2/assets?blocking=false'), body: zip },
            ]);
        });

        it.each([
            ['GET', '/v2/assets'],
            ['POST', '/v2/assets'],
        ])('should respond with an error, not close the socket, when %s %s fails upstream', async (method, path) => {
            // the assets service drops the connection without responding
            v2.assetsReply = (req) => req.socket.destroy();

            const response = await request(method, path, {
                ...(method === 'POST' && { body: Buffer.from([0x50, 0x4b]) }),
                retry: { limit: 0 },
            });

            expect(response.statusCode).toEqual(500);
            expect(response.body).toEqual({ error: 500, message: expect.any(String) });
        });

        it.each([
            ['application/json'],
            ['application/json; charset=utf-8'],
            ['application/x-www-form-urlencoded'],
        ])('should reject an upload sent as %s with a 400', async (contentType) => {
            const response = await request('POST', '/v2/assets', {
                body: '{"some":"json"}',
                headers: { 'content-type': contentType },
            });

            expect(response.statusCode).toEqual(400);
            expect(v2.assetsRequests).toEqual([]);
        });

        // v1 forwards without the /v1 prefix, to the assets service's unversioned routes
        // TODO: Teraslice v4 deletes /v1, remove this test
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        it.each([
            ['GET', '/v1/assets/my-asset?size=5', '/assets/my-asset?size=5'],
            ['GET', '/assets/my-asset', '/assets/my-asset'],
            ['DELETE', `/v1/assets/${'a'.repeat(40)}`, `/assets/${'a'.repeat(40)}`],
            ['POST', '/v1/assets', '/assets'],
            ['GET', '/txt/assets/my-asset', '/txt/assets/my-asset'],
        ])('should forward v1\'s %s %s to %s', async (method, path, forwardedPath) => {
            const response = await request(method, path);

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({ forwarded: true });
            expect(v2.assetsRequests).toEqual([
                { method, ...splitUrl(forwardedPath), body: Buffer.alloc(0) },
            ]);
        });

        // The proxy is mounted first, so a master route under an asset path
        // would never be reached
        it('should have no master v2 route under an asset path', () => {
            const { routes } = createV2Registry(v2.api);
            const assetRoutes = createV2AssetRegistry(() => {
                throw new Error('not used');
            }).routes;
            const toRegExp = (path: string) => new RegExp(`^${path.replace(/:\w+/g, '[^/]+')}/?$`);
            const sample = (path: string) => path.replace(/:\w+/g, 'x');
            const proxied = /^\/(txt\/)?assets(\/|$)/;

            expect(routes.filter((route) => proxied.test(sample(route.path))))
                .toEqual([]);
            for (const assetRoute of assetRoutes) {
                expect(assetRoute.path).toMatch(proxied);
                const assetPath = sample(assetRoute.path);
                const catches = routes.filter((route) => toRegExp(route.path).test(assetPath));
                expect(catches).toEqual([]);
            }
        });
    });
});
