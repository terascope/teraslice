import 'jest-extended';
import { jest } from '@jest/globals';
import fs from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { useApiV2Server } from './server.js';

const dirname = nodePath.dirname(fileURLToPath(import.meta.url));

describe('HTTP API v2', () => {
    const { context, version, request } = useApiV2Server();

    describe('GET /v2', () => {
        const getConnectionStatus = jest.fn<() => any>();

        beforeAll(() => {
            context.services.clusterService.getConnectionStatus = getConnectionStatus;
        });

        beforeEach(() => {
            getConnectionStatus.mockReset().mockReturnValue(null);
        });

        it('should return a JSON:API document linking to the routes', async () => {
            const response = await request('GET', '/v2');

            expect(response.statusCode).toEqual(200);
            expect(response.body.jsonapi).toEqual({ version: '1.1' });
            expect(response.body.meta.cluster).toEqual({
                arch: context.arch,
                clustering_type: context.sysconfig.teraslice.cluster_manager_type,
                name: context.sysconfig.teraslice.name,
                node_version: process.version,
                platform: context.platform,
                teraslice_version: `v${version}`
            });
            expect(response.body.links).toMatchObject({
                self: '/v2',
                describedby: { href: '/v2/openapi.json' },
                docs: { href: '/v2/api-docs' },
                jobs: { href: '/v2/jobs' },
                ex: { href: '/v2/ex' },
                'cluster/state': { href: '/v2/cluster/state' },
            });
            // routes that need a path param aren't listed
            expect(Object.keys(response.body.links).filter((k) => k.includes(':'))).toEqual([]);
        });

        it('should set meta.kubernetes to null on native clustering', async () => {
            const response = await request('GET', '/v2');

            expect(response.statusCode).toEqual(200);
            expect(response.body.meta).toHaveProperty('kubernetes', null);
        });

        it('should return the k8s API status and versions in meta.kubernetes', async () => {
            const status = {
                connected: false,
                disconnected_since: '2026-12-16T12:00:00.000Z',
                disconnected_seconds: 42,
                last_error: 'connect ECONNREFUSED 10.96.0.1:443',
                last_checked: '2026-12-16T12:00:40.000Z',
                namespace: 'ts-dev1',
                server_version: 'v1.31.2',
                client_version: '2.0.2',
            };
            getConnectionStatus.mockReturnValue(status);

            const response = await request('GET', '/v2');

            expect(response.statusCode).toEqual(200);
            expect(response.body.meta.kubernetes).toEqual(status);
        });

        it('should respond with a 400 for any query param', async () => {
            const response = await request('GET', '/v2', { searchParams: { foo: 'bar' } });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toContain('Unrecognized key: "foo"');
        });
    });

    describe('routes removed from v2', () => {
        const pauseExecution = jest.fn<(...args: any[]) => Promise<any>>();
        const getControllerStats = jest.fn<(...args: any[]) => Promise<any>>();

        beforeAll(() => {
            context.services.executionService.pauseExecution = pauseExecution;
            context.services.executionService.getControllerStats = getControllerStats;
        });

        beforeEach(() => {
            pauseExecution.mockReset().mockResolvedValue({ status: 'paused' });
            getControllerStats.mockReset().mockResolvedValue([]);
        });

        it.each([
            ['POST', '/ex/ex-1/_stop'],
            ['POST', '/ex/ex-1/_pause'],
            ['POST', '/ex/ex-1/_resume'],
            ['POST', '/ex/ex-1/_workers'],
            ['POST', '/ex/ex-1/_recover'],
            ['GET', '/ex/ex-1/controller'],
            ['GET', '/ex/ex-1/tap'],
            ['GET', '/ex/ex-1/slicer'],
            ['GET', '/jobs/job-1/slicer'],
            ['GET', '/cluster/slicers'],
            ['GET', '/txt/slicers'],
        ])('%s /v2%s should respond with a 405', async (method, path) => {
            const response = await request(method, `/v2${path}`);

            expect(response.statusCode).toEqual(405);
        });

        // TODO: Teraslice v4 deletes /v1, remove this test
        // https://github.com/terascope/teraslice/issues/4584#issuecomment-6636093239
        it('should still serve the removed routes on /v1', async () => {
            const pause = await request('POST', '/v1/ex/ex-1/_pause');
            const slicers = await request('GET', '/v1/cluster/slicers');

            expect(pause.statusCode).toEqual(200);
            expect(slicers.statusCode).toEqual(200);
            expect(pauseExecution).toHaveBeenCalledWith('ex-1');
        });
    });

    // api/index.ts imports createV2Router from v2/router.ts, which imports
    // v2/routes.ts, so a runtime import back from api/index.ts in either would be
    // a cycle that breaks as soon as either module uses the other at load time
    describe('v2 router modules', () => {
        it.each(['routes.ts', 'router.ts'])('%s should only import types from api/index.ts', (file) => {
            const modulePath = nodePath.join(dirname, '../../../src/lib/cluster/services/api/v2', file);
            const source = fs.readFileSync(modulePath, 'utf8');
            const apiImports = source.match(/^import\b[^;]*?from '\.\.\/index\.js';/gms) ?? [];

            expect(apiImports).not.toBeEmpty();
            for (const statement of apiImports) {
                expect(statement).toStartWith('import type ');
            }
        });
    });
});
