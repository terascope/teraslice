import 'jest-extended';
import { z } from 'zod';
import { TestContext, jobSchema } from '@terascope/job-components';
import { Teraslice } from '@terascope/types';
import {
    execution, job, newExecution, pagination, sliceErrors, tapResult, warning
} from './fixtures.js';
import { useApiV2Server } from './server.js';

describe('HTTP API v2 spec and schemas', () => {
    const {
        version, request, allV2Routes
    } = useApiV2Server();

    // responses aren't parsed at runtime, so check the fixtures the mocked
    // routes above return are realistic
    describe('response fixtures', () => {
        it('should match the response schemas', () => {
            expect(Teraslice.Api.V2.JobWithExecutionSchema.safeParse(job).error).toBeUndefined();
            expect(
                Teraslice.Api.V2.ExecutionRecordSchema.safeParse(execution).error
            ).toBeUndefined();
            expect(Teraslice.Api.V2.SliceErrorPageSchema.safeParse(
                { data: sliceErrors, pagination: pagination() }
            ).error).toBeUndefined();
            expect(Teraslice.Api.V2.SliceTapResultSchema.safeParse(tapResult).error)
                .toBeUndefined();
            expect(Teraslice.Api.V2.NewExecutionSchema.safeParse(
                { ...newExecution, warnings: [warning] }
            ).error).toBeUndefined();
            expect(Teraslice.Api.V2.UpdatedJobSchema.safeParse(
                { ...job, warnings: [warning] }
            ).error).toBeUndefined();
            expect(Teraslice.Api.V2.SubmitJobResultSchema.safeParse(
                { ...newExecution, warnings: [warning] }
            ).error).toBeUndefined();
            expect(Teraslice.Api.V2.SubmitJobResultSchema.safeParse({ job_id: 'job-1' }).error)
                .toBeUndefined();
        });

        it('should accept a job submitted without a name', () => {
            // the job schema defaults name, and jobs are stored as submitted
            const { name: _name, ...noName } = job;

            expect(Teraslice.Api.V2.JobRecordSchema.safeParse(noName).error).toBeUndefined();
        });

        it('should accept a job stored as submitted, without defaults and with extra keys', () => {
            // submitJob stores the raw spec, so only what the client sent is there
            const submitted = {
                name: 'minimal-job',
                operations: [{ _op: 'test-reader' }, { _op: 'noop' }],
                __metadata: { cli: { cluster: 'local' } },
                job_id: 'job-2',
                _context: 'job',
                _created: '2026-11-05T00:00:00.000Z',
                _updated: '2026-11-05T00:00:00.000Z',
            };

            const result = Teraslice.Api.V2.JobWithExecutionSchema.safeParse(submitted);
            expect(result.error).toBeUndefined();
            expect(result.data).toHaveProperty('__metadata');
        });
    });

    describe('GET /v2/openapi.json', () => {
        let statusCode: number;
        let spec: any;

        beforeAll(async () => {
            ({ statusCode, body: spec } = await request('GET', '/v2/openapi.json'));
        });

        function operations(): [string, string, any][] {
            return Object.entries(spec.paths).flatMap(([path, item]: [string, any]) => (
                Object.entries(item).map(
                    ([method, op]) => [path, method, op] as [string, string, any]
                )
            ));
        }

        it('should be an OpenAPI 3.1 document for this version', () => {
            expect(statusCode).toEqual(200);
            expect(spec.openapi).toEqual('3.1.0');
            expect(spec.info.version).toEqual(version);
        });

        it('should include every registered route, and the asset routes', () => {
            const operationIds = operations().map(([, , op]) => op.operationId);

            for (const route of allV2Routes()) {
                expect(operationIds).toContain(route.operationId);
            }
        });

        it.each([
            ['/v2/ex', 'get', 'job_id'],
            ['/v2/ex', 'get', 'status'],
            ['/v2/jobs/{jobId}/_recover', 'post', 'ex_id'],
        ])('should document that %s %s ?%s cannot be empty', (path, method, name) => {
            const param = spec.paths[path][method].parameters
                .find((p: any) => p.in === 'query' && p.name === name);

            expect(param.schema.minLength).toEqual(1);
        });

        it('should include the asset paths, tagged Assets', () => {
            const assetOperations = operations()
                .filter(([path]) => /^\/v2\/(txt\/)?assets/.test(path))
                .map(([path, method, op]) => `${method} ${path} ${op.tags}`);

            expect(assetOperations.toSorted()).toEqual([
                'delete /v2/assets/{assetId} Assets',
                'get /v2/assets Assets',
                'get /v2/assets/{name} Assets',
                'get /v2/assets/{name}/{version} Assets',
                'get /v2/txt/assets Text',
                'get /v2/txt/assets/{name} Text',
                'get /v2/txt/assets/{name}/{version} Text',
                'post /v2/assets Assets',
            ]);
            expect(spec.tags.map((tag: any) => tag.name)).toContain('Assets');
        });

        it('should describe the asset upload as an octet-stream body with 200 and 201', () => {
            const upload = spec.paths['/v2/assets'].post;
            const idRef = { $ref: '#/components/schemas/AssetIDResponse' };

            expect(upload.requestBody).toEqual({
                required: true,
                content: {
                    'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
                },
            });
            expect(upload.responses[200].content['application/json'].schema).toEqual(idRef);
            expect(upload.responses[201].content['application/json'].schema).toEqual(idRef);
            expect(upload.parameters.map((param: any) => param.name)).toEqual(['blocking']);
        });

        it('should describe the asset lists as pages of AssetRecord', () => {
            const ok = spec.paths['/v2/assets'].get.responses[200];

            expect(ok.content['application/json'].schema)
                .toEqual({ $ref: '#/components/schemas/AssetRecordPage' });
            expect(spec.components.schemas.AssetRecord).toBeDefined();
        });

        it('should include the job submit and update routes', () => {
            const jobConfigRef = { $ref: '#/components/schemas/JobConfigBody' };

            expect(spec.paths['/v2/jobs'].post.requestBody.content['application/json'].schema)
                .toEqual(jobConfigRef);
            expect(spec.paths['/v2/jobs/{jobId}'].put.requestBody.content['application/json'].schema)
                .toEqual(jobConfigRef);
            expect(spec.components.schemas.JobConfigBody.required).toEqual(['operations']);
            expect(spec.components.schemas.JobConfigBody.properties.operations.items)
                .toMatchObject({ required: ['_op'], properties: { _op: { type: 'string' } } });
        });

        it('should describe the txt routes as text/plain with the paging headers', () => {
            const ok = spec.paths['/v2/txt/jobs'].get.responses[200];

            expect(ok.content['text/plain'].schema)
                .toEqual({ $ref: '#/components/schemas/TxtTable' });
            expect(Object.keys(ok.headers))
                .toEqual(['X-Total-Count', 'X-From', 'X-Size']);
            expect(spec.paths['/v2/txt/jobs'].get.tags).toEqual(['Text']);
        });

        it('should have unique operationIds', () => {
            const operationIds = operations().map(([, , op]) => op.operationId);
            expect(new Set(operationIds).size).toEqual(operationIds.length);
        });

        it('should list every path param', () => {
            for (const [path, method, op] of operations()) {
                const names = Array.from(path.matchAll(/\{(\w+)\}/g), (match) => match[1]);
                const pathParams = (op.parameters ?? [])
                    .filter((param: any) => param.in === 'path')
                    .map((param: any) => param.name);

                expect({ route: `${method} ${path}`, params: pathParams.toSorted() })
                    .toEqual({ route: `${method} ${path}`, params: names.toSorted() });
            }
        });

        it('should only have refs that resolve to a component', () => {
            const refs = Array.from(
                JSON.stringify(spec).matchAll(/"\$ref":"([^"]+)"/g), (match) => match[1]
            );
            expect(refs).not.toBeEmpty();

            const broken = refs.filter((ref) => {
                const [, section, name] = ref.match(/^#\/components\/(schemas|responses)\/(.+)$/) ?? [];
                return !section || !spec.components[section][name];
            });
            expect(broken).toEqual([]);
        });
    });

    describe('GET /v2/api-docs', () => {
        it('should return the docs page', async () => {
            const response = await request('GET', '/v2/api-docs', { responseType: 'text' });

            expect(response.statusCode).toEqual(200);
            expect(response.headers['content-type']).toStartWith('text/html');
            expect(response.body).toContain('spec-url="/v2/openapi.json"');
        });

        it('should serve the RapiDoc script', async () => {
            const response = await request('GET', '/v2/api-docs/rapidoc-min.js', { responseType: 'text' });

            expect(response.statusCode).toEqual(200);
            expect(response.headers['content-type']).toContain('javascript');
        });
    });

    // jobConfigShape in @terascope/types lists the job config fields by hand
    // (see "Job field docs: single source" in the plan); keep it in step with
    // the convict job schema, which is the source of truth
    describe('job config fields', () => {
        const recordOnlyKeys = ['job_id', '_context', '_created', '_updated', '_deleted', '_deleted_on'];
        // config fields teraslice sets itself, so the job schema doesn't accept them
        const systemSetKeys = ['relocatable'];
        const zodKeys = Object.keys(Teraslice.Api.V2.JobRecordSchema.shape)
            .filter((key) => !recordOnlyKeys.includes(key) && !systemSetKeys.includes(key));

        it.each(['native', 'kubernetesV2'])('should match the %s job schema', (clusteringType) => {
            const ctx = new TestContext('job-config-fields') as any;
            ctx.sysconfig.teraslice.cluster_manager_type = clusteringType;
            const convictKeys = Object.keys(jobSchema(ctx));

            if (clusteringType === 'kubernetesV2') {
                expect(zodKeys.toSorted()).toEqual(convictKeys.toSorted());
            } else {
                // native: zod lists the kubernetesV2-only fields too
                expect(zodKeys).toIncludeAllMembers(convictKeys);
            }
        });
    });

    // The OpenAPI spec is built with z.toJSONSchema, which throws on valid zod
    // it can't represent (.transform(), z.date(), z.custom(), z.instanceof(), ...).
    // Checking every registered route here names the offending route and part.
    describe('route schemas', () => {
        it('should all convert to JSON Schema', () => {
            const routes = allV2Routes();
            expect(routes).not.toBeEmpty();

            const failures: string[] = [];
            for (const route of routes) {
                const parts = [
                    ['params', route.params, 'input'],
                    ['query', route.query, 'input'],
                    ['body', route.body, 'input'],
                    ['response', route.response, 'output'],
                ] as const;

                for (const [part, schema, io] of parts) {
                    if (!schema) continue;
                    try {
                        z.toJSONSchema(schema, { io });
                    } catch (err) {
                        failures.push(`${route.method.toUpperCase()} ${route.path} ${part}: ${err.message}`);
                    }
                }
            }

            expect(failures).toEqual([]);
        });

        // A schema written inline in routes.ts gives clients no type, so they'd
        // write their own copy that can drift.
        it('should all be named exports of @terascope/types', () => {
            const routes = allV2Routes();
            const exported = new Set<unknown>(Object.values(Teraslice.Api.V2));

            const inline: string[] = [];
            for (const route of routes) {
                for (const part of ['params', 'query', 'body', 'response'] as const) {
                    const schema = route[part];
                    if (schema && !exported.has(schema)) {
                        inline.push(`${route.method.toUpperCase()} ${route.path} ${part}`);
                    }
                }
            }

            expect(inline).toEqual([]);
        });
    });
});
