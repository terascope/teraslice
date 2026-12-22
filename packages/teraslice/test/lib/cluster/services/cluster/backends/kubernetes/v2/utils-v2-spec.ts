import { TSError } from '@terascope/core-utils';
import {
    K8sConfig, TSDeployment, TSJob, TSService
} from '../../../../../../../../src/lib/cluster/services/cluster/backends/kubernetesV2/interfaces.js';
import {
    makeTemplate, getMaxOldSpace, describeRootCause,
    getRootCause, isConnectionFailure
} from '../../../../../../../../src/lib/cluster/services/cluster/backends/kubernetesV2/utils.js';
import { safeEncode } from '../../../../../../../../src/lib/utils/encoding-utils.js';

describe('K8s Utils', () => {
    describe('->makeTemplate', () => {
        describe('execution_controller job', () => {
            it('should be able to support the execution_controller job', () => {
                const exJobTemplate = makeTemplate<TSJob>('jobs', 'execution_controller');
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-worker',
                    exName: 'ts-exc-example-job-74ab9324-9f67',
                    exUid: '0512dae5-8ca2-437d-b744-fdc50695fd91',
                    replicas: 1,
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    jobId: 'some-job-id',
                    nodeType: 'execution_controller',
                    namespace: 'some-namespace',
                    dockerImage: 'some/docker-image',
                    execution: safeEncode({ example: 'hello' }),
                    shutdownTimeout: 12345
                };
                const exJob = exJobTemplate(config);
                expect(exJob.kind).toEqual('Job');
                expect(exJob.metadata).toEqual({
                    labels: {
                        'app.kubernetes.io/name': 'teraslice',
                        'app.kubernetes.io/component': config.nodeType,
                        'teraslice.terascope.io/exId': config.exId,
                        'teraslice.terascope.io/jobId': config.jobId,
                        'teraslice.terascope.io/jobName': config.jobNameLabel,
                        'app.kubernetes.io/instance': config.clusterNameLabel
                    },
                    name: config.name,
                    namespace: config.namespace
                });

                expect(exJob.spec.template.metadata.labels).toEqual(exJob.metadata.labels);

                const templateSpec = exJob.spec.template.spec;

                expect(templateSpec.containers[0].image).toEqual(config.dockerImage);
                expect(templateSpec.containers[0].name).toEqual(config.name);
                expect(templateSpec.containers[0].env).toEqual([
                    {
                        name: 'NODE_TYPE',
                        value: config.nodeType
                    },
                    {
                        name: 'EX',
                        value: config.execution
                    },
                    {
                        name: 'POD_IP',
                        valueFrom: {
                            fieldRef: {
                                fieldPath: 'status.podIP'
                            }
                        }
                    }
                ]);
                expect(templateSpec.terminationGracePeriodSeconds).toEqual(config.shutdownTimeout);
            });

            it('should throw error if docker image undefined on config for job', () => {
                const exJobTemplate = makeTemplate('jobs', 'execution_controller');
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-worker',
                    exName: 'ts-exc-example-job-74ab9324-9f67',
                    exUid: '0512dae5-8ca2-437d-b744-fdc50695fd91',
                    replicas: 1,
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    jobId: 'some-job-id',
                    nodeType: 'execution_controller',
                    namespace: 'some-namespace',
                    dockerImage: undefined,
                    execution: safeEncode({ example: 'hello' }),
                    shutdownTimeout: 12345
                };
                expect(() => exJobTemplate(config))
                    .toThrow('K8s config requires a dockerImage to create a jobs template');
            });
        });

        describe('worker deployment', () => {
            const workerDeploymentTemplate = makeTemplate<TSDeployment>('deployments', 'worker');
            it('should be able to support the worker deployment', () => {
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-worker',
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    exName: 'example-job-abcd',
                    exUid: 'UID1',
                    jobId: 'some-job-id',
                    nodeType: 'worker',
                    namespace: 'some-namespace',
                    dockerImage: 'some/docker-image',
                    execution: safeEncode({ example: 'hello' }),
                    replicas: 1,
                    shutdownTimeout: 12345
                };
                const workerDeployment = workerDeploymentTemplate(config);

                expect(workerDeployment.kind).toEqual('Deployment');
                expect(workerDeployment.metadata).toEqual({
                    labels: {
                        'app.kubernetes.io/name': 'teraslice',
                        'app.kubernetes.io/component': config.nodeType,
                        'teraslice.terascope.io/exId': config.exId,
                        'teraslice.terascope.io/jobId': config.jobId,
                        'teraslice.terascope.io/jobName': config.jobNameLabel,
                        'app.kubernetes.io/instance': config.clusterNameLabel
                    },
                    name: config.name,
                    namespace: config.namespace,
                    ownerReferences: [
                        {
                            apiVersion: 'batch/v1',
                            blockOwnerDeletion: false,
                            controller: false,
                            kind: 'Job',
                            name: 'example-job-abcd',
                            uid: 'UID1',
                        },
                    ],
                });

                expect(workerDeployment.spec.replicas).toEqual(config.replicas);

                const labels = workerDeployment.spec.template.metadata.labels;
                expect(labels).toEqual(workerDeployment.metadata.labels);

                const templateSpec = workerDeployment.spec.template.spec;

                expect(templateSpec.containers[0].image).toEqual(config.dockerImage);
                expect(templateSpec.containers[0].name).toEqual(config.name);
                expect(templateSpec.containers[0].env).toEqual([
                    {
                        name: 'NODE_TYPE',
                        value: config.nodeType
                    },
                    {
                        name: 'EX',
                        value: config.execution
                    },
                    {
                        name: 'POD_IP',
                        valueFrom: {
                            fieldRef: {
                                fieldPath: 'status.podIP'
                            }
                        }
                    }
                ]);
                expect(templateSpec.terminationGracePeriodSeconds).toEqual(config.shutdownTimeout);
            });

            it('should throw error if docker image undefined on config for deployment', () => {
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-worker',
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    exName: 'example-job-abcd',
                    exUid: 'UID1',
                    jobId: 'some-job-id',
                    nodeType: 'worker',
                    namespace: 'some-namespace',
                    dockerImage: undefined,
                    execution: safeEncode({ example: 'hello' }),
                    replicas: 1,
                    shutdownTimeout: 12345
                };
                expect(() => workerDeploymentTemplate(config))
                    .toThrow('K8s config requires a dockerImage to create a deployments template');
            });

            it('should throw error if exName undefined on config for deployment', () => {
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-worker',
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    exName: undefined,
                    exUid: 'UID1',
                    jobId: 'some-job-id',
                    nodeType: 'worker',
                    namespace: 'some-namespace',
                    dockerImage: 'some/docker-image',
                    execution: safeEncode({ example: 'hello' }),
                    replicas: 1,
                    shutdownTimeout: 12345
                };
                expect(() => workerDeploymentTemplate(config)).toThrow('K8s config requires exName to create a deployments template');
            });

            it('should throw error if exUid undefined on config for deployment', () => {
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-worker',
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    exName: 'example-job-abcd',
                    exUid: undefined,
                    jobId: 'some-job-id',
                    nodeType: 'worker',
                    namespace: 'some-namespace',
                    dockerImage: 'some/docker-image',
                    execution: safeEncode({ example: 'hello' }),
                    replicas: 1,
                    shutdownTimeout: 12345
                };
                expect(() => workerDeploymentTemplate(config)).toThrow('K8s config requires exUid to create a deployments template');
            });
        });

        describe('execution_controller service', () => {
            const exServiceTemplate = makeTemplate<TSService>('services', 'execution_controller');
            it('should be able to support the execution_controller service', () => {
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-exService',
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    exName: 'example-job-abcd',
                    exUid: 'UID1',
                    jobId: 'some-job-id',
                    nodeType: 'execution_controller',
                    namespace: 'some-namespace',
                    dockerImage: 'some/docker-image',
                    execution: safeEncode({ example: 'hello' }),
                    replicas: 1,
                    shutdownTimeout: 12345
                };
                const exService = exServiceTemplate(config);

                expect(exService.kind).toEqual('Service');
                expect(exService.metadata).toEqual({
                    labels: {
                        'app.kubernetes.io/name': 'teraslice',
                        'app.kubernetes.io/component': config.nodeType,
                        'teraslice.terascope.io/exId': config.exId,
                        'teraslice.terascope.io/jobId': config.jobId
                    },
                    name: `svc-${config.name}`,
                    namespace: config.namespace,
                    ownerReferences: [
                        {
                            apiVersion: 'batch/v1',
                            blockOwnerDeletion: false,
                            controller: false,
                            kind: 'Job',
                            name: 'example-job-abcd',
                            uid: 'UID1',
                        },
                    ],
                });

                expect(exService.spec.selector).toEqual({
                    'app.kubernetes.io/component': 'execution_controller',
                    'teraslice.terascope.io/exId': config.exId
                });

                expect(exService.spec.ports).toEqual([
                    {
                        port: 45680,
                        targetPort: 45680
                    }
                ]);
            });

            it('should throw error if exName undefined on config for service', () => {
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-exService',
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    exName: undefined,
                    exUid: 'UID1',
                    jobId: 'some-job-id',
                    nodeType: 'execution_controller',
                    namespace: 'some-namespace',
                    dockerImage: 'some/docker-image',
                    execution: safeEncode({ example: 'hello' }),
                    replicas: 1,
                    shutdownTimeout: 12345
                };
                expect(() => exServiceTemplate(config)).toThrow('K8s config requires exName to create a services template');
            });

            it('should throw error if exUid undefined on config for service', () => {
                const config: K8sConfig = {
                    clusterName: 'teracluster',
                    configMapName: 'teracluster-exService',
                    name: 'example',
                    jobNameLabel: 'example-job',
                    clusterNameLabel: 'example-cluster',
                    exId: 'some-ex-id',
                    exName: 'example-job-abcd',
                    exUid: undefined,
                    jobId: 'some-job-id',
                    nodeType: 'execution_controller',
                    namespace: 'some-namespace',
                    dockerImage: 'some/docker-image',
                    execution: safeEncode({ example: 'hello' }),
                    replicas: 1,
                    shutdownTimeout: 12345
                };
                expect(() => exServiceTemplate(config)).toThrow('K8s config requires exUid to create a services template');
            });
        });
    });

    describe('->getMaxOldSpace', () => {
        it('should convert bytes to mb', () => {
            const oneGBInBytes = 1024 * 1024 * 1024;
            expect(getMaxOldSpace(oneGBInBytes)).toEqual(Math.round(0.9 * 1024));
        });
    });

    describe('->getRootCause', () => {
        it('follows both cause and the original error of a TSError', () => {
            const refused = new Error('connect ECONNREFUSED 10.96.0.1:443');
            const fetchError = new TypeError('fetch failed', { cause: refused });
            const err = new TSError(new TSError(fetchError), { reason: 'retries failed' });

            expect(getRootCause(err)).toBe(refused);
        });

        it('returns a TSError created from a message', () => {
            const err = new TSError('boom');

            expect(getRootCause(err)).toBe(err);
        });
    });

    describe('->isConnectionFailure', () => {
        it('is true for a network error', () => {
            const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
            const err = new TypeError('fetch failed', { cause: refused });

            expect(isConnectionFailure(new TSError(err))).toBe(true);
        });

        it.each([
            [400, false],
            [401, true],
            [403, true],
            [404, false],
            [409, false],
            [500, true],
        ])('for an HTTP %d response is %s', (code, expected) => {
            const err = Object.assign(new Error(`HTTP-Code: ${code}`), { code });

            expect(isConnectionFailure(err)).toBe(expected);
            expect(isConnectionFailure(new TSError(err))).toBe(expected);
        });
    });

    describe('->describeRootCause', () => {
        function withCode(message: string, code: string) {
            return Object.assign(new Error(message), { code });
        }

        it('describes the innermost cause with its code', () => {
            const timeout = withCode(
                'Connect Timeout Error (attempted address: 10.96.0.1:443, timeout: 10000ms)',
                'UND_ERR_CONNECT_TIMEOUT'
            );
            const err = new TypeError('fetch failed', { cause: timeout });

            expect(describeRootCause(err)).toEqual(
                'UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error (attempted address: 10.96.0.1:443, timeout: 10000ms)'
            );
        });

        it('leaves out the code when the message already has it', () => {
            const refused = withCode('connect ECONNREFUSED 10.96.0.1:443', 'ECONNREFUSED');
            const err = new TypeError('fetch failed', { cause: refused });

            expect(describeRootCause(err)).toEqual('connect ECONNREFUSED 10.96.0.1:443');
        });

        it('describes an error with no cause', () => {
            expect(describeRootCause(new Error('HTTP-Code: 403'))).toEqual('HTTP-Code: 403');
        });

        it('stringifies a non-error', () => {
            expect(describeRootCause('boom')).toEqual('boom');
        });
    });
});
