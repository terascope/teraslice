import {
    V1Deployment, V1Job, V1Pod,
    V1ReplicaSet, V1Service, V1Status
} from '@kubernetes/client-node';
import { jest } from '@jest/globals';
import nock from 'nock';
import { debugLogger, TSError } from '@terascope/core-utils';
import { K8s } from '../../../../../../../../src/lib/cluster/services/cluster/backends/kubernetesV2/k8s.js';

const logger = debugLogger('k8s-v2-spec');

const _url = 'http://mock.kube.api';
// const _url = 'https://192.168.99.100:8443';

describe('k8s', () => {
    let k8s: K8s;

    const job = Object.assign(new V1Job(), {
        apiVersion: '1.0.0',
        kind: 'Job',
        metadata: {
            labels: {
                'app.kubernetes.io/name': 'teraslice'
            },
            name: 'testJob1',
            uid: 'uid1'
        },
        spec: {
            template: {
                metadata: {
                    labels: {
                        'app.kubernetes.io/name': 'teraslice'
                    },
                },
                spec: {
                    containers: [{
                        volumeMounts: []
                    }],
                    volumes: []
                }
            },
            selector: {
                matchLabels: {
                    'app.kubernetes.io/component': 'execution_controller'
                }
            }
        }
    });

    const testPod1 = Object.assign(new V1Pod(), {
        apiVersion: 'v1',
        kind: 'Pod',
        metadata: { name: 'testPod1' },
        status: {}
    });

    const testPod2 = Object.assign(new V1Pod(), {
        apiVersion: 'v1',
        kind: 'Pod',
        metadata: { name: 'testPod2' },
        status: {}
    });

    const service = Object.assign(new V1Service(), {
        kind: 'Service',
        metadata: {
            name: 'service1'
        },
        spec: {
            selector: {
                'app.kubernetes.io/component': 'execution_controller'
            },
            ports: [
                { port: 45680 }
            ]
        }
    });

    const deployment = Object.assign(new V1Deployment(), {
        apiVersion: 'v1',
        kind: 'Deployment',
        metadata: {
            labels: {
                'app.kubernetes.io/name': 'teraslice'
            },
            name: 'dname'
        },
        spec: {
            replicas: 5,
            template: {
                metadata: {
                    labels: {
                        'app.kubernetes.io/name': 'teraslice'
                    },
                },
                spec: {
                    volumes: [{ name: 'volume1' }],
                    containers: [{
                        volumeMounts: [],
                    }]
                }
            },
            selector: {}
        },
        status: {}
    });

    const replicaSet = Object.assign(new V1ReplicaSet(), {
        kind: 'ReplicaSet',
        metadata: {
            name: 'replicaset1'
        },
        status: {}

    });

    const status = {
        apiVersion: 'v1',
        details: {
            group: 'batch',
            kind: 'jobs',
            name: 'testJob1',
            uid: 'f29935a1-9f36-4104-a840-f6534d7f2ef8'
        },
        kind: 'Status',
        status: 'Success'
    };

    const apiException = {
        'HTTP-Code': 400,
        Message: 'Unknown API Status Code!',
        Body: { statusCode: 400 },
        Headers: { 'content-type': 'application/json' }
    };

    beforeEach(async () => {
        nock(_url)
            .get('/api/v1/namespaces')
            .reply(200, {
                kind: 'NamespaceList',
                apiVersion: 'v1',
                metadata: {
                    selfLink: '/api/v1/namespaces',
                    resourceVersion: '1961000'
                },
                items: [
                    {
                        metadata: {
                            name: 'default'
                        }
                    }
                ]
            });

        const clientConfig = {
            clusters: [{
                name: 'cluster',
                server: _url,
                skipTLSVerify: true
            }],
            users: [{
                name: 'admin',
                password: 'fakepass'
            }],
            contexts: [{
                name: 'context',
                user: 'user',
                cluster: 'cluster'
            }],
            currentContext: 'context'
        };

        k8s = new K8s(logger, clientConfig, null, 1);
    });

    afterEach(() => {
        nock.cleanAll();
    });

    it('can get the "default" namespace', async () => {
        const namespaces = await k8s.getNamespaces();
        expect(namespaces.items[0].metadata?.name).toEqual('default');
    });

    describe('->tryListPods', () => {
        const podsPath = '/api/v1/namespaces/default/pods';
        const podList = { kind: 'PodList', items: [] };
        const selector = 'app=teraslice';
        const list = () => k8s.tryListPods(selector);

        let warnSpy: jest.SpiedFunction<typeof logger.warn>;
        let versionScope: nock.Scope;

        beforeEach(() => {
            warnSpy = jest.spyOn(logger, 'warn');
            versionScope = nock(_url)
                .get('/version')
                .reply(200, { major: '1', minor: '31', gitVersion: 'v1.31.2' })
                .persist();
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        it('returns the pods and sets connected when the request succeeds', async () => {
            const scope = nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(200, { kind: 'PodList', items: [testPod1] });

            const result = await list();

            expect(result?.items[0].metadata?.name).toBe('testPod1');
            expect(scope.isDone()).toBe(true);
            expect(k8s.connected).toBe(true);
            expect(k8s.lastConnectionError).toBeNull();
        });

        it('retries on a server error and then sets connected', async () => {
            const scope = nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(503, { kind: 'Status', code: 503 })
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(200, podList);

            await expect(list()).resolves.toEqual(podList);
            expect(scope.isDone()).toBe(true);
            expect(k8s.connected).toBe(true);
        });

        it('returns null and sets disconnected after exhausting retries', async () => {
            nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .times(2)
                .reply(503, { kind: 'Status', code: 503 });
            const spy = jest.spyOn(k8s.k8sCoreV1Api, 'listNamespacedPod');

            await expect(list()).resolves.toBeNull();
            expect(spy).toHaveBeenCalledTimes(2);
            expect(k8s.connected).toBe(false);
            expect(k8s.lastConnectionError).toMatch(/^HTTP-Code: 503/);
            expect(k8s.disconnectedSince).toBeInstanceOf(Date);
            expect(warnSpy).toHaveBeenCalledTimes(1);
        });

        it('warns with the network error cause', async () => {
            // the shape undici's fetch rejects with when a connection times out
            const timeout = Object.assign(
                new Error('Connect Timeout Error (attempted address: 10.96.0.1:443, timeout: 10000ms)'),
                { code: 'UND_ERR_CONNECT_TIMEOUT' }
            );
            jest.spyOn(k8s.k8sCoreV1Api, 'listNamespacedPod')
                .mockRejectedValue(new TypeError('fetch failed', { cause: timeout }));

            await expect(list()).resolves.toBeNull();
            expect(warnSpy).toHaveBeenCalledWith(
                'Unable to reach k8s API at http://mock.kube.api in namespace default: '
                + 'UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error '
                + '(attempted address: 10.96.0.1:443, timeout: 10000ms)'
            );
        });

        it('warns with the response status on a 403', async () => {
            nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(403, { kind: 'Status', code: 403 });

            await expect(list()).resolves.toBeNull();
            const [msg] = warnSpy.mock.calls[0];
            expect(msg).toMatch(
                /^k8s API at http:\/\/mock\.kube\.api denied access to namespace default \(403\): HTTP-Code: 403/
            );
        });

        it('warns about the credentials on a 401', async () => {
            nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(401, { kind: 'Status', code: 401 });

            await expect(list()).resolves.toBeNull();
            const [msg] = warnSpy.mock.calls[0];
            expect(msg).toMatch(/^k8s API at http:\/\/mock\.kube\.api rejected the credentials \(401\)/);
        });

        it.each([401, 403])('does not retry on a %i response', async (code) => {
            nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .times(2)
                .reply(code, { kind: 'Status', code });
            const spy = jest.spyOn(k8s.k8sCoreV1Api, 'listNamespacedPod');

            await expect(list()).resolves.toBeNull();
            expect(spy).toHaveBeenCalledTimes(1);
            expect(k8s.connected).toBe(false);
        });

        it('goes back to connected on the next successful request', async () => {
            nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(403, { kind: 'Status', code: 403 })
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(200, podList);

            await expect(list()).resolves.toBeNull();
            await expect(list()).resolves.toEqual(podList);
            expect(k8s.connected).toBe(true);
            expect(k8s.lastConnectionError).toBeNull();
        });

        it('fetches the server version on the first success only', async () => {
            nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .times(2)
                .reply(200, podList);
            const spy = jest.spyOn(k8s.k8sVersionApi, 'getCode');

            expect(k8s.serverVersion).toBeNull();
            await list();
            await list();

            expect(versionScope.isDone()).toBe(true);
            expect(spy).toHaveBeenCalledTimes(1);
            expect(k8s.serverVersion).toBe('v1.31.2');
        });

        it('does not fetch the server version when the pod list fails', async () => {
            nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(403, { kind: 'Status', code: 403 });
            const spy = jest.spyOn(k8s.k8sVersionApi, 'getCode');

            await list();

            expect(spy).not.toHaveBeenCalled();
            expect(k8s.serverVersion).toBeNull();
        });

        it('stays connected when the server version request fails', async () => {
            nock(_url)
                .get(podsPath)
                .query({ labelSelector: selector })
                .reply(200, podList);
            jest.spyOn(k8s.k8sVersionApi, 'getCode').mockRejectedValue(new Error('HTTP-Code: 403'));

            await expect(list()).resolves.toEqual(podList);

            expect(k8s.connected).toBe(true);
            expect(k8s.serverVersion).toBeNull();
            expect(warnSpy).not.toHaveBeenCalled();
        });
    });

    describe('connection state', () => {
        const networkError = new TypeError('fetch failed', {
            cause: Object.assign(new Error('connect ECONNREFUSED 10.96.0.1:443'), { code: 'ECONNREFUSED' })
        });
        const apiError = (code: number) => Object.assign(
            new Error(`HTTP-Code: ${code}`), { code }
        );

        let infoSpy: jest.SpiedFunction<typeof logger.info>;
        let warnSpy: jest.SpiedFunction<typeof logger.warn>;

        beforeEach(() => {
            infoSpy = jest.spyOn(logger, 'info');
            warnSpy = jest.spyOn(logger, 'warn');
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        it('starts disconnected with no error', () => {
            expect(k8s.connected).toBe(false);
            expect(k8s.lastConnectionError).toBeNull();
        });

        it('logs once when connected and not again while connected', () => {
            k8s.markConnected();
            k8s.markConnected();

            expect(k8s.connected).toBe(true);
            expect(infoSpy).toHaveBeenCalledTimes(1);
            expect(infoSpy).toHaveBeenCalledWith(
                'connected to k8s API at http://mock.kube.api in namespace default'
            );
        });

        it('warns when the first check fails', () => {
            k8s.markDisconnected(networkError);

            expect(k8s.connected).toBe(false);
            expect(k8s.lastConnectionError).toBe('connect ECONNREFUSED 10.96.0.1:443');
            expect(warnSpy).toHaveBeenCalledTimes(1);
            expect(warnSpy).toHaveBeenCalledWith(
                'Unable to reach k8s API at http://mock.kube.api in namespace default: '
                + 'connect ECONNREFUSED 10.96.0.1:443'
            );
        });

        it('logs only when the flag changes', () => {
            k8s.markConnected();
            k8s.markDisconnected(networkError);
            k8s.markDisconnected(networkError);
            k8s.markConnected();
            k8s.markConnected();

            expect(warnSpy).toHaveBeenCalledTimes(1);
            expect(infoSpy).toHaveBeenCalledTimes(2);
            expect(infoSpy).toHaveBeenLastCalledWith(
                'reconnected to k8s API at http://mock.kube.api in namespace default'
            );
            expect(k8s.connected).toBe(true);
            expect(k8s.lastConnectionError).toBeNull();
        });

        it('warns again when the root cause changes while disconnected', () => {
            k8s.markDisconnected(networkError);
            k8s.markDisconnected(apiError(403));
            k8s.markDisconnected(apiError(403));

            expect(warnSpy).toHaveBeenCalledTimes(2);
            expect(warnSpy.mock.calls[1][0]).toContain('(403)');
            expect(k8s.lastConnectionError).toBe('HTTP-Code: 403');
        });

        it('names bad credentials on a 401', () => {
            k8s.markDisconnected(apiError(401));

            const [msg] = warnSpy.mock.calls[0];
            expect(msg).toMatch(/^k8s API at http:\/\/mock\.kube\.api rejected the credentials \(401\)/);
            expect(msg).toContain('without a restart');
        });

        it('names missing permissions on a 403', () => {
            k8s.markDisconnected(apiError(403));

            const [msg] = warnSpy.mock.calls[0];
            expect(msg).toMatch(/^k8s API at http:\/\/mock\.kube\.api denied access to namespace default \(403\)/);
            expect(msg).toContain('Role and RoleBinding');
            expect(msg).toContain('without a restart');
        });

        it('reads the status code from a wrapping TSError', () => {
            k8s.markDisconnected(new TSError(apiError(401), { statusCode: 401 }));

            const [msg] = warnSpy.mock.calls[0];
            expect(msg).toContain('rejected the credentials (401)');
        });

        it('goes back to connected after a 401 or 403', () => {
            k8s.markConnected();
            k8s.markDisconnected(apiError(403));
            expect(k8s.connected).toBe(false);

            k8s.markConnected();
            expect(k8s.connected).toBe(true);
            expect(k8s.lastConnectionError).toBeNull();
        });

        it('starts with no disconnectedSince', () => {
            expect(k8s.disconnectedSince).toBeNull();
        });

        it('sets disconnectedSince when the first check fails', () => {
            const before = Date.now();
            k8s.markDisconnected(networkError);

            expect(k8s.disconnectedSince).toBeInstanceOf(Date);
            expect(k8s.disconnectedSince!.getTime()).toBeGreaterThanOrEqual(before);
        });

        it('keeps disconnectedSince from the first failure of an outage', () => {
            k8s.markConnected();
            k8s.markDisconnected(networkError);
            const since = k8s.disconnectedSince;

            k8s.markDisconnected(networkError);
            k8s.markDisconnected(apiError(403));

            expect(k8s.disconnectedSince).toBe(since);
        });

        it('clears disconnectedSince on reconnect and resets it on the next outage', () => {
            k8s.markDisconnected(networkError);
            const firstOutage = k8s.disconnectedSince;

            k8s.markConnected();
            expect(k8s.disconnectedSince).toBeNull();

            k8s.markDisconnected(networkError);
            expect(k8s.disconnectedSince).not.toBe(firstOutage);
            expect(k8s.disconnectedSince).toBeInstanceOf(Date);
        });
    });

    describe('->list', () => {
        it('can get PodList', async () => {
            nock(_url)
                .get('/api/v1/namespaces/default/pods')
                .query({ labelSelector: 'app=teraslice' })
                .reply(200, {
                    kind: 'PodList',
                    items: [testPod1]
                });

            const pods = await k8s.list('app=teraslice', 'pods');
            expect(pods.kind).toEqual('PodList');
        });

        it('can get ServiceList', async () => {
            nock(_url)
                .get('/api/v1/namespaces/default/services')
                .query({ labelSelector: 'app=teraslice' })
                .reply(200, {
                    kind: 'ServiceList',
                    items: [service]
                });

            const pods = await k8s.list('app=teraslice', 'services');
            expect(pods.kind).toEqual('ServiceList');
        });

        it('can get DeploymentList', async () => {
            nock(_url)
                .get('/apis/apps/v1/namespaces/default/deployments')
                .query({ labelSelector: 'app=teraslice' })
                .reply(200, {
                    kind: 'DeploymentList',
                    items: [deployment]
                });

            const deployments = await k8s.list('app=teraslice', 'deployments');
            expect(deployments.kind).toEqual('DeploymentList');
        });

        it('can get JobList', async () => {
            nock(_url)
                .get('/apis/batch/v1/namespaces/default/jobs')
                .query({ labelSelector: 'app=teraslice' })
                .reply(200, {
                    kind: 'JobList',
                    items: [job]
                });

            const jobs = await k8s.list('app=teraslice', 'jobs');
            expect(jobs.kind).toEqual('JobList');
        });

        it('can get ReplicaSetList', async () => {
            nock(_url)
                .get('/apis/apps/v1/namespaces/default/replicasets')
                .query({ labelSelector: 'app=teraslice' })
                .reply(200, {
                    kind: 'ReplicaSetList',
                    items: [replicaSet]
                });

            const jobs = await k8s.list('app=teraslice', 'replicasets');
            expect(jobs.kind).toEqual('ReplicaSetList');
        });
    });

    describe('->nonEmptyList', () => {
        it('can get list with one item', async () => {
            nock(_url)
                .get('/apis/batch/v1/namespaces/default/jobs')
                .query({ labelSelector: 'app=teraslice' })
                .reply(200, {
                    kind: 'JobList',
                    items: [job]
                });

            const jobs = await k8s.nonEmptyJobList('app=teraslice');
            expect(jobs.items[0]).toEqual(job);
        });

        it('throws with an empty list', async () => {
            nock(_url)
                .get('/apis/batch/v1/namespaces/default/jobs')
                .query({ labelSelector: 'app=teraslice' })
                .reply(200, {
                    kind: 'JobList',
                    items: []
                });

            await expect(k8s.nonEmptyJobList('app=teraslice'))
                .rejects.toThrow('Teraslice job matching the following selector was not found: app=teraslice (retryable)');
        });
    });

    describe('->post', () => {
        it('can post a deployment', async () => {
            nock(_url, { encodedQueryParams: true })
                .post('/apis/apps/v1/namespaces/default/deployments')
                .reply(201, deployment);

            const response = await k8s.post(deployment);
            expect(response.kind).toEqual('Deployment');
        });

        it('can post a job', async () => {
            nock(_url, { encodedQueryParams: true })
                .post('/apis/batch/v1/namespaces/default/jobs')
                .reply(201, job);

            const response = await k8s.post(job);
            expect(response.kind).toEqual('Job');
        });

        it('can post a pod', async () => {
            nock(_url, { encodedQueryParams: true })
                .post('/api/v1/namespaces/default/pods')
                .reply(201, testPod1);

            const response = await k8s.post(testPod1);
            expect(response.kind).toEqual('Pod');
        });

        it('can post a replicaSet', async () => {
            nock(_url, { encodedQueryParams: true })
                .post('/apis/apps/v1/namespaces/default/replicasets')
                .reply(201, replicaSet);

            const response = await k8s.post(replicaSet);
            expect(response.kind).toEqual('ReplicaSet');
        });

        it('can post a service', async () => {
            nock(_url, { encodedQueryParams: true })
                .post('/api/v1/namespaces/default/services')
                .reply(201, service);

            const response = await k8s.post(service);
            expect(response.kind).toEqual('Service');
        });
    });

    describe('->patch', () => {
        it('can patch a deployment by name', async () => {
            nock(_url, { encodedQueryParams: true })
                .patch('/apis/apps/v1/namespaces/default/deployments/test1')
                .reply(200, { });

            const response = await k8s.patch({ name: 'testName' }, 'test1');
            expect(response).toEqual({});
        });

        it('will throw on a response code >= 400', async () => {
            nock(_url)
                .patch('/apis/apps/v1/namespaces/default/deployments/bad-response')
                .reply(400, apiException)
                .patch('/apis/apps/v1/namespaces/default/deployments/bad-response')
                .reply(400, apiException)
                .patch('/apis/apps/v1/namespaces/default/deployments/bad-response')
                .reply(400, apiException);

            await expect(k8s.patch({ name: 'bad-response' }, 'bad-response'))
                .rejects.toThrow('HTTP-Code: 400');
        });
    });

    describe('->delete', () => {
        it('will throw if name is undefined', async () => {
            await expect(k8s.delete(undefined as unknown as string, 'deployments'))
                .rejects.toThrow('Name of resource to delete must be specified. Received: "undefined".');
        });

        it('will throw if name is an empty string', async () => {
            await expect(k8s.delete('', 'deployments'))
                .rejects.toThrow('Name of resource to delete must be specified. Received: "".');
        });

        it('can delete a deployment by name', async () => {
            nock(_url)
                .delete('/apis/apps/v1/namespaces/default/deployments/test1')
                .reply(200, {});

            const response = await k8s.delete('test1', 'deployments');
            expect(response).toEqual({});
        });

        it('can delete a service by name', async () => {
            nock(_url)
                .delete('/api/v1/namespaces/default/services/test1')
                .reply(200, {});

            const response = await k8s.delete('test1', 'services');
            expect(response).toEqual({});
        });

        it('can delete a job by name', async () => {
            nock(_url)
                .delete('/apis/batch/v1/namespaces/default/jobs/test1')
                .reply(200, {});

            const response = await k8s.delete('test1', 'jobs');
            expect(response).toEqual({});
        });

        it('can delete a pod by name', async () => {
            nock(_url)
                .delete('/api/v1/namespaces/default/pods/test1')
                .reply(200, {});

            const response = await k8s.delete('test1', 'pods');
            expect(response).toEqual({});
        });

        it('can delete a replicaset by name', async () => {
            nock(_url)
                .delete('/apis/apps/v1/namespaces/default/replicasets/test1')
                .reply(200, {});

            const response = await k8s.delete('test1', 'replicasets');
            expect(response).toEqual({});
        });

        it('will throw on a response code >= 400, excluding 404', async () => {
            nock(_url)
                .delete('/api/v1/namespaces/default/pods/bad-response')
                .reply(400, apiException)
                .delete('/api/v1/namespaces/default/pods/bad-response')
                .reply(400, apiException)
                .delete('/api/v1/namespaces/default/pods/bad-response')
                .reply(400, apiException);

            await expect(k8s.delete('bad-response', 'pods'))
                .rejects.toThrow('HTTP-Code: 400');
        });

        it('will succeed on a 404 response code', async () => {
            const notFoundResponse: V1Status = {
                kind: 'Status',
                apiVersion: 'v1',
                metadata: {},
                status: 'Failure',
                message: 'pods "non-existent" not found',
                reason: 'NotFound',
                details: { name: 'non-existent', kind: 'pods' },
                code: 404
            };
            nock(_url)
                .delete('/api/v1/namespaces/default/pods/non-existent')
                .reply(404, notFoundResponse);

            const response = await k8s.delete('non-existent', 'pods');
            expect(response).toEqual(notFoundResponse);
        });
    });

    describe('->_deleteObjByExId', () => {
        it('can delete a single object', async () => {
            nock(_url)
                .get('/apis/batch/v1/namespaces/default/jobs')
                .query({ labelSelector: /app\.kubernetes\.io\/component=execution_controller,teraslice\.terascope\.io\/exId=.*/ })
                .reply(200, {
                    kind: 'JobList',
                    items: [job]
                });

            nock(_url)
                .delete('/apis/batch/v1/namespaces/default/jobs/testJob1')
                .reply(200, status);

            const response = await k8s._deleteObjByExId('testJob1', 'execution_controller', 'jobs');
            expect(response).toEqual([expect.objectContaining(status)]);
        });

        it('can delete a multiple objects', async () => {
            nock(_url)
                .get('/api/v1/namespaces/default/pods')
                .query({ labelSelector: /app\.kubernetes\.io\/component=worker,teraslice\.terascope\.io\/exId=.*/ })
                .reply(200, {
                    kind: 'PodList',
                    items: [testPod1, testPod2]
                })
                .delete('/api/v1/namespaces/default/pods/testPod1')
                .reply(200, testPod1)
                .delete('/api/v1/namespaces/default/pods/testPod2')
                .reply(200, testPod2);

            const response = await k8s._deleteObjByExId('testPods', 'worker', 'pods');
            expect(response).toEqual([
                expect.objectContaining(testPod1),
                expect.objectContaining(testPod2)
            ]);
        });
    });

    describe('->scaleExecution', () => {
        let scope: nock.Scope;
        beforeEach(() => {
            deployment.spec.replicas = 5;
            scope = nock(_url)
                .get('/apis/apps/v1/namespaces/default/deployments')
                .query({ labelSelector: /app\.kubernetes\.io\/component=worker,teraslice\.terascope\.io\/exId=.*/ })
                .reply(200, {
                    kind: 'DeploymentList',
                    items: [deployment]
                });
        });

        it('can set nodes to a deployment to 2', async () => {
            deployment.spec.replicas = 2;
            scope.patch('/apis/apps/v1/namespaces/default/deployments/dname', [
                {
                    op: 'replace',
                    path: '/spec/replicas',
                    value: 2
                }
            ]).reply(200, deployment);

            const response = await k8s.scaleExecution('abcde1234', 2, 'set');
            expect(response.spec?.replicas).toEqual(2);
        });

        it('can add 2 nodes to a deployment with 5 to get 7', async () => {
            deployment.spec.replicas = 7;
            scope.patch('/apis/apps/v1/namespaces/default/deployments/dname', [
                {
                    op: 'replace',
                    path: '/spec/replicas',
                    value: 7
                }
            ]).reply(200, deployment);

            const response = await k8s.scaleExecution('abcde1234', 2, 'add');
            expect(response.spec?.replicas).toEqual(7);
        });

        it('can remove 2 nodes from a deployment with 5 to get 3', async () => {
            deployment.spec.replicas = 3;
            scope.patch('/apis/apps/v1/namespaces/default/deployments/dname', [
                {
                    op: 'replace',
                    path: '/spec/replicas',
                    value: 3
                }
            ]).reply(200, deployment);

            const response = await k8s.scaleExecution('abcde1234', 2, 'remove');
            expect(response.spec?.replicas).toEqual(3);
        });
    });

    describe('request failure messages', () => {
        const rootCause = 'connect ECONNREFUSED 10.96.0.1:443';
        const networkError = new TypeError('fetch failed', {
            cause: Object.assign(new Error(rootCause), { code: 'ECONNREFUSED' })
        });
        const badRequest = Object.assign(new Error('HTTP-Code: 400'), { code: 400 });
        const likelyCause = 'which is the likely cause';

        const requests: [string, (err: Error) => Promise<unknown>][] = [
            ['list',
                (err) => {
                    jest.spyOn(k8s.k8sCoreV1Api, 'listNamespacedPod').mockRejectedValue(err);
                    return k8s.list('app=teraslice', 'pods');
                }],
            ['post',
                (err) => {
                    jest.spyOn(k8s.k8sBatchV1Api, 'createNamespacedJob').mockRejectedValue(err);
                    return k8s.post(job);
                }],
            ['patch',
                (err) => {
                    jest.spyOn(k8s.k8sAppsV1Api, 'patchNamespacedDeployment').mockRejectedValue(err);
                    return k8s.patch({}, 'test1');
                }],
            ['delete',
                (err) => {
                    jest.spyOn(k8s.k8sCoreV1Api, 'deleteNamespacedPod').mockRejectedValue(err);
                    return k8s.delete('test1', 'pods');
                }],
        ];

        async function getError(promise: Promise<unknown>): Promise<Error> {
            return promise.then(
                () => {
                    throw new Error('expected the request to fail');
                },
                (err) => err
            );
        }

        afterEach(() => {
            jest.restoreAllMocks();
        });

        describe.each(requests)('->%s', (_name, request) => {
            it('names the lost connection as the likely cause while disconnected', async () => {
                k8s.markDisconnected(networkError);

                const { message } = await getError(request(networkError));

                expect(message).toContain(
                    `${rootCause}. The k8s API has been unavailable since `
                    + `${k8s.disconnectedSince?.toISOString()}, ${likelyCause}. `
                    + 'See meta.kubernetes in GET /v2 for its current status'
                );
            });

            it('does not blame the connection when k8s rejected the request', async () => {
                k8s.markDisconnected(networkError);

                const { message } = await getError(request(badRequest));

                expect(message).toContain('HTTP-Code: 400');
                expect(message).not.toContain(likelyCause);
            });

            it('gives only the root cause while connected', async () => {
                k8s.markConnected();

                const { message } = await getError(request(networkError));

                expect(message).toContain(rootCause);
                expect(message).not.toContain(likelyCause);
            });
        });

        it('keeps the likely cause when a TSError truncates a large manifest', async () => {
            k8s.markDisconnected(networkError);
            jest.spyOn(k8s.k8sBatchV1Api, 'createNamespacedJob').mockRejectedValue(networkError);
            const largeJob = Object.assign(new V1Job(), job, {
                metadata: { ...job.metadata, annotations: { large: 'x'.repeat(5000) } }
            });

            const err = await getError(k8s.post(largeJob));
            const { message } = new TSError(err, { reason: 'Failed to provision execution' });

            expect(message.length).toBeLessThan(err.message.length);
            expect(message).toContain(likelyCause);
        });

        it('does not blame the connection when there is no deployment to scale', async () => {
            k8s.markDisconnected(networkError);
            nock(_url)
                .get('/apis/apps/v1/namespaces/default/deployments')
                .query(true)
                .reply(200, { kind: 'DeploymentList', items: [] });

            const { message } = await getError(k8s.scaleExecution('abcde1234', 2, 'set'));

            expect(message).toContain('was not found');
            expect(message).not.toContain(likelyCause);
        });
    });

    // nock >= 15 patches the shared http module, so undo it before the next test file in the worker
    afterAll(() => {
        nock.restore();
    });
});
