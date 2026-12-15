import got from 'got';
import express from 'express';
import http from 'node:http';
import { TestContext } from '@terascope/job-components';
import { findPort } from '../../../src/lib/utils/port-utils.js';
import { ApiService } from '../../../src/lib/cluster/services/api/index.js';
import { createV2Registry } from '../../../src/lib/cluster/services/api/v2/routes.js';
import { createV2AssetRegistry } from '../../../src/lib/cluster/services/api/v2/asset-routes.js';
import { getPackageJSON } from '../../../src/lib/utils/file-utils.js';

/**
 * A fake assets service on a real port, for the asset proxy. nock can't
 * stand in for it: nock 15 also opens a real connection to the mocked
 * host, and a POST whose body is still streaming in loses the race to
 * that connection's error about half the time.
 */
export interface AssetsRequest {
    method: string;
    path: string;
    query: Record<string, string>;
    body: Buffer;
}
export type AssetsReply = (req: http.IncomingMessage, res: http.ServerResponse) => void;

/** The path and decoded query: got may encode the query differently than it was sent */
export function splitUrl(url: string) {
    const { pathname, searchParams } = new URL(url, 'http://localhost');
    return { path: pathname, query: Object.fromEntries(searchParams) };
}

export const replyForwarded: AssetsReply = (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ forwarded: true }));
};

/**
 * Starts the master's ApiService, with stub stores and services for each
 * spec to fill in, and a fake assets service behind it. Call it inside a
 * describe: it registers the beforeAll and afterAll that start and stop them.
 */
export function useApiV2Server() {
    const { version } = getPackageJSON();

    const app = express();
    const context = new TestContext('http-api-v2') as any;

    context.stores = {
        stateStorage: {},
        executionStorage: {},
        jobsStorage: {},
    } as any;

    context.services = {
        clusterService: { assertAvailable: () => {} },
        executionService: {},
        jobsService: {},
    };

    context.sysconfig.terafoundation.connectors = {
        'elasticsearch-next': { os2: {}, os3: {} },
        kafka: { 'kafka-dev': {} },
        s3: { minio: {}, ceph: {} },
    };
    context.sysconfig.teraslice.state = { connection: 'os2' };
    context.sysconfig.teraslice.asset_storage_connection = 'ceph';
    context.sysconfig.teraslice.asset_storage_connection_type = 's3';

    let api: ApiService;
    let baseUrl: string;
    let server: http.Server;

    const harness = {
        context,
        version,
        get api() {
            return api;
        },
        /** What the fake assets service was sent, for the asset proxy */
        assetsRequests: [] as AssetsRequest[],
        assetsReply: replyForwarded,
        request,
        allV2Routes,
    };

    const assetsServer = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        harness.assetsRequests.push({
            method: req.method!, ...splitUrl(req.url!), body: Buffer.concat(chunks)
        });
        harness.assetsReply(req, res);
    });

    /** The master's v2 routes plus the asset routes, which the assets service serves */
    function allV2Routes() {
        const assetRoutes = createV2AssetRegistry(() => {
            throw new Error('not used');
        }).routes;
        return [...createV2Registry(api).routes, ...assetRoutes];
    }

    function request(method: string, path: string, options: Record<string, any> = {}) {
        return got(`${baseUrl}${path}`, {
            method: method as any,
            responseType: 'json',
            throwHttpErrors: false,
            ...options
        }) as Promise<any>;
    }

    beforeAll(async () => {
        const port = await findPort();

        baseUrl = `http://localhost:${port}`;

        await new Promise<void>((resolve) => {
            assetsServer.listen(0, '127.0.0.1', resolve);
        });
        const { port: assetsPort } = assetsServer.address() as { port: number };
        const assetsUrl = `http://127.0.0.1:${assetsPort}`;

        api = new ApiService(context, { assetsUrl, app });
        await api.initialize();

        await new Promise((resolve, reject) => {
            server = app.listen(port, (err) => {
                if (err) reject(err);
                else resolve(true);
            });
        });
    });

    afterAll(async () => {
        if (api) {
            await api.shutdown();
        }
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((err) => {
                    if (err) reject(err);
                    else resolve(true);
                });
            });
        }
        // the master's keep-alive connections would hold close() open
        assetsServer.closeAllConnections();
        await new Promise((resolve) => {
            assetsServer.close(resolve);
        });
    });

    return harness;
}
