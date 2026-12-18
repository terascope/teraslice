import 'jest-extended';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logLevels } from '@terascope/core-utils';
import { Terafoundation } from '@terascope/types';
import {
    jobSchema, validateJobConfig, validateOpConfig,
    TestContext, validateAPIConfig,
} from '../src/index.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));

describe('when using native clustering', () => {
    describe('when passed a valid jobSchema and jobConfig', () => {
        it('should return a completed and valid jobConfig', () => {
            const context = new TestContext('teraslice-operations');
            const schema = jobSchema(context);
            const job = {
                operations: [
                    {
                        _op: 'noop',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };
            const validJob = {
                analytics: true,
                assets: null,
                lifecycle: 'once',
                max_retries: 3,
                name: 'Custom Job',
                apis: [],
                operations: [{ _op: 'noop' }, { _op: 'noop' }],
                probation_window: 300000,
                slicers: 1,
            };

            const { config: jobConfig } = validateJobConfig(schema, job, context);
            delete (jobConfig as any).workers;
            expect(jobConfig).toMatchObject(validJob);
        });
    });

    describe('when passed a job with an invalid op', () => {
        it('should raise an exception', () => {
            const context = new TestContext('teraslice-operations');
            context.sysconfig.terafoundation = Object.assign(context.sysconfig.terafoundation, {
                connectors: {
                    elasticsearch: {
                        t1: {
                            host: ['1.1.1.1:9200'],
                        },
                    },
                },
                prom_metrics_enabled: false,
                prom_metrics_port: 3333,
                prom_metrics_add_default: true,
            });
            context.sysconfig.teraslice.asset_storage_connection_type = 'elasticsearch-next';
            context.sysconfig.teraslice.asset_storage_connection = 'default';

            const schema = jobSchema(context);
            const job = {
                operations: [
                    {
                        _op: 'test-reader',
                    },
                    123,
                ],
            };

            expect(() => {
                validateJobConfig(schema, job, context);
            }).toThrow(/Invalid Operation config in operations, got Number/);
        });
    });

    describe('when passed a job with an invalid operations', () => {
        it('should raise an exception', () => {
            const context = new TestContext('teraslice-operations');
            context.sysconfig.terafoundation = Object.assign(context.sysconfig.terafoundation, {
                connectors: {
                    elasticsearch: {
                        t1: {
                            host: ['1.1.1.1:9200'],
                        },
                    },
                },
                prom_metrics_enabled: false,
                prom_metrics_port: 3333,
                prom_metrics_add_default: true,
            });
            context.sysconfig.teraslice.asset_storage_connection_type = 'elasticsearch-next';
            context.sysconfig.teraslice.asset_storage_connection = 'default';
            const schema = jobSchema(context);
            const job = {
                operations: [{ _op: 'noop' }],
            };

            expect(() => {
                validateJobConfig(schema, job, context);
            }).toThrow(/Operations need to be of type array with at least two operations in it/);
        });
    });

    describe('when passed a job without a known operation connector', () => {
        it('should raise an exception', () => {
            const context = new TestContext('teraslice-operations');
            context.sysconfig.teraslice.assets_directory = [dirname];
            context.sysconfig.terafoundation = Object.assign(context.sysconfig.terafoundation, {
                connectors: {
                    elasticsearch: {
                        t1: {
                            host: ['1.1.1.1:9200'],
                        },
                    },
                },
                prom_metrics_enabled: false,
                prom_metrics_port: 3333,
                prom_metrics_add_default: true,
            });
            context.sysconfig.teraslice.asset_storage_connection_type = 'elasticsearch-next';
            context.sysconfig.teraslice.asset_storage_connection = 'default';

            const schema = jobSchema(context);
            const job = {
                assets: ['fixtures'],
                operations: [
                    {
                        _op: 'example-reader',
                        _connection: 'unknown',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };

            expect(() => {
                validateJobConfig(schema, job, context);
            }).toThrow(/Operation example-reader refers to connection \\"unknown\\" which is unavailable/);
        });
    });

    describe('when passed a job with an invalid api', () => {
        it('should raise an exception', () => {
            const context = new TestContext('teraslice-operations');
            context.sysconfig.terafoundation = Object.assign(context.sysconfig.terafoundation, {
                connectors: {
                    elasticsearch: {
                        t1: {
                            host: ['1.1.1.1:9200'],
                        },
                    },
                },
                prom_metrics_enabled: false,
                prom_metrics_port: 3333,
                prom_metrics_add_default: true,
            });
            context.sysconfig.teraslice.asset_storage_connection_type = 'elasticsearch-next';
            context.sysconfig.teraslice.asset_storage_connection = 'default';

            const schema = jobSchema(context);
            const job = {
                apis: [123],
                operations: [
                    {
                        _op: 'test-reader',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };

            expect(() => {
                validateJobConfig(schema, job, context);
            }).toThrow(/Invalid API config in apis, got Number/);
        });
    });

    describe('when passed a job without api _name', () => {
        it('should raise an exception', () => {
            const context = new TestContext('teraslice-operations');
            context.sysconfig.terafoundation = Object.assign(context.sysconfig.terafoundation, {
                connectors: {
                    elasticsearch: {
                        t1: {
                            host: ['1.1.1.1:9200'],
                        },
                    },
                },
                prom_metrics_enabled: false,
                prom_metrics_port: 3333,
                prom_metrics_add_default: true,
            });
            context.sysconfig.teraslice.asset_storage_connection_type = 'elasticsearch-next';
            context.sysconfig.teraslice.asset_storage_connection = 'default';

            const schema = jobSchema(context);
            const job = {
                apis: [{}],
                operations: [
                    {
                        _op: 'test-reader',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };
            expect(() => {
                validateJobConfig(schema, job, context);
            }).toThrow(/API requires an _name/);
        });
    });

    describe('when passed a job with duplicate api names', () => {
        it('should raise an exception', () => {
            const context = new TestContext('teraslice-operations');
            context.sysconfig.terafoundation = Object.assign(context.sysconfig.terafoundation, {
                connectors: {
                    elasticsearch: {
                        t1: {
                            host: ['1.1.1.1:9200'],
                        },
                    },
                },
                prom_metrics_enabled: false,
                prom_metrics_port: 3333,
                prom_metrics_add_default: true,
            });
            context.sysconfig.teraslice.asset_storage_connection_type = 'elasticsearch-next';
            context.sysconfig.teraslice.asset_storage_connection = 'default';

            const schema = jobSchema(context);
            const job = {
                apis: [
                    {
                        _name: 'hello',
                    },
                    {
                        _name: 'hello',
                    },
                ],
                operations: [
                    {
                        _op: 'test-reader',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };
            expect(() => {
                validateJobConfig(schema, job, context);
            }).toThrow(/Duplicate API configurations for/);
        });
    });

    describe('when passed a job without a known api connector', () => {
        it('should raise an exception', () => {
            const context = new TestContext('teraslice-operations');
            context.sysconfig.terafoundation = Object.assign(context.sysconfig.terafoundation, {
                connectors: {
                    elasticsearch: {
                        t1: {
                            host: ['1.1.1.1:9200'],
                        },
                    },
                },
                prom_metrics_enabled: false,
                prom_metrics_port: 3333,
                prom_metrics_add_default: true,
            });
            context.sysconfig.teraslice.asset_storage_connection_type = 'elasticsearch-next';
            context.sysconfig.teraslice.asset_storage_connection = 'default';

            const schema = jobSchema(context);
            const job = {
                apis: [
                    {
                        _name: 'test-api',
                        _connection: 'unknown',
                    },
                ],
                operations: [
                    {
                        _op: 'test-reader',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };

            try {
                validateJobConfig(schema, job, context);
                throw new Error('expected validateJobConfig to throw');
            } catch (err) {
                const correctMessage = err.message.includes('API test-api refers to connection');
                expect(correctMessage).toBeTrue();
            }
        });
    });

    describe('when validating opConfig', () => {
        const context = new TestContext('teraslice-operations');
        const schema: Terafoundation.Schema<any> = {
            example: {
                default: undefined,
                doc: 'some example value',
                format: 'required_string',
            },
            formatted_value: {
                default: 'hi',
                doc: 'some formatted value',
                format(val: any) {
                    const obj: Record<string, any> = {
                        hi: 'there',
                    };
                    if (!obj[val]) {
                        throw new Error('Invalid schema for formatted value');
                    } else {
                        return obj[val];
                    }
                },
            },
            test: {
                default: true,
                doc: 'some test value',
                format: 'Boolean',
            },
        };

        it('should return a config when given valid input', () => {
            const op = {
                _op: 'some-op',
                example: 'example',
                formatted_value: 'hi',
            };

            const { config } = validateOpConfig(schema, op, context);
            expect(config).toEqual({
                _op: 'some-op',
                _encoding: 'json',
                _dead_letter_action: 'throw',
                example: 'example',
                formatted_value: 'hi',
                test: true,
            });
        });

        it('should handle a custom encoding', () => {
            const op = {
                _op: 'some-op',
                _encoding: 'json',
                example: 'example',
                formatted_value: 'hi',
            };

            const { config } = validateOpConfig(schema, op, context);
            expect(config).toEqual({
                _op: 'some-op',
                _encoding: 'json',
                _dead_letter_action: 'throw',
                example: 'example',
                formatted_value: 'hi',
                test: true,
            });
        });

        it('should handle an invalid encoding', () => {
            const op = {
                _op: 'some-op',
                _encoding: 'uh-oh',
                example: 'example',
                formatted_value: 'hi',
            };

            expect(() => {
                validateOpConfig(schema, op, context);
            }).toThrow();
        });

        it('should handle a non-string encoding', () => {
            const op = {
                _op: 'some-op',
                _encoding: 123,
                example: 'example',
                formatted_value: 'hi',
            };

            expect(() => {
                validateOpConfig(schema, op, context);
            }).toThrow();
        });

        it('should handle a custom dead letter action', () => {
            const op = {
                _op: 'some-op',
                _encoding: 'json',
                _dead_letter_action: 'log',
                example: 'example',
                formatted_value: 'hi',
            };

            const { config } = validateOpConfig(schema, op, context);
            expect(config).toEqual({
                _op: 'some-op',
                _encoding: 'json',
                _dead_letter_action: 'log',
                example: 'example',
                formatted_value: 'hi',
                test: true,
            });
        });

        it('should handle a non-string dead letter action', () => {
            const op = {
                _op: 'some-op',
                _dead_letter_action: 123,
                example: 'example',
                formatted_value: 'hi',
            };

            expect(() => {
                validateOpConfig(schema, op, context);
            }).toThrow();
        });

        it('should fail when given invalid input', () => {
            const op = {
                _op: 'some-op',
                example: 'example',
                formatted_value: 'hello',
            };

            expect(() => {
                validateOpConfig(schema, op, context);
            }).toThrow(/Invalid schema for formatted value/);
        });

        it('should return a deprecation warning when a deprecated field is provided', () => {
            const deprecatedSchema: Terafoundation.Schema<any> = {
                old_value: {
                    default: 'default_value',
                    doc: 'a deprecated field',
                    format: 'String',
                    deprecated: 'use example instead',
                },
            };
            const op = {
                _op: 'some-op',
                old_value: 'changed',
            };

            const { warnings } = validateOpConfig(deprecatedSchema, op, context);
            expect(warnings).toBeArrayOfSize(1);
            expect(warnings[0]).toMatchObject({
                type: 'JobValidation',
                reason: {
                    type: 'assetOperation',
                    kind: 'deprecation',
                    reason: {
                        _op: 'some-op',
                        field: 'old_value',
                        description: 'use example instead',
                    },
                },
            });
        });

        it('should return no warnings when no deprecated fields are used', () => {
            const op = {
                _op: 'some-op',
                example: 'example',
                formatted_value: 'hi',
            };

            const { warnings } = validateOpConfig(schema, op, context);
            expect(warnings).toBeArrayOfSize(0);
        });
    });

    describe('when validating apiConfig', () => {
        const context = new TestContext('teraslice-operations');
        const schema: Terafoundation.Schema<any> = {
            example: {
                default: undefined,
                doc: 'some example value',
                format: 'required_string',
            },
            formatted_value: {
                default: 'hi',
                doc: 'some formatted value',
                format(val: any) {
                    const obj: Record<string, any> = {
                        hi: 'there',
                    };
                    if (!obj[val]) {
                        throw new Error('Invalid schema for formatted value');
                    } else {
                        return obj[val];
                    }
                },
            },
            test: {
                default: true,
                doc: 'some test value',
                format: 'Boolean',
            },
        };

        it('should return a config when given valid input', () => {
            const api = {
                _name: 'some-api',
                example: 'example',
                formatted_value: 'hi'
            };

            const { config } = validateAPIConfig(schema, api, context);
            expect(config).toEqual({
                _name: 'some-api',
                example: 'example',
                formatted_value: 'hi',
                test: true,
                _dead_letter_action: 'throw',
                _encoding: undefined,
            });
        });

        it('should fail when given invalid input', () => {
            const api = {
                _name: 'some-op',
                example: 'example',
                formatted_value: 'hello',
            };

            expect(() => {
                validateAPIConfig(schema, api, context);
            }).toThrow(/Invalid schema for formatted value/);
        });

        it('should return a deprecation warning when a deprecated field is provided', () => {
            const deprecatedSchema: Terafoundation.Schema<any> = {
                old_value: {
                    default: 'default_value',
                    doc: 'a deprecated field',
                    format: 'String',
                    deprecated: 'use example instead',
                },
            };
            const api = {
                _name: 'some-api',
                old_value: 'changed',
            };

            const { warnings } = validateAPIConfig(deprecatedSchema, api, context);
            expect(warnings).toBeArrayOfSize(1);
            expect(warnings[0]).toMatchObject({
                type: 'JobValidation',
                reason: {
                    type: 'assetAPIProperty',
                    kind: 'deprecation',
                    reason: {
                        api_name: 'some-api',
                        field: 'old_value',
                        description: 'use example instead',
                    },
                },
            });
        });

        it('should return no warnings when no deprecated fields are used', () => {
            const api = {
                _name: 'some-api',
                example: 'example',
                formatted_value: 'hi',
            };

            const { warnings } = validateAPIConfig(schema, api, context);
            expect(warnings).toBeArrayOfSize(0);
        });
    });

    describe('when passed a jobConfig', () => {
        const context = new TestContext('teraslice-operations');

        describe('when testing env_vars with a valid config', () => {
            it('should return a completed and valid jobConfig', () => {
                const schema = jobSchema(context);
                const job = {
                    env_vars: {
                        FOO: 'bar'
                    },
                    operations: [
                        {
                            _op: 'noop',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                const validJob = {
                    analytics: true,
                    lifecycle: 'once',
                    max_retries: 3,
                    name: 'Custom Job',
                    apis: [],
                    env_vars: {
                        FOO: 'bar',
                    },
                    operations: [{ _op: 'noop' }, { _op: 'noop' }],
                    slicers: 1,
                };

                const { config: jobConfig } = validateJobConfig(schema, job, context);
                delete (jobConfig as any).workers;
                expect(jobConfig).toMatchObject(validJob);
            });
        });

        describe('when testing env_vars with an invalid config', () => {
            it('should throw an error when given an non-object', () => {
                const schema = jobSchema(context);
                const job = {
                    env_vars: [],
                    operations: [
                        {
                            _op: 'test-reader',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                expect(() => validateJobConfig(schema, job, context)).toThrow('must be object');
            });

            it('should throw an error when given an empty key', () => {
                const schema = jobSchema(context);
                const job = {
                    env_vars: {
                        '': 'bar'
                    },
                    operations: [
                        {
                            _op: 'test-reader',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                expect(() => validateJobConfig(schema, job, context)).toThrow('key must be not empty');
            });

            it('should throw an error when given an empty value', () => {
                const schema = jobSchema(context);
                const job = {
                    env_vars: {
                        foo: ''
                    },
                    operations: [
                        {
                            _op: 'test-reader',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                expect(() => validateJobConfig(schema, job, context)).toThrow(
                    'value for key \\"foo\\" must be not empty'
                );
            });
        });

        describe('when testing log_level with a valid config', () => {
            it('should return a completed and valid jobConfig', () => {
                const schema = jobSchema(context);
                const job = {
                    log_level: 'trace',
                    operations: [
                        {
                            _op: 'noop',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                const validJob = {
                    analytics: true,
                    lifecycle: 'once',
                    max_retries: 3,
                    name: 'Custom Job',
                    apis: [],
                    log_level: 'trace',
                    operations: [{ _op: 'noop' }, { _op: 'noop' }],
                    slicers: 1,
                };

                const { config: jobConfig } = validateJobConfig(schema, job, context);
                delete (jobConfig as any).workers;
                expect(jobConfig).toMatchObject(validJob);
            });
        });

        describe('when testing log_level with an invalid config', () => {
            const logLevelStrings = Object.keys(logLevels);

            it('should throw an error when given non-string', () => {
                const schema = jobSchema(context);
                const job = {
                    log_level: 10,
                    operations: [
                        {
                            _op: 'test-reader',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                expect(() => validateJobConfig(schema, job, context)).toThrow(`must be one of the following: ${logLevelStrings}`);
            });

            it('should throw an error when given a string that isn\'t a log level', () => {
                const schema = jobSchema(context);
                const job = {
                    log_level: 'errror',
                    operations: [
                        {
                            _op: 'test-reader',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                expect(() => validateJobConfig(schema, job, context)).toThrow(`must be one of the following: ${logLevelStrings}`);
            });
        });

        describe('when testing slicers with a invalid config', () => {
            it('should throw an error', () => {
                const schema = jobSchema(context);
                const job = {
                    slicers: 0,
                    operations: [
                        {
                            _op: 'test-reader',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                expect(() => validateJobConfig(schema, job, context)).toThrow('must be valid integer greater than zero');
            });
        });

        describe('when testing workers with a invalid config', () => {
            it('should throw an error', () => {
                const schema = jobSchema(context);
                const job = {
                    workers: 0,
                    operations: [
                        {
                            _op: 'test-reader',
                        },
                        {
                            _op: 'noop',
                        },
                    ],
                };
                expect(() => validateJobConfig(schema, job, context)).toThrow('must be valid integer greater than zero');
            });
        });
    });
});

describe('when validating k8s v2 clustering', () => {
    const context = new TestContext('teraslice-operations');
    context.sysconfig.teraslice.cluster_manager_type = 'kubernetesV2';

    describe('when passed a jobConfig with cpu and memory', () => {
        it('should return a completed and valid jobConfig', () => {
            const schema = jobSchema(context);
            const job = {
                cpu: 1,
                memory: 805306368,
                operations: [
                    {
                        _op: 'noop',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };

            const { config: jobConfig } = validateJobConfig(schema, job, context);
            expect(jobConfig.cpu).toEqual(job.cpu);
            expect(jobConfig.memory).toEqual(job.memory);
        });
    });

    describe('when passed a jobConfig with deprecated cpu and memory', () => {
        it('should return jobProperty deprecation warnings', () => {
            const schema = jobSchema(context);
            const job = {
                name: 'test-job',
                cpu: 1,
                memory: 805306368,
                operations: [
                    {
                        _op: 'noop',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };

            const { warnings } = validateJobConfig(schema, job, context);
            expect(warnings).toBeArrayOfSize(2);
            expect(warnings[0]).toMatchObject({
                type: 'JobValidation',
                reason: {
                    type: 'jobProperty',
                    kind: 'deprecation',
                    reason: {
                        field: 'cpu',
                        description: '"cpu" on a job is deprecated and should use "resources_requests_cpu" instead',
                    },
                },
            });
            expect(warnings[1]).toMatchObject({
                type: 'JobValidation',
                reason: {
                    type: 'jobProperty',
                    kind: 'deprecation',
                    reason: {
                        field: 'memory',
                        description: '"memory" on a job is deprecated and should use "resources_requests_memory" instead',
                    },
                },
            });
        });
    });

    describe('when passed a jobConfig with cpu and memory resources', () => {
        it('should return a completed and valid jobConfig', () => {
            const schema = jobSchema(context);
            const job = {
                resources_requests_cpu: 1,
                resources_requests_memory: 805306368,
                resources_limits_cpu: 1.5,
                resources_limits_memory: 905306368,
                operations: [
                    {
                        _op: 'noop',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };

            const { config: jobConfig } = validateJobConfig(schema, job, context);
            expect(jobConfig.resources_requests_cpu).toEqual(job.resources_requests_cpu);
            expect(jobConfig.resources_requests_memory).toEqual(job.resources_requests_memory);
            expect(jobConfig.resources_limits_cpu).toEqual(job.resources_limits_cpu);
            expect(jobConfig.resources_limits_memory).toEqual(job.resources_limits_memory);
        });
    });

    describe('when passed a jobConfig with old and new cpu and memory resources', () => {
        it('should throw an exception', () => {
            const schema = jobSchema(context);
            const job = {
                cpu: 1,
                memory: 805306368,
                resources_requests_cpu: 1,
                resources_limits_cpu: 1.5,
                resources_requests_memory: 805306368,
                resources_limits_memory: 905306368,
                operations: [
                    {
                        _op: 'noop',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };

            expect(() => {
                validateJobConfig(schema, job, context);
            }).toThrow('Validation failed for job config: undefined - cpu/memory can\'t be mixed with resource settings of the same type.');
        });
    });

    describe('when passed a jobConfig with targets', () => {
        const schema = jobSchema(context);

        function makeJob(targets: unknown) {
            return {
                targets,
                operations: [{ _op: 'noop' }, { _op: 'noop' }],
            };
        }

        it('should return a completed and valid jobConfig', () => {
            const job = {
                targets: [
                    {
                        key: 'zone',
                        value: 'west',
                    },
                ],
                operations: [
                    {
                        _op: 'noop',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };

            const validJob = {
                analytics: true,
                assets: null,
                lifecycle: 'once',
                max_retries: 3,
                name: 'Custom Job',
                apis: [],
                operations: [{ _op: 'noop' }, { _op: 'noop' }],
                probation_window: 300000,
                slicers: 1,
                targets: [
                    {
                        key: 'zone',
                        value: 'west',
                    },
                ],
                volumes: [],
            };

            const { config: jobConfig } = validateJobConfig(schema, job, context);
            delete (jobConfig as any).workers;
            expect(jobConfig).toMatchObject(validJob);
        });

        it('should accept a target with no constraint', () => {
            const targets = [{ key: 'zone', value: 'west' }];
            const { config } = validateJobConfig(schema, makeJob(targets), context);
            expect(config.targets).toEqual(targets);
        });

        it.each(['required', 'preferred', 'accepted'])('should accept a "%s" constraint', (constraint) => {
            const targets = [{ key: 'zone', value: 'west', constraint }];
            const { config } = validateJobConfig(schema, makeJob(targets), context);
            expect(config.targets).toEqual(targets);
        });

        it('should accept a mix of constraints', () => {
            const targets = [
                { key: 'zone', value: 'west' },
                { key: 'zone', value: 'west', constraint: 'required' },
                { key: 'region', value: 'texas', constraint: 'preferred' },
                { key: 'gpu', value: 'true', constraint: 'accepted' },
            ];
            const { config } = validateJobConfig(schema, makeJob(targets), context);
            expect(config.targets).toEqual(targets);
        });

        it('should accept a null constraint, which defaults to required', () => {
            const targets = [{ key: 'zone', value: 'west', constraint: null }];
            const { config } = validateJobConfig(schema, makeJob(targets), context);
            expect(config.targets).toEqual(targets);
        });

        it('should reject an empty string constraint', () => {
            const targets = [{ key: 'zone', value: 'west', constraint: '' }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('if defined \'constraint\' must be one of');
        });

        it('should reject an invalid constraint', () => {
            const targets = [{ key: 'zone', value: 'west', constraint: 'preffered' }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('if defined \'constraint\' must be one of required,preferred,accepted');
        });

        it('should reject an invalid constraint even when other targets are valid', () => {
            const targets = [
                { key: 'zone', value: 'west', constraint: 'required' },
                { key: 'region', value: 'texas', constraint: 'Required' },
            ];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('if defined \'constraint\' must be one of');
        });

        it('should reject a non-string constraint', () => {
            const targets = [{ key: 'zone', value: 'west', constraint: 1 }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('if defined \'constraint\' must be one of');
        });

        it('should reject a missing key', () => {
            const targets = [{ value: 'west' }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('needs to have a field \'key\' of type string');
        });

        it('should reject a non-string key', () => {
            const targets = [{ key: 1, value: 'west' }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('needs to have a field \'key\' of type string');
        });

        it('should reject a missing value', () => {
            const targets = [{ key: 'zone' }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('needs to have a field \'value\' of type string');
        });

        it('should reject a non-string value', () => {
            const targets = [{ key: 'zone', value: 42 }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('needs to have a field \'value\' of type string');
        });

        it('should include the offending target in the error, not [object Object]', () => {
            const targets = [{ key: 'zone', value: 42 }];
            let message = '';
            try {
                validateJobConfig(schema, makeJob(targets), context);
            } catch (err) {
                message = (err as Error).message;
            }
            expect(message).not.toContain('[object Object]');
            expect(message).toContain('zone');
        });

        it('should reject a non-array', () => {
            expect(() => validateJobConfig(schema, makeJob({ key: 'zone', value: 'west' }), context))
                .toThrow('must be array');
        });

        it('should reject a misspelled field', () => {
            const targets = [{ key: 'zone', value: 'west', constrant: 'preferred' }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('has unknown field(s) constrant');
        });

        it('should list every unknown field', () => {
            const targets = [{
                key: 'zone', value: 'west', foo: 1, bar: 2
            }];
            expect(() => validateJobConfig(schema, makeJob(targets), context))
                .toThrow('has unknown field(s) foo, bar');
        });
    });

    describe('when passed a jobConfig with volumes', () => {
        it('should return a completed and valid jobConfig', () => {
            const schema = jobSchema(context);
            const job = {
                volumes: [
                    {
                        name: 'pvc-name',
                        path: '/srv',
                    },
                ],
                operations: [
                    {
                        _op: 'noop',
                    },
                    {
                        _op: 'noop',
                    },
                ],
            };
            const validJob = {
                analytics: true,
                assets: null,
                lifecycle: 'once',
                max_retries: 3,
                name: 'Custom Job',
                apis: [],
                env_vars: {},
                operations: [{ _op: 'noop' }, { _op: 'noop' }],
                probation_window: 300000,
                targets: [],
                volumes: [
                    {
                        name: 'pvc-name',
                        path: '/srv',
                    },
                ],
                slicers: 1,
            };

            const { config: jobConfig } = validateJobConfig(schema, job, context);
            delete (jobConfig as any).workers;
            expect(jobConfig).toMatchObject(validJob);
        });
    });
});
