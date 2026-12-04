import 'jest-extended';
import { jest } from '@jest/globals';
import { TSError } from '@terascope/core-utils';
import { Teraslice } from '@terascope/types';
import { pagination } from './fixtures.js';
import { useApiV2Server } from './server.js';

describe('HTTP API v2 cluster', () => {
    const { context, version, request } = useApiV2Server();

    describe('GET /v2/cluster/*', () => {
        const getClusterState = jest.fn<(...args: any[]) => any>();
        const getClusterAnalytics = jest.fn<(...args: any[]) => any>();
        const getControllerStats = jest.fn<(...args: any[]) => Promise<any>>();

        beforeAll(() => {
            context.services.clusterService.getClusterState = getClusterState;
            context.services.executionService.getClusterAnalytics = getClusterAnalytics;
            context.services.executionService.getControllerStats = getControllerStats;
        });

        beforeEach(() => {
            getClusterState.mockReset().mockReturnValue({ node1: { active: [] } });
            getClusterAnalytics.mockReset().mockReturnValue({ controllers: { processed: 1 } });
            getControllerStats.mockReset().mockResolvedValue([{ ex_id: 'ex-1' }]);
        });

        it('should return the cluster state', async () => {
            const response = await request('GET', '/v2/cluster/state');

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({ node1: { active: [] } });
        });

        it('should return the stats without the slicer alias', async () => {
            const response = await request('GET', '/v2/cluster/stats');

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({ controllers: { processed: 1 } });
        });

        it('should return all controller stats', async () => {
            const response = await request('GET', '/v2/cluster/controllers');

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({
                data: [{ ex_id: 'ex-1' }],
                pagination: pagination(),
            });
            expect(getControllerStats).toHaveBeenCalledWith();
        });

        it('should page the controller stats sorted by ex_id', async () => {
            getControllerStats.mockResolvedValue(
                ['ex-c', 'ex-a', 'ex-e', 'ex-b', 'ex-d'].map((ex_id) => ({ ex_id }))
            );

            const first = await request('GET', '/v2/cluster/controllers', {
                searchParams: { size: '2' }
            });
            const last = await request('GET', '/v2/cluster/controllers', {
                searchParams: { from: '4', size: '2' }
            });

            expect(first.body).toEqual({
                data: [{ ex_id: 'ex-a' }, { ex_id: 'ex-b' }],
                pagination: pagination({ total: 5, size: 2, has_more: true }),
            });
            expect(last.body).toEqual({
                data: [{ ex_id: 'ex-e' }],
                pagination: pagination({ total: 5, from: 4, size: 2 }),
            });
        });

        it.each([
            ['size', '-1'],
            ['from', '1.5'],
            ['size', ''],
            ['from', ''],
            ['sort', 'ex_id'],
        ])('should respond with a 400 for controllers %s=%j', async (key, value) => {
            const response = await request('GET', '/v2/cluster/controllers', {
                searchParams: { [key]: value }
            });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toContain(key);
            expect(getControllerStats).not.toHaveBeenCalled();
        });

        it('should keep the status of a controller stats error', async () => {
            getControllerStats.mockRejectedValue(new TSError('boom', { statusCode: 503 }));

            const response = await request('GET', '/v2/cluster/controllers');

            expect(response.statusCode).toEqual(503);
            expect(response.body.message).toContain('boom');
        });
    });

    describe('GET /v2/cluster/connectors', () => {
        it('should return a flat array of connectors tagged with state cluster and asset store', async () => {
            const response = await request('GET', '/v2/cluster/connectors');

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({
                connectors: [
                    { type: 'elasticsearch-next', name: 'os2', is_state_cluster: true },
                    { type: 'elasticsearch-next', name: 'os3', is_state_cluster: false },
                    { type: 'kafka', name: 'kafka-dev' },
                    { type: 's3', name: 'minio', is_asset_store: false },
                    { type: 's3', name: 'ceph', is_asset_store: true },
                ]
            });
        });

        it('should filter by name', async () => {
            const response = await request('GET', '/v2/cluster/connectors', {
                searchParams: { name: 'os2' }
            });

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({
                connectors: [{ type: 'elasticsearch-next', name: 'os2', is_state_cluster: true }]
            });
        });

        it('should filter by type', async () => {
            const response = await request('GET', '/v2/cluster/connectors', {
                searchParams: { type: 'kafka' }
            });

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({
                connectors: [{ type: 'kafka', name: 'kafka-dev' }]
            });
        });

        it('should return the grouped-by-type view when groupBy=type', async () => {
            const response = await request('GET', '/v2/cluster/connectors', {
                searchParams: { groupBy: 'type' }
            });

            expect(response.statusCode).toEqual(200);
            expect(response.body).toEqual({
                connectors: {
                    'elasticsearch-next': ['os2', 'os3'],
                    kafka: ['kafka-dev'],
                    s3: ['minio', 'ceph'],
                }
            });
        });

        it('should respond with a 400 for an unsupported groupBy', async () => {
            const response = await request('GET', '/v2/cluster/connectors', {
                searchParams: { groupBy: 'name' }
            });

            expect(response.statusCode).toEqual(400);
            expect(response.body.error).toEqual(400);
            expect(response.body.message).toContain('Invalid request query');
            expect(response.body.message).toContain('groupBy');
        });

        it.each(['type', 'name'])('should respond with a 400 rather than list every connector for an empty %s', async (key) => {
            const response = await request('GET', '/v2/cluster/connectors', {
                searchParams: { [key]: '' }
            });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toContain(key);
        });

        it('should respond with a 400 for an unknown query param', async () => {
            const response = await request('GET', '/v2/cluster/connectors', {
                searchParams: { group_by: 'type' }
            });

            expect(response.statusCode).toEqual(400);
            expect(response.body.message).toContain('Invalid request query');
            expect(response.body.message).toContain('Unrecognized key: "group_by"');
        });
    });

    describe('GET /v2/cluster/job-schema', () => {
        it('should return the version and a job JSON Schema', async () => {
            const response = await request('GET', '/v2/cluster/job-schema');

            expect(response.statusCode).toEqual(200);
            expect(response.body.version).toEqual(version);
            expect(response.body.job_schema).toMatchObject({
                $schema: 'http://json-schema.org/draft-07/schema#',
                $id: expect.any(String),
                title: 'Teraslice Job',
                description: expect.any(String),
                type: 'object',
                additionalProperties: false,
                definitions: {
                    operation: expect.any(Object),
                    api: expect.any(Object),
                },
            });
            expect(response.body.job_schema.required).toIncludeAllMembers(['name', 'operations']);
            expect(response.body.job_schema.properties).toContainKeys(['name', 'operations', 'apis']);
        });

        it('should match the response schema', async () => {
            const response = await request('GET', '/v2/cluster/job-schema');

            // responses aren't parsed at runtime, so check the envelope here
            const result = Teraslice.Api.V2.JobSchemaResponseSchema.safeParse(response.body);
            expect(result.error).toBeUndefined();
        });
    });
});
