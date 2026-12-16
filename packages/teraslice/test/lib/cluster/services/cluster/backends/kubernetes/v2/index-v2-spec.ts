import { createRequire } from 'node:module';
import { V1Pod, V1PodList } from '@kubernetes/client-node';
import { jest } from '@jest/globals';
import { debugLogger } from '@terascope/core-utils';
import { KubernetesClusterBackendV2 } from '../../../../../../../../src/lib/cluster/services/cluster/backends/kubernetesV2/index.js';

const logger = debugLogger('kubernetes-backend-v2-spec');

function runningPod(name: string, hostIP: string) {
    return Object.assign(new V1Pod(), {
        metadata: {
            name,
            labels: {
                'app.kubernetes.io/component': 'worker',
                'teraslice.terascope.io/exId': 'ex1',
                'teraslice.terascope.io/jobId': 'job1'
            }
        },
        spec: { containers: [{ name: 'teraslice', image: 'teraslice:test' }] },
        status: { phase: 'Running', hostIP, podIP: '10.0.0.1' }
    });
}

function podList(...items: V1Pod[]): V1PodList {
    return { kind: 'PodList', items };
}

const networkError = new TypeError('fetch failed', {
    cause: Object.assign(new Error('connect ECONNREFUSED 10.96.0.1:443'), { code: 'ECONNREFUSED' })
});

describe('KubernetesClusterBackendV2', () => {
    const nodeStateInterval = 20;
    let backend: KubernetesClusterBackendV2;
    let versionSpy: jest.SpiedFunction<typeof backend.k8s.k8sVersionApi.getCode>;
    const clientVersion = createRequire(import.meta.url)('@kubernetes/client-node/package.json').version;

    beforeEach(() => {
        const context = {
            sysconfig: {
                teraslice: {
                    name: 'ts-test',
                    kubernetes_namespace: 'default',
                    kubernetes_api_poll_delay: 1,
                    node_state_interval: nodeStateInterval
                }
            },
            apis: {
                foundation: { makeLogger: () => logger }
            }
        } as any;
        const clusterMasterServer = { onClientOnline: () => {} };

        backend = new KubernetesClusterBackendV2(context, clusterMasterServer);
        // the backend loads the local kubeconfig, never let a test reach that cluster
        versionSpy = jest.spyOn(backend.k8s.k8sVersionApi, 'getCode')
            .mockResolvedValue({ gitVersion: 'v1.31.2' } as any);
    });

    afterEach(async () => {
        await backend.shutdown();
        jest.restoreAllMocks();
    });

    describe('->initialize', () => {
        let listSpy: jest.SpiedFunction<typeof backend.k8s.k8sCoreV1Api.listNamespacedPod>;

        beforeEach(() => {
            listSpy = jest.spyOn(backend.k8s.k8sCoreV1Api, 'listNamespacedPod');
        });

        it('fetches the cluster state with one request when the k8s API is connected', async () => {
            listSpy.mockResolvedValue(podList(runningPod('pod1', '192.168.0.1')));
            const warnSpy = jest.spyOn(logger, 'warn');

            await backend.initialize();

            expect(listSpy).toHaveBeenCalledTimes(1);
            expect(backend.k8s.connected).toBe(true);
            expect(backend.getClusterState()['192.168.0.1'].active).toHaveLength(1);
            expect(warnSpy).not.toHaveBeenCalled();
        });

        it('finishes without throwing when the k8s API is down', async () => {
            listSpy.mockRejectedValue(networkError);
            const warnSpy = jest.spyOn(logger, 'warn');

            await expect(backend.initialize()).resolves.toBeUndefined();

            expect(backend.k8s.connected).toBe(false);
            expect(warnSpy).toHaveBeenCalledWith(
                expect.stringContaining('continuing startup without the k8s API')
            );
        });

        it('starts the cluster state poll when the k8s API is down', async () => {
            listSpy.mockRejectedValue(networkError);

            await backend.initialize();
            const callsAtStartup = listSpy.mock.calls.length;
            await new Promise((resolve) => setTimeout(resolve, nodeStateInterval * 3));

            expect(listSpy.mock.calls.length).toBeGreaterThan(callsAtStartup);
        });
    });

    describe('->_getClusterState', () => {
        const getClusterState = () => (backend as any)._getClusterState() as Promise<void>;
        let listSpy: jest.SpiedFunction<typeof backend.k8s.k8sCoreV1Api.listNamespacedPod>;

        beforeEach(() => {
            listSpy = jest.spyOn(backend.k8s.k8sCoreV1Api, 'listNamespacedPod');
        });

        it('sets connected and builds the cluster state on success', async () => {
            listSpy.mockResolvedValue(podList(runningPod('pod1', '192.168.0.1')));

            await getClusterState();

            expect(backend.k8s.connected).toBe(true);
            expect(backend.k8s.disconnectedSince).toBeNull();
            expect(backend.getClusterState()['192.168.0.1'].active).toHaveLength(1);
        });

        it('sets disconnected and keeps the last known cluster state on failure', async () => {
            listSpy.mockResolvedValueOnce(podList(runningPod('pod1', '192.168.0.1')));
            await getClusterState();
            const lastState = backend.getClusterState();

            listSpy.mockRejectedValue(networkError);
            await expect(getClusterState()).resolves.toBeUndefined();

            expect(backend.k8s.connected).toBe(false);
            expect(backend.k8s.lastConnectionError).toBe('connect ECONNREFUSED 10.96.0.1:443');
            expect(backend.getClusterState()).toEqual(lastState);
        });

        it('keeps disconnectedSince from the first failure until it reconnects', async () => {
            listSpy.mockRejectedValue(networkError);

            const before = Date.now();
            await getClusterState();
            const since = backend.k8s.disconnectedSince;
            expect(since).toBeInstanceOf(Date);
            expect(since!.getTime()).toBeGreaterThanOrEqual(before);

            await getClusterState();
            expect(backend.k8s.disconnectedSince).toBe(since);

            listSpy.mockResolvedValue(podList());
            await getClusterState();
            expect(backend.k8s.connected).toBe(true);
            expect(backend.k8s.disconnectedSince).toBeNull();
        });

        it('warns only when the connection drops, not on every failed poll', async () => {
            const warnSpy = jest.spyOn(logger, 'warn');
            const errorSpy = jest.spyOn(logger, 'error');
            listSpy.mockRejectedValue(networkError);

            await getClusterState();
            await getClusterState();
            await getClusterState();

            expect(warnSpy).toHaveBeenCalledTimes(1);
            expect(errorSpy).not.toHaveBeenCalled();
        });

        it('sets disconnected on a 403 without retrying', async () => {
            listSpy.mockRejectedValue(Object.assign(new Error('HTTP-Code: 403'), { code: 403 }));

            await getClusterState();

            expect(listSpy).toHaveBeenCalledTimes(1);
            expect(backend.k8s.connected).toBe(false);
            expect(backend.k8s.lastConnectionError).toBe('HTTP-Code: 403');
        });

        it('stays connected when the response cannot be converted', async () => {
            // a pod without status fails convertToTSResourceList
            const badPod = Object.assign(new V1Pod(), { metadata: { name: 'bad' } });
            listSpy.mockResolvedValue(podList(badPod));
            const errorSpy = jest.spyOn(logger, 'error');

            await expect(getClusterState()).resolves.toBeUndefined();

            expect(backend.k8s.connected).toBe(true);
            expect(errorSpy).toHaveBeenCalled();
        });
    });

    describe('->getConnectionStatus', () => {
        const getClusterState = () => (backend as any)._getClusterState() as Promise<void>;
        let listSpy: jest.SpiedFunction<typeof backend.k8s.k8sCoreV1Api.listNamespacedPod>;

        beforeEach(() => {
            listSpy = jest.spyOn(backend.k8s.k8sCoreV1Api, 'listNamespacedPod');
        });

        it('returns connected with null outage fields while connected', async () => {
            listSpy.mockResolvedValue(podList());
            await getClusterState();

            expect(backend.getConnectionStatus()).toEqual({
                connected: true,
                disconnected_since: null,
                disconnected_seconds: null,
                last_error: null,
                last_checked: backend.k8s.lastCheckedAt!.toISOString(),
                namespace: 'default',
                server_version: 'v1.31.2',
                client_version: clientVersion,
            });
        });

        it('returns the root cause as last_error while disconnected, and null after a reconnect', async () => {
            listSpy.mockRejectedValue(networkError);
            await getClusterState();
            expect(backend.getConnectionStatus().last_error).toBe('connect ECONNREFUSED 10.96.0.1:443');

            listSpy.mockResolvedValue(podList());
            await getClusterState();
            expect(backend.getConnectionStatus().last_error).toBeNull();
        });

        it('updates last_checked on every check, whatever its result', async () => {
            expect(backend.getConnectionStatus().last_checked).toBeNull();

            listSpy.mockRejectedValue(networkError);
            await getClusterState();
            const failed = backend.k8s.lastCheckedAt!;
            expect(backend.getConnectionStatus().last_checked).toBe(failed.toISOString());

            await new Promise((resolve) => setTimeout(resolve, 5));
            listSpy.mockResolvedValue(podList());
            await getClusterState();
            expect(backend.k8s.lastCheckedAt!.getTime()).toBeGreaterThan(failed.getTime());
            expect(backend.getConnectionStatus().last_checked)
                .toBe(backend.k8s.lastCheckedAt!.toISOString());
        });

        it('has the client version and no server version before the first check', () => {
            expect(clientVersion).toMatch(/^\d+\.\d+\.\d+/);
            expect(backend.getConnectionStatus()).toMatchObject({
                server_version: null,
                client_version: clientVersion,
            });
        });

        it('fetches the server version when the connection comes up, not on every poll', async () => {
            listSpy.mockResolvedValue(podList());
            await getClusterState();
            await getClusterState();
            expect(versionSpy).toHaveBeenCalledTimes(1);

            listSpy.mockRejectedValue(networkError);
            await getClusterState();
            expect(backend.getConnectionStatus()).toMatchObject({
                connected: false,
                server_version: 'v1.31.2',
            });

            // the cluster was upgraded during the outage
            versionSpy.mockResolvedValue({ gitVersion: 'v1.32.0' } as any);
            listSpy.mockResolvedValue(podList());
            await getClusterState();
            expect(versionSpy).toHaveBeenCalledTimes(2);
            expect(backend.getConnectionStatus().server_version).toBe('v1.32.0');
        });

        it('stays connected and keeps the last server version when the version request fails', async () => {
            listSpy.mockResolvedValue(podList());
            await getClusterState();

            listSpy.mockRejectedValue(networkError);
            await getClusterState();
            expect(backend.k8s.connected).toBe(false);

            versionSpy.mockRejectedValue(networkError);
            listSpy.mockResolvedValue(podList());
            await getClusterState();

            expect(versionSpy).toHaveBeenCalledTimes(2);
            expect(backend.getConnectionStatus()).toMatchObject({
                connected: true,
                server_version: 'v1.31.2',
            });
        });

        it('keeps disconnected_since across failed polls and clears it after a reconnect', async () => {
            listSpy.mockRejectedValue(networkError);
            await getClusterState();
            const first = backend.getConnectionStatus();

            expect(first.connected).toBe(false);
            expect(first.disconnected_since).toBe(backend.k8s.disconnectedSince!.toISOString());
            expect(first.disconnected_seconds).toBeGreaterThanOrEqual(0);

            await getClusterState();
            expect(backend.getConnectionStatus().disconnected_since).toBe(first.disconnected_since);

            listSpy.mockResolvedValue(podList());
            await getClusterState();
            expect(backend.getConnectionStatus()).toMatchObject({
                connected: true,
                disconnected_since: null,
                disconnected_seconds: null,
            });
        });

        it('counts disconnected_seconds from disconnected_since', () => {
            backend.k8s.connected = false;
            backend.k8s.disconnectedSince = new Date(Date.now() - 90_500);

            expect(backend.getConnectionStatus().disconnected_seconds).toBe(90);
        });
    });

    describe('when the k8s API is disconnected', () => {
        const execution = { ex_id: 'ex1', job_id: 'job1' } as any;
        const guardedCalls: [string, () => Promise<unknown>][] = [
            ['allocateSlicer', () => backend.allocateSlicer(execution)],
            ['allocateWorkers', () => backend.allocateWorkers(execution)],
            ['addWorkers', () => backend.addWorkers(execution, 1)],
            ['removeWorkers', () => backend.removeWorkers('ex1', 1)],
            ['setWorkers', () => backend.setWorkers(execution, 1)],
            ['stopExecution', () => backend.stopExecution('ex1', { force: true })],
            ['listResourcesForJobId', () => backend.listResourcesForJobId('job1')],
        ];

        let apiSpies: jest.SpiedFunction<any>[];

        beforeEach(() => {
            backend.k8s.markDisconnected(networkError);
            // fail the test if any k8s client is called
            apiSpies = [
                backend.k8s.k8sCoreV1Api,
                backend.k8s.k8sAppsV1Api,
                backend.k8s.k8sBatchV1Api,
                backend.k8s.k8sVersionApi
            ].flatMap((api) => {
                const proto = Object.getPrototypeOf(api);
                return Object.getOwnPropertyNames(proto)
                    .filter((name) => name !== 'constructor' && typeof proto[name] === 'function')
                    .map((name) => jest.spyOn(api as any, name)
                        .mockRejectedValue(new Error(`unexpected k8s call: ${name}`)));
            });
        });

        it.each(guardedCalls)('%s throws a 503 without calling the k8s API', async (_name, call) => {
            await expect(call()).rejects.toMatchObject({
                statusCode: 503,
                message: 'k8s API unavailable: connect ECONNREFUSED 10.96.0.1:443'
            });

            for (const spy of apiSpies) {
                expect(spy).not.toHaveBeenCalled();
            }
        });

        it('assertAvailable throws a 503, and stops throwing once reconnected', () => {
            expect(() => backend.assertAvailable()).toThrow(expect.objectContaining({
                statusCode: 503,
                message: 'k8s API unavailable: connect ECONNREFUSED 10.96.0.1:443'
            }));

            backend.k8s.markConnected();
            expect(() => backend.assertAvailable()).not.toThrow();
        });

        it('readyForAllocation is false, and true again once reconnected', () => {
            expect(backend.readyForAllocation()).toBeFalse();

            backend.k8s.markConnected();
            expect(backend.readyForAllocation()).toBeTrue();
        });
    });
});
