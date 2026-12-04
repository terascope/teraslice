import 'jest-extended';
import { jest } from '@jest/globals';
import {
    execution, job, notDeleted, withTotal
} from './fixtures.js';
import { useApiV2Server } from './server.js';

describe('HTTP API v2 text tables', () => {
    const { context, request } = useApiV2Server();

    describe('GET /v2/txt/*', () => {
        const jobsSearch = jest.fn<(...args: any[]) => Promise<any>>();
        const addExInfo = jest.fn<(...args: any[]) => Promise<any>>();
        const exSearch = jest.fn<(...args: any[]) => Promise<any>>();
        const findAllWorkers = jest.fn<(...args: any[]) => any>();
        const getClusterState = jest.fn<(...args: any[]) => any>();
        const getControllerStats = jest.fn<(...args: any[]) => Promise<any>>();

        const worker = { job_id: 'job-1', node_id: 'node-1', hostname: 'host-1' };
        const workers = [
            {
                ...worker, assignment: 'worker', worker_id: 10, ex_id: 'ex-b', pid: 110
            },
            {
                ...worker, assignment: 'execution_controller', worker_id: 1, ex_id: 'ex-b', pid: 101
            },
            {
                ...worker, assignment: 'worker', worker_id: 2, ex_id: 'ex-a', pid: 102
            },
            {
                ...worker, assignment: 'worker', worker_id: 1, ex_id: 'ex-a', pid: 103
            },
        ];
        const node = {
            hostname: 'host',
            pid: 1,
            node_version: 'v24',
            teraslice_version: 'v3.0.0',
            total: 10,
            state: 'connected',
            available: 9,
        };
        const controller = {
            job_id: 'job-1',
            workers_available: 1,
            workers_active: 2,
            failed: 0,
            queued: 3,
            processed: 4,
        };

        beforeAll(() => {
            context.stores.jobsStorage.search = jobsSearch;
            context.services.jobsService.addExInfo = addExInfo;
            context.stores.executionStorage.search = exSearch;
            context.services.executionService.findAllWorkers = findAllWorkers;
            context.services.clusterService.getClusterState = getClusterState;
            context.services.executionService.getControllerStats = getControllerStats;
        });

        beforeEach(() => {
            jobsSearch.mockReset().mockResolvedValue(withTotal([job]));
            addExInfo.mockReset().mockResolvedValue([{ ...job, ex: { _status: 'running' } }]);
            exSearch.mockReset().mockResolvedValue(withTotal([execution]));
            findAllWorkers.mockReset().mockReturnValue(workers);
            getClusterState.mockReset().mockReturnValue({
                'node-b': { ...node, node_id: 'node-b', active: [{}, {}] },
                'node-a': { ...node, node_id: 'node-a', active: [{}] },
            });
            getControllerStats.mockReset().mockResolvedValue([
                { ...controller, ex_id: 'ex-b', name: 'job-b' },
                { ...controller, ex_id: 'ex-a', name: 'job-a' },
            ]);
        });

        function requestText(path: string, searchParams: Record<string, string> = {}) {
            return request('GET', `/v2${path}`, { searchParams, responseType: 'text' });
        }

        /**
         * A table response as rows of cells (the column names, the line
         * under them, then a row per record), and the footer lines
         */
        function parseTable(text: string) {
            const lines = text.trimEnd().split('\n');
            const blank = lines.indexOf('');
            const table = blank === -1 ? lines : lines.slice(0, blank);
            return {
                rows: table.map((line) => line.trim().split(/\s+/)),
                footer: blank === -1 ? [] : lines.slice(blank + 1),
            };
        }

        /** The first cell of each record's row */
        function firstColumn(text: string) {
            return parseTable(text).rows.slice(2).map(([cell]) => cell);
        }

        describe('GET /v2/txt/jobs', () => {
            it('should print v1\'s default columns, the footer and the paging headers', async () => {
                jobsSearch.mockResolvedValue(withTotal([job], 3));

                const response = await requestText('/txt/jobs', { size: '1' });
                const { rows, footer } = parseTable(response.body);

                expect(response.statusCode).toEqual(200);
                expect(response.headers['content-type']).toStartWith('text/plain');
                expect(rows[0]).toEqual(['job_id', 'name', 'active', 'lifecycle', 'slicers', 'workers', '_created', '_updated']);
                expect(rows[2]).toEqual(['job-1', 'test-job', 'true', 'persistent', '1', '2', job._created, job._updated]);
                expect(footer).toEqual(['Showing 1-1 of 3', 'next: ?size=1&from=1']);
                expect(response.headers).toMatchObject({
                    'x-total-count': '3',
                    'x-from': '0',
                    'x-size': '1',
                });
                expect(response.headers).not.toHaveProperty('x-total-relation');
            });

            it('should search like GET /v2/jobs', async () => {
                await requestText('/txt/jobs', {
                    active: 'true', from: '5', size: '5', sort: 'name:asc', filter: 'name:"a"'
                });

                expect(jobsSearch).toHaveBeenCalledWith({
                    query: `(job_id:* AND !active:false AND ${notDeleted}) AND (name:"a")`,
                    from: 5,
                    size: 5,
                    sort: 'name:asc',
                    includeTotal: true,
                });
            });

            it('should add _deleted_on with deleted=true', async () => {
                const response = await requestText('/txt/jobs', { deleted: 'true' });

                expect(parseTable(response.body).rows[0].at(-1)).toBe('_deleted_on');
            });

            it('should print only the rows of the fields asked for with headers=false', async () => {
                jobsSearch.mockResolvedValue(withTotal([job], 3));

                const response = await requestText('/txt/jobs', { fields: 'name,job_id', headers: 'false' });

                expect(parseTable(response.body)).toEqual({ rows: [['test-job', 'job-1']], footer: [] });
                expect(response.headers['x-total-count']).toBe('3');
            });

            it('should fetch only the execution fields the ex.* columns name', async () => {
                const response = await requestText('/txt/jobs', {
                    fields: 'job_id,ex._status,ex.metadata.foo,ex._status'
                });

                expect(response.statusCode).toEqual(200);
                expect(parseTable(response.body).rows[2]).toEqual(['job-1', 'running', 'N/A']);
                expect(addExInfo).toHaveBeenCalledWith([job], ['_status', 'metadata.foo']);
            });

            it('should fetch every execution field for an ex column, and print it as JSON', async () => {
                const response = await requestText('/txt/jobs', { fields: 'job_id,ex', headers: 'false' });

                expect(response.body.trim().split(/\s+/)).toEqual(['job-1', '{"_status":"running"}']);
                expect(addExInfo).toHaveBeenCalledWith([job], undefined);
            });

            it.each([
                ['the default columns', {}],
                ['columns that don\'t read the execution', { fields: 'job_id,name' }],
            ])('should not look up executions for %s', async (_, searchParams) => {
                const response = await requestText('/txt/jobs', searchParams);

                expect(response.statusCode).toEqual(200);
                expect(addExInfo).not.toHaveBeenCalled();
                expect(jobsSearch).toHaveBeenCalled();
            });

            it('should reject ?ex, since the columns pick the execution fields', async () => {
                const response = await request('GET', '/v2/txt/jobs', { searchParams: { ex: '_status' } });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toInclude('ex');
                expect(addExInfo).not.toHaveBeenCalled();
            });

            it('should reject an unknown param', async () => {
                const response = await requestText('/txt/jobs', { bogus: '1' });

                expect(response.statusCode).toEqual(400);
            });
        });

        describe('GET /v2/txt/ex', () => {
            it('should print v1\'s default columns', async () => {
                const response = await requestText('/txt/ex');
                const { rows, footer } = parseTable(response.body);

                expect(rows[0]).toEqual(['name', 'lifecycle', 'slicers', 'workers', '_status', 'ex_id', 'job_id', '_created', '_updated']);
                expect(rows[2]).toEqual(['test-job', 'persistent', '1', '2', 'running', 'ex-1', 'job-1', execution._created, execution._updated]);
                expect(footer).toEqual(['Showing 1-1 of 1']);
            });

            it('should search like GET /v2/ex, adding _deleted_on with deleted=true', async () => {
                const response = await requestText('/txt/ex', { job_id: 'job-1', deleted: 'true' });

                expect(parseTable(response.body).rows[0].at(-1)).toBe('_deleted_on');
                expect(exSearch.mock.calls[0][0].query).toBe('ex_id:* AND job_id:"job-1" AND _deleted:true');
            });
        });

        describe('GET /v2/txt/workers', () => {
            afterEach(() => {
                context.sysconfig.teraslice.cluster_manager_type = 'native';
            });

            it('should sort by ex_id, assignment, then worker_id, as numbers', async () => {
                const response = await requestText('/txt/workers', { fields: 'ex_id,assignment,worker_id' });

                expect(parseTable(response.body).rows.slice(2)).toEqual([
                    ['ex-a', 'worker', '1'],
                    ['ex-a', 'worker', '2'],
                    ['ex-b', 'execution_controller', '1'],
                    ['ex-b', 'worker', '10'],
                ]);
            });

            it('should page the sorted workers', async () => {
                const response = await requestText('/txt/workers', { from: '1', size: '2', fields: 'pid' });

                expect(firstColumn(response.body)).toEqual(['102', '101']);
                // the request's own query, with the next page's from
                expect(parseTable(response.body).footer)
                    .toEqual(['Showing 2-3 of 4', 'next: ?size=2&fields=pid&from=3']);
            });

            it.each([
                ['native', ['assignment', 'job_id', 'ex_id', 'node_id', 'pid']],
                ['kubernetesV2', ['assignment', 'job_id', 'ex_id', 'node_id', 'pod_name', 'image']],
            ])('should print v1\'s default columns on %s', async (clusterType, columns) => {
                context.sysconfig.teraslice.cluster_manager_type = clusterType;

                const response = await requestText('/txt/workers');

                expect(parseTable(response.body).rows[0]).toEqual(columns);
            });
        });

        describe('GET /v2/txt/nodes', () => {
            it('should sort by node_id and print active as a count', async () => {
                const response = await requestText('/txt/nodes');
                const { rows } = parseTable(response.body);

                expect(rows[0]).toEqual(['node_id', 'state', 'hostname', 'total', 'active', 'pid', 'teraslice_version', 'node_version']);
                expect(rows.slice(2)).toEqual([
                    ['node-a', 'connected', 'host', '10', '1', '1', 'v3.0.0', 'v24'],
                    ['node-b', 'connected', 'host', '10', '2', '1', 'v3.0.0', 'v24'],
                ]);
            });

            it('should page the sorted nodes', async () => {
                const response = await requestText('/txt/nodes', { from: '1' });

                expect(firstColumn(response.body)).toEqual(['node-b']);
                expect(response.headers['x-total-count']).toBe('2');
            });

            it('should get the next page with the footer\'s next line as the whole query', async () => {
                /** The footer's `next` line, without `next: ?` */
                function nextLine(text: string) {
                    const line = parseTable(text).footer.find((l) => l.startsWith('next: ?'));
                    return line?.slice('next: ?'.length);
                }

                // the query goes in the path, so it's sent as written, like curl does
                const first = await request(
                    'GET', '/v2/txt/nodes?from=0&size=1&fields=node_id,state', { responseType: 'text' }
                );
                const firstNext = nextLine(first.body);
                expect(firstNext).toBe('size=1&fields=node_id,state&from=1');

                // sent as it is, the old from is replaced, not repeated
                const second = await request('GET', `/v2/txt/nodes?${firstNext}`, {
                    responseType: 'text'
                });
                expect(second.statusCode).toBe(200);
                expect(parseTable(second.body).rows.slice(2)).toEqual([['node-b', 'connected']]);
                expect(nextLine(second.body)).toBeUndefined();
            });
        });

        describe('GET /v2/txt/controllers', () => {
            it('should print v1\'s default columns, sorted by ex_id', async () => {
                const response = await requestText('/txt/controllers');
                const { rows } = parseTable(response.body);

                expect(rows[0]).toEqual(['name', 'job_id', 'workers_available', 'workers_active', 'failed', 'queued', 'processed']);
                expect(rows.slice(2)).toEqual([
                    ['job-a', 'job-1', '1', '2', '0', '3', '4'],
                    ['job-b', 'job-1', '1', '2', '0', '3', '4'],
                ]);
            });

            it('should page the sorted controllers', async () => {
                const response = await requestText('/txt/controllers', { size: '1' });

                expect(firstColumn(response.body)).toEqual(['job-a']);
                expect(parseTable(response.body).footer).toEqual(['Showing 1-1 of 2', 'next: ?size=1&from=1']);
            });
        });

        it('should print an empty page as the column names and the footer', async () => {
            getControllerStats.mockResolvedValue([]);

            const response = await requestText('/txt/controllers');
            const { rows, footer } = parseTable(response.body);

            expect(rows[0]).toEqual(['name', 'job_id', 'workers_available', 'workers_active', 'failed', 'queued', 'processed']);
            expect(footer).toEqual(['Showing 0 of 0']);
        });

        describe('fields', () => {
            it.each([
                ['/txt/jobs', 'job_id,name,active,lifecycle,slicers,workers,_created,_updated,_deleted_on'],
                ['/txt/ex', 'name,lifecycle,slicers,workers,_status,ex_id,job_id,_created,_updated,_deleted_on'],
                ['/txt/workers', 'assignment,job_id,ex_id,node_id,hostname,pid,pod_name,image,worker_id'],
                ['/txt/nodes', 'node_id,state,hostname,total,active,pid,teraslice_version,node_version'],
                ['/txt/controllers', 'name,job_id,workers_available,workers_active,failed,queued,processed'],
            ])('%s should accept its default columns', async (path, fields) => {
                const response = await requestText(path, { fields });

                expect(response.statusCode).toEqual(200);
            });

            it.each([
                '/txt/jobs', '/txt/ex', '/txt/workers', '/txt/nodes', '/txt/controllers',
            ])('%s should reject an unknown field', async (path) => {
                const response = await request('GET', `/v2${path}`, { searchParams: { fields: 'foo,bar' } });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toInclude('Unknown fields "foo", "bar". Expected fields of');
            });

            it.each([
                'ex._status',
                'operations.0._op',
                'env_vars.FOO',
            ])('should accept the nested path %s', async (fields) => {
                const response = await requestText('/txt/jobs', { fields });

                expect(response.statusCode).toEqual(200);
            });

            it.each([
                'ex.foo',
                'name.length',
                'toString',
                'ex.toString',
            ])('should reject the path %s', async (fields) => {
                const response = await request('GET', '/v2/txt/jobs', { searchParams: { fields } });

                expect(response.statusCode).toEqual(400);
                expect(response.body.message).toInclude(`Unknown field "${fields}"`);
            });

            it('should reject a nested path on nodes\' active count', async () => {
                const response = await requestText('/txt/nodes', { fields: 'active.0' });

                expect(response.statusCode).toEqual(400);
            });
        });
    });
});
