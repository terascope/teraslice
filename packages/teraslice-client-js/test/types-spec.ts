import 'jest-extended';
import type { Teraslice } from '@terascope/types';
import {
    TerasliceClient, Cluster, Job, Ex, ClientConfig, ApiVersion
} from '../src/index.js';

/**
 * Compile-time checks that the response types follow `apiVersion`.
 * typescript fails the build if one is wrong;
 */

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
    ? true
    : false;

function assertType<T extends true>(_check?: T): void {}

type Result<F extends (...args: any[]) => Promise<unknown>> = Awaited<ReturnType<F>>;

describe('response types', () => {
    const baseUrl = 'http://teraslice.example.dev';
    const v1 = new TerasliceClient({ baseUrl });
    const _v1Explicit = new TerasliceClient({ baseUrl, apiVersion: 'v1' });
    const v2 = new TerasliceClient({ baseUrl, apiVersion: 'v2' });
    const _v2Slash = new TerasliceClient({ baseUrl, apiVersion: '/v2' });

    it('infers the version from apiVersion', () => {
        assertType<Equals<typeof v1, TerasliceClient<'v1'>>>();
        assertType<Equals<typeof _v1Explicit, TerasliceClient<'v1'>>>();
        assertType<Equals<typeof v2, TerasliceClient<'v2'>>>();
        assertType<Equals<typeof _v2Slash, TerasliceClient<'v2'>>>();
        assertType<Equals<typeof v2.cluster, Cluster<'v2'>>>();
        expect(v2.cluster).toBeInstanceOf(Cluster);
    });

    it('returns the v1 types without apiVersion', () => {
        assertType<Equals<
            Result<typeof v1.cluster.stats>, Teraslice.Api.V1.ClusterStats
        >>();
        assertType<Equals<
            Result<typeof v1.cluster.controllers>, Teraslice.Api.V1.ExecutionList
        >>();
        assertType<Equals<Result<typeof v1.jobs.list>, Teraslice.JobConfig[]>>();
        assertType<Equals<Result<typeof v1.assets.list>, Teraslice.AssetRecord[]>>();
        assertType<Equals<
            Result<typeof v1.executions.list>, Teraslice.ExecutionConfig[]
        >>();
        expect(v1.cluster).toBeInstanceOf(Cluster);
    });

    it('returns the v2 types with apiVersion v2', () => {
        assertType<Equals<
            Result<typeof v2.cluster.info>, Teraslice.Api.V2.ClusterInfo
        >>();
        assertType<Equals<
            Result<typeof v2.cluster.stats>, Teraslice.Api.V2.ClusterStats
        >>();
        assertType<Equals<
            Result<typeof v2.cluster.state>, Teraslice.Api.V2.ClusterState
        >>();
        assertType<Equals<
            Result<typeof v2.cluster.controllers>, Teraslice.Api.V2.ControllerStatsList
        >>();
        assertType<Equals<
            Result<typeof v2.jobs.list>, Teraslice.Api.V2.JobWithExecution[]
        >>();
        assertType<Equals<
            Result<typeof v2.assets.list>, Teraslice.Api.V2.AssetRecord[]
        >>();
        assertType<Equals<
            Result<typeof v2.executions.list>, Teraslice.Api.V2.ExecutionRecord[]
        >>();
        expect(v2.cluster).toBeInstanceOf(Cluster);
    });

    it('keeps the version on the Job and Ex it creates', () => {
        const job = v2.jobs.wrap('some-job');
        const ex = v2.executions.wrap('some-ex');

        assertType<Equals<typeof job, Job<'v2'>>>();
        assertType<Equals<typeof ex, Ex<'v2'>>>();
        assertType<Equals<Result<typeof v2.jobs.submit>, Job<'v2'>>>();
        assertType<Equals<Result<typeof ex.recover>, Ex<'v2'>>>();

        assertType<Equals<Result<typeof job.stop>, Teraslice.Api.V2.StopJobResult>>();
        assertType<Equals<Result<typeof job.start>, Teraslice.Api.V2.NewExecution>>();
        assertType<Equals<Result<typeof job.deleteJob>, Teraslice.Api.V2.JobRecord>>();
        assertType<Equals<
            Result<typeof job.errors>, Teraslice.Api.V2.SliceStateRecord[]
        >>();
        assertType<Equals<
            Result<typeof ex.config>, Teraslice.Api.V2.ExecutionRecord
        >>();
        assertType<Equals<
            Result<typeof ex.controller>, Teraslice.Api.V2.ControllerStatsList
        >>();

        const _v1Job = v1.jobs.wrap('some-job');
        assertType<Equals<Result<typeof _v1Job.stop>, Teraslice.Api.V1.ApiStoppedResponse>>();

        // the id itself, on either version
        assertType<Equals<Result<typeof _v1Job.exId>, string>>();
        assertType<Equals<Result<typeof job.exId>, string>>();

        expect(job).toBeInstanceOf(Job);
        expect(ex).toBeInstanceOf(Ex);
    });

    it('returns either version\'s type when apiVersion is only known at runtime', () => {
        const config: ClientConfig = { baseUrl, apiVersion: 'v2' };
        const client = new TerasliceClient(config);

        assertType<Equals<typeof client, TerasliceClient<ApiVersion>>>();
        assertType<Equals<
            Result<typeof client.cluster.stats>,
            Teraslice.Api.V1.ClusterStats | Teraslice.Api.V2.ClusterStats
        >>();
        expect(client.cluster).toBeInstanceOf(Cluster);
    });

    it('rejects v1-only fields on a v2 client', async () => {
        const read = async () => {
            const stats = await v2.cluster.stats();
            // @ts-expect-error v2 /cluster/stats has no `slicer`
            return stats.slicer;
        };
        expect(read).toBeFunction();
    });
});

/**
 * Compile-time checks that the query types follow `apiVersion`. The calls
 * are in functions that are never run, so no request is made.
 */
describe('query types', () => {
    const baseUrl = 'http://teraslice.example.dev';
    const v1 = new TerasliceClient({ baseUrl });
    const v2 = new TerasliceClient({ baseUrl, apiVersion: 'v2' });
    const v1Job = v1.jobs.wrap('some-job');
    const v2Job = v2.jobs.wrap('some-job');
    const v2Ex = v2.executions.wrap('some-ex');

    it('keeps the v1 query types without apiVersion', () => {
        assertType<Equals<
            Parameters<typeof v1Job.stop>[0], Teraslice.Api.V1.StopQuery | undefined
        >>();
        assertType<Equals<
            Parameters<typeof v1.jobs.list>[0], Teraslice.Api.V1.JobSearchParams | undefined
        >>();

        const calls = () => [
            // v1's SearchQuery takes any key
            v1.assets.list({ anything: 1 }),
            v1Job.pause({ anything: 1 }),
            v1.cluster.connectors({ groupBy: 'name' }),
            v1.executions.errors({ size: 10 }),
            // @ts-expect-error v1 /_stop has no `force`
            v1Job.stop({ force: true }),
        ];
        expect(calls).toBeFunction();
    });

    it('takes the v2 route\'s params with apiVersion v2', () => {
        const calls = () => [
            v2Job.stop({ force: true, blocking: false, timeout: 1000 }),
            v2.jobs.list({ filter: 'name:"my-job"', ex: '_status', deleted: true }),
            v2.jobs.listPage({ active: true, size: 10 }),
            v2.cluster.connectors({ groupBy: 'type' }),
            v2Job.tap({ size: 5 }),
            v2Ex.tap({ size: 'all' }),
            v2Ex.tap({ size: '5' }),
            v2.assets.upload('zip', { blocking: false }),
            v2.executions.list('running'),
            v2.executions.list({ status: 'running,failed', size: 10 }),
            v2.executions.errors('some-ex', { size: 10 }),
            v2Job.pause(),
            v2Job.pause({}),
        ];
        expect(calls).toBeFunction();
    });

    it('rejects params a v2 route would answer with a 400', () => {
        const calls = () => [
            // @ts-expect-error v2 /_pause takes no query params
            v2Job.pause({ anything: 1 }),
            // @ts-expect-error v2 /_start takes no query params
            v2Job.start({ anything: 1 }),
            // @ts-expect-error v2 GET /assets has no `anything` param
            v2.assets.list({ anything: 1 }),
            // @ts-expect-error v2 only groups connectors by `type`
            v2.cluster.connectors({ groupBy: 'name' }),
            // @ts-expect-error v2 needs an exId to get execution errors
            v2.executions.errors({ size: 10 }),
            // @ts-expect-error v2 /_stop has no `cleanup` param
            v2Ex.stop({ cleanup: 'all' }),
        ];
        expect(calls).toBeFunction();
    });
});
