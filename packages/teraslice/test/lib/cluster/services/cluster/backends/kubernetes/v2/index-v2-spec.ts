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
    const clientVersion = 'v' + createRequire(import.meta.url)('@kubernetes/client-node/package.json').version;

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

        it('becomes available from a later poll once the k8s API is back', async () => {
            listSpy.mockRejectedValue(networkError);
            await backend.initialize();
            expect(() => backend.assertAvailable()).toThrow(expect.objectContaining({
                statusCode: 503,
                message: 'k8s API unavailable: connect ECONNREFUSED 10.96.0.1:443'
            }));

            listSpy.mockResolvedValue(podList(runningPod('pod1', '192.168.0.1')));
            const deadline = Date.now() + 5000;
            while (!backend.k8s.connected && Date.now() < deadline) {
                await new Promise((resolve) => setTimeout(resolve, nodeStateInterval));
            }

            expect(() => backend.assertAvailable()).not.toThrow();
            expect(backend.getClusterState()['192.168.0.1'].active).toHaveLength(1);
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
            expect(clientVersion).toMatch(/^v\d+\.\d+\.\d+/);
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

    describe('->listExIdsForJobId', () => {
        /** a k8s resource labeled with the execution that owns it */
        function k8sResource(exId?: string) {
            return { metadata: { labels: exId ? { 'teraslice.terascope.io/exId': exId } : {} } };
        }

        it('returns the unique exIds across every resource type for the job', async () => {
            const itemsByType: Record<string, any[]> = {
                pods: [k8sResource('ex-0'), k8sResource('ex-0')],
                deployments: [k8sResource('ex-9'), k8sResource()],
                services: [{ metadata: {} }],
                jobs: [k8sResource('ex-0')],
                replicasets: [],
            };
            const listSpy = jest.spyOn(backend.k8s, 'list')
                .mockImplementation(
                    async (_selector, type) => ({ items: itemsByType[type] }) as any
                );

            await expect(backend.listExIdsForJobId('job1')).resolves.toEqual(['ex-0', 'ex-9']);
            expect(listSpy).toHaveBeenCalledTimes(5);
            expect(listSpy).toHaveBeenCalledWith('teraslice.terascope.io/jobId=job1', 'pods');
        });

        it('returns an empty array when the job has no resources', async () => {
            jest.spyOn(backend.k8s, 'list').mockResolvedValue({ items: [] } as any);

            await expect(backend.listExIdsForJobId('job1')).resolves.toEqual([]);
        });
    });
});
