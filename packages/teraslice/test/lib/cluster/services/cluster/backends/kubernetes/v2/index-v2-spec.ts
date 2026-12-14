import { jest } from '@jest/globals';
import { debugLogger } from '@terascope/core-utils';
import { KubernetesClusterBackendV2 } from '../../../../../../../../src/lib/cluster/services/cluster/backends/kubernetesV2/index.js';

const logger = debugLogger('kubernetes-backend-v2-spec');

describe('KubernetesClusterBackendV2', () => {
    const nodeStateInterval = 20;
    let backend: KubernetesClusterBackendV2;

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
    });

    afterEach(async () => {
        await backend.shutdown();
        jest.restoreAllMocks();
    });

    describe('->initialize', () => {
        it('fetches the cluster state when the k8s API is connected', async () => {
            jest.spyOn(backend.k8s, 'verifyConnection').mockResolvedValue(true);
            const listSpy = jest.spyOn(backend.k8s, 'list')
                .mockResolvedValue({ items: [] } as any);

            await backend.initialize();

            expect(listSpy).toHaveBeenCalledTimes(1);
        });

        it('finishes without throwing when the k8s API is down', async () => {
            jest.spyOn(backend.k8s, 'verifyConnection').mockResolvedValue(false);
            const listSpy = jest.spyOn(backend.k8s, 'list')
                .mockRejectedValue(new Error('fetch failed'));
            const warnSpy = jest.spyOn(logger, 'warn');

            await expect(backend.initialize()).resolves.toBeUndefined();

            expect(listSpy).not.toHaveBeenCalled();
            expect(warnSpy).toHaveBeenCalledWith(
                expect.stringContaining('continuing startup without the k8s API')
            );
        });

        it('starts the cluster state poll when the k8s API is down', async () => {
            jest.spyOn(backend.k8s, 'verifyConnection').mockResolvedValue(false);
            const listSpy = jest.spyOn(backend.k8s, 'list')
                .mockRejectedValue(new Error('fetch failed'));

            await backend.initialize();
            await new Promise((resolve) => setTimeout(resolve, nodeStateInterval * 3));

            expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
        });
    });
});
