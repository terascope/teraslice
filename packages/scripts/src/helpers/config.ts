import ipPkg from 'ip';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { customAlphabet } from 'nanoid';
import {
    toSafeString, isCI, toIntegerOrThrow,
    SchemaValidator, toBoolean, trim, padEnd
} from '@terascope/core-utils';
import { TestEnv, Terafoundation, ScriptsTestEnv, Service } from '@terascope/types';
import { getLatestTerasliceImageTag } from './github.js';

function newId(prefix?: string, lowerCase = false, length = 15): string {
    let characters = '-0123456789abcdefghijklmnopqrstuvwxyz';
    if (!lowerCase) {
        characters += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    }
    let id = trim(customAlphabet(characters, length)(), '-');
    id = padEnd(id, length, 'abcdefghijklmnopqrstuvwxyz');
    if (prefix) {
        return `${prefix}-${id}`;
    }
    return id;
}

/** Default opensearch1 version used to populate the CI cache */
const __DEFAULT_OPENSEARCH1_VERSION = '1.3.11';
/** Default opensearch2 version used to populate the CI cache */
const __DEFAULT_OPENSEARCH2_VERSION = '2.15.0';
/** Default opensearch3 version used to populate the CI cache */
const __DEFAULT_OPENSEARCH3_VERSION = '3.10.1';

const __DEFAULT_NODE_VERSION = '24';

const { address } = ipPkg;

const config: TestEnv = {};
let validatedConfig: ScriptsTestEnv;

// Any var computed by config or used by config to compute another var should not set
// an env value within 'configSchema' and should set the default to undefined
const configSchema: Terafoundation.Schema<any> = {
    DEFAULT_OPENSEARCH1_VERSION: {
        default: __DEFAULT_OPENSEARCH1_VERSION,
        format: String,
    },
    DEFAULT_OPENSEARCH2_VERSION: {
        default: __DEFAULT_OPENSEARCH2_VERSION,
        format: String,
    },
    DEFAULT_OPENSEARCH3_VERSION: {
        default: __DEFAULT_OPENSEARCH3_VERSION,
        format: String,
    },
    ENABLE_UTILITY_SVC: {
        default: false,
        format: Boolean,
        env: 'ENABLE_UTILITY_SVC'
    },
    ENV_SERVICES: {
        default: undefined,
        format(val: unknown) {
            if (Array.isArray(val)) {
                for (const name of val) {
                    const servicesArr = Object.values(Service);
                    if (!servicesArr.includes(name)) {
                        throw new Error(`Invalid ENV_SERVICES value. Must be one of ${servicesArr}`);
                    }
                }
            } else {
                throw new Error('ENV_SERVICES must be an array');
            }
        }
    },
    TEST_TERASLICE: {
        default: false,
        format: Boolean,
        env: 'TEST_TERASLICE'
    },
    TEST_OPENSEARCH: {
        default: false,
        format: Boolean,
        env: 'TEST_OPENSEARCH'
    },
    TEST_KAFKA: {
        default: false,
        format: Boolean,
        env: 'TEST_KAFKA'
    },
    TEST_MINIO: {
        default: false,
        format: Boolean,
        env: 'TEST_MINIO'
    },
    TEST_CEPH: {
        default: false,
        format: Boolean,
        env: 'TEST_CEPH'
    },
    TEST_RESTRAINED_OPENSEARCH: {
        default: false,
        format: Boolean,
        env: 'TEST_RESTRAINED_OPENSEARCH'
    },
    TEST_RABBITMQ: {
        default: false,
        format: Boolean,
        env: 'TEST_RABBITMQ'
    },
    TEST_VALKEY: {
        default: false,
        format: Boolean,
        env: 'TEST_VALKEY'
    },

    // General config
    ATTACH_JEST_DEBUGGER: {
        default: false,
        format: Boolean,
        env: 'ATTACH_JEST_DEBUGGER'
    },
    CERT_PATH: {
        default: undefined,
        format: String,
    },
    CI_COMMIT_REF_SLUG: {
        default: null,
        format: 'optional_string',
        env: 'CI_COMMIT_REF_SLUG'
    },
    DEV_DOCKER_IMAGE: {
        doc: 'Use this to override the default dev docker image tag, if this is set, using DEV_TAG is no longer needed',
        default: null,
        format: 'optional_string',
        env: 'DEV_DOCKER_IMAGE'
    },
    DEV_TAG: {
        default: null,
        format: 'optional_string',
    },
    CLUSTER_NAME: {
        default: undefined,
        format: String
    },
    DOCKER_CACHE_PATH: {
        default: '/tmp/docker_cache',
        format: String,
        env: 'DOCKER_CACHE_PATH'
    },
    DOCKER_IMAGES_PATH: {
        default: undefined,
        format: String,
    },
    DOCKER_IMAGE_LIST_PATH: {
        default: undefined,
        format: String,
    },
    DOCKER_NETWORK_NAME: {
        default: null,
        format: 'optional_string',
        env: 'DOCKER_NETWORK_NAME'
    },
    ENCRYPTION_ENABLED: {
        default: undefined,
        format: Boolean,
    },
    FORCE_COLOR: {
        default: undefined,
        format: ['0', '1'],
    },
    HOST_IP: {
        default: undefined,
        format: String,
    },
    JEST_MAX_WORKERS: {
        default: null,
        format: 'optional_int',
        env: 'JEST_MAX_WORKERS'
    },
    MAX_PROJECTS_PER_BATCH: {
        default: undefined,
        format: 'int',
    },
    NODE_VERSION: {
        doc: 'Node version to use. This overrides the value in the Dockerfile',
        default: __DEFAULT_NODE_VERSION,
        format: String,
        env: 'NODE_VERSION'
    },
    NPM_DEFAULT_REGISTRY: {
        default: 'https://registry.npmjs.org/',
        format: String,
    },
    REPORT_COVERAGE: {
        default: false,
        format: Boolean,
        env: 'REPORT_COVERAGE'
    },
    SERVICE_HEAP_OPTS: {
        default: '-Xms512m -Xmx512m',
        format: String,
        env: 'SERVICE_HEAP_OPTS'
    },
    FILE_LOGGING: {
        default: true,
        format: Boolean,
        env: 'FILE_LOGGING'
    },
    SERVICE_UP_TIMEOUT: {
        doc: 'The timeout for how long a service has to stand up',
        default: '2m',
        format: String,
        env: 'SERVICE_UP_TIMEOUT'
    },
    SERVICES_USE_TMPFS: {
        default: true,
        format: Boolean,
        env: 'SERVICES_USE_TMPFS'
    },
    SKIP_DOCKER_BUILD_IN_E2E: {
        doc: 'Use this to skip the docker build command in e2e tests, this might be '
            + 'useful if you pull down a cache image outside of this and you know it '
            + 'is up-to-date',
        default: false,
        format: Boolean,
        env: 'SKIP_DOCKER_BUILD_IN_E2E'
    },
    SKIP_DOCKER_BUILD_IN_K8S: {
        default: false,
        format: Boolean,
        env: 'SKIP_DOCKER_BUILD_IN_K8S'
    },
    SKIP_E2E_OUTPUT_LOGS: {
        default: undefined,
        format: Boolean,
    },
    SKIP_GIT_COMMANDS: {
        doc: 'When set this will skip git commands. This is useful for Dockerfile when git is not available or does not work',
        default: false,
        format: Boolean,
        env: 'SKIP_GIT_COMMANDS'
    },
    SKIP_IMAGE_DELETION: {
        default: false,
        format: Boolean,
        env: 'SKIP_IMAGE_DELETION'
    },
    TERASLICE_IMAGE: {
        default: null,
        format: 'optional_string',
        env: 'TERASLICE_IMAGE'
    },
    TERASLICE_DOCKER_VOLUME_PATHS: {
        default: null,
        format: 'optional_string',
        env: 'TERASLICE_DOCKER_VOLUME_PATHS'
    },
    TERASLICE_VERSION: {
        default: null,
        format: 'optional_string',
    },
    TERASLICE_DOCKER_IMAGE: {
        default: 'ghcr.io/terascope/teraslice',
        format: String,
        env: 'TERASLICE_DOCKER_IMAGE'
    },
    TERASLICE_HOST: {
        default: undefined,
        format: String,
    },
    TEST_NAMESPACE: {
        default: undefined,
        format: String
    },
    USE_EXISTING_SERVICES: {
        default: false,
        format: Boolean,
        env: 'USE_EXISTING_SERVICES'
    },
    // Kafka config
    ENCRYPT_KAFKA: {
        default: undefined,
        format: Boolean,
    },
    KAFKA_ADVERTISED_LISTENERS: {
        default: undefined,
        format: String,
    },
    KAFKA_AUTO_CREATE_TOPICS_ENABLE: {
        default: 'true',
        format: String,
        env: 'KAFKA_AUTO_CREATE_TOPICS_ENABLE'
    },
    KAFKA_BROKER: {
        default: undefined,
        format: String,
    },
    KAFKA_CONTROLLER_LISTENER_NAMES: {
        default: 'CONTROLLER',
        format: String,
        env: 'KAFKA_CONTROLLER_LISTENER_NAMES'
    },
    KAFKA_CONTROLLER_QUORUM_VOTERS: {
        default: '1@0.0.0.0:9093',
        format: String,
        env: 'KAFKA_CONTROLLER_QUORUM_VOTERS'
    },
    KAFKA_DOCKER_IMAGE: {
        default: 'apache/kafka',
        format: String,
        env: 'KAFKA_DOCKER_IMAGE'
    },
    KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: {
        default: '0',
        format: String,
        env: 'KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS'
    },
    KAFKA_HOSTNAME: {
        default: undefined,
        format: String,
    },
    KAFKA_INTER_BROKER_LISTENER_NAME: {
        default: 'INTERNAL',
        format: String,
        env: 'KAFKA_INTER_BROKER_LISTENER_NAME'
    },
    KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: {
        default: undefined,
        format: String,
    },
    KAFKA_LISTENERS: {
        default: undefined,
        format: String,
    },
    KAFKA_NAME: {
        default: 'kafka',
        format: String,
        env: 'KAFKA_NAME'
    },
    KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: {
        default: '1',
        format: String,
        env: 'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR'
    },
    KAFKA_NODE_ID: {
        default: '1',
        format: String,
        env: 'KAFKA_NODE_ID'
    },
    KAFKA_PORT: {
        default: undefined,
        format: Number,
    },
    KAFKA_PROCESS_ROLES: {
        default: 'broker,controller',
        format: String,
        env: 'KAFKA_PROCESS_ROLES'
    },
    KAFKA_SECRETS_DIR: {
        default: '/etc/kafka/secrets',
        format: String,
        env: 'KAFKA_SECRETS_DIR'
    },
    KAFKA_SECURITY_PROTOCOL: {
        default: undefined,
        format: String,
    },
    KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: {
        default: '1',
        format: String,
        env: 'KAFKA_TRANSACTION_STATE_LOG_MIN_ISR'
    },
    KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: {
        default: '1',
        format: String,
        env: 'KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR'
    },
    KAFKA_VERSION: {
        default: '3.7.2',
        format: String,
        env: 'KAFKA_VERSION'
    },

    // Kind and K8S config
    KIND_DOCKER_IMAGE: {
        default: 'kindest/node',
        format: String,
        env: 'KIND_DOCKER_IMAGE'
    },
    KIND_VERSION: {
        doc: 'Version of kind we run on in CI. This is NOT the version in the '
            + 'kindest/node docker image tag. That is the K8S_VERSION. When updating, ensure this '
            + 'version has a pre-build node image for the K8S_VERSION.',
        default: 'v0.32.0',
        format: String,
        env: 'KIND_VERSION'
    },
    K8S_VERSION: {
        doc: 'Default version of kubernetes. This is used as the kind docker image version as well '
            + 'as the kubectl version in CI',
        default: 'v1.34.8',
        format: String,
        env: 'K8S_VERSION'
    },

    // Ceph config
    CEPH_ACCESS_KEY: {
        doc: 'S3 access key for the Ceph RGW test user. A throwaway credential '
            + 'for a disposable local cluster, not a secret.',
        default: 'cephtestaccesskey',
        format: String,
        env: 'CEPH_ACCESS_KEY'
    },
    CEPH_DOCKER_IMAGE: {
        default: 'quay.io/ceph/ceph',
        format: String,
        env: 'CEPH_DOCKER_IMAGE'
    },
    CEPH_OPERATOR_DOCKER_IMAGE: {
        doc: 'The Rook operator image (k8s path). Cached + kind-loaded like the '
            + 'other service images.',
        default: 'docker.io/rook/ceph',
        format: String,
        env: 'CEPH_OPERATOR_DOCKER_IMAGE'
    },
    CEPH_OPERATOR_VERSION: {
        doc: 'The Rook operator + cluster chart/image version (k8s path). Keep in '
            + 'sync with helm/values.yaml `ceph.operatorVersion`.',
        default: 'v1.20.7',
        format: String,
        env: 'CEPH_OPERATOR_VERSION'
    },
    CEPH_NAMESPACE: {
        doc: 'Namespace the Rook operator + CephCluster run in (k8s path). Keep in '
            + 'sync with helm/values.yaml `ceph.namespace`.',
        default: 'rook-ceph',
        format: String,
        env: 'CEPH_NAMESPACE'
    },
    CEPH_STORE_NAME: {
        doc: 'Name of the CephObjectStore (k8s path). Keep in sync with '
            + 'helm/values.yaml `ceph.storeName`.',
        default: 'teraslice-store',
        format: String,
        env: 'CEPH_STORE_NAME'
    },
    CEPH_DASHBOARD_PORT: {
        doc: 'Host port the ceph-mgr dashboard NodePort maps to (k8s path).',
        default: 8443,
        format: Number,
        env: 'CEPH_DASHBOARD_PORT'
    },
    CEPH_HOST: {
        default: undefined,
        format: String,
    },
    CEPH_HOSTNAME: {
        default: undefined,
        format: String,
    },
    CEPH_NAME: {
        default: 'ceph',
        format: String,
        env: 'CEPH_NAME'
    },
    CEPH_OSD_COUNT: {
        doc: 'Number of OSDs in the Ceph test cluster.',
        default: 1,
        format: Number,
        env: 'CEPH_OSD_COUNT'
    },
    CEPH_OSD_SIZE: {
        doc: 'Size of each OSD\'s BlueStore file. Sparse, so it costs nothing '
            + 'until written to.',
        default: '10G',
        format: String,
        env: 'CEPH_OSD_SIZE'
    },
    CEPH_PROTOCOL: {
        default: undefined,
        format: ['http', 'https'],
    },
    CEPH_PORT: {
        default: undefined,
        format: Number,
    },
    CEPH_SECRET_KEY: {
        doc: 'S3 secret key for the Ceph RGW test user. A throwaway credential '
            + 'for a disposable local cluster, not a secret.',
        default: 'cephtestsecretkey',
        format: String,
        env: 'CEPH_SECRET_KEY'
    },
    CEPH_USER: {
        default: 'test',
        format: String,
        env: 'CEPH_USER'
    },
    CEPH_VERSION: {
        default: 'v19.2.6',
        format: String,
        env: 'CEPH_VERSION'
    },
    ENCRYPT_CEPH: {
        default: undefined,
        format: Boolean,
    },

    // Minio config
    ENCRYPT_MINIO: {
        default: undefined,
        format: Boolean,
    },
    MINIO_ACCESS_KEY: {
        default: 'minioadmin',
        format: String,
        env: 'MINIO_ACCESS_KEY'
    },
    MINIO_DOCKER_IMAGE: {
        default: 'minio/minio',
        format: String,
        env: 'MINIO_DOCKER_IMAGE'
    },
    MINIO_HOST: {
        default: undefined,
        format: String,
    },
    MINIO_HOSTNAME: {
        default: undefined,
        format: String,
    },
    MINIO_NAME: {
        default: 'minio',
        format: String,
        env: 'MINIO_NAME'
    },
    MINIO_PORT: {
        default: undefined,
        format: Number,
    },
    MINIO_PROTOCOL: {
        default: undefined,
        format: ['http', 'https'],
    },
    MINIO_SECRET_KEY: {
        default: 'minioadmin',
        format: String,
        env: 'MINIO_SECRET_KEY'
    },
    MINIO_UI_PORT: {
        default: 49001,
        format: Number,
        env: 'MINIO_UI_PORT'
    },
    MINIO_VERSION: {
        default: 'RELEASE.2024-08-29T01-40-52Z',
        format: String,
        env: 'MINIO_VERSION'
    },

    // OpenSearch config
    ENCRYPT_OPENSEARCH: {
        default: undefined,
        format: Boolean,
    },
    OPENSEARCH_DOCKER_IMAGE: {
        default: 'opensearchproject/opensearch',
        format: String,
        env: 'OPENSEARCH_DOCKER_IMAGE'
    },
    OPENSEARCH_HOST: {
        default: undefined,
        format: String,
    },
    OPENSEARCH_HOSTNAME: {
        default: undefined,
        format: String,
    },
    OPENSEARCH_NAME: {
        default: 'opensearch',
        format: String,
        env: 'OPENSEARCH_NAME'
    },
    OPENSEARCH_PASSWORD: {
        default: undefined,
        format: String,
    },
    OPENSEARCH_PORT: {
        default: undefined,
        format: Number,
    },
    OPENSEARCH_PROTOCOL: {
        default: undefined,
        format: ['http', 'https'],
    },
    OPENSEARCH_SSL_HOST: {
        default: undefined,
        format: String,
    },
    OPENSEARCH_USER: {
        default: undefined,
        format: String,
    },
    OPENSEARCH_VERSION: {
        default: __DEFAULT_OPENSEARCH2_VERSION,
        format: String,
        env: 'OPENSEARCH_VERSION'
    },
    RESTRAINED_OPENSEARCH_HOST: {
        default: undefined,
        format: String,
    },
    RESTRAINED_OPENSEARCH_PORT: {
        default: undefined,
        format: Number,
    },

    // RabbitMQ config
    RABBITMQ_DOCKER_IMAGE: {
        default: 'rabbitmq',
        format: String,
        env: 'RABBITMQ_DOCKER_IMAGE'
    },
    RABBITMQ_HOST: {
        default: undefined,
        format: String,
    },
    RABBITMQ_HOSTNAME: {
        default: undefined,
        format: String,
    },
    RABBITMQ_MANAGEMENT: {
        default: undefined,
        format: String,
    },
    RABBITMQ_MANAGEMENT_PORT: {
        default: undefined,
        format: Number,
    },
    RABBITMQ_NAME: {
        default: 'rabbitmq',
        format: String,
        env: 'RABBITMQ_NAME'
    },
    RABBITMQ_PASSWORD: {
        default: 'guest',
        format: String,
        env: 'RABBITMQ_PASSWORD'
    },
    RABBITMQ_PORT: {
        default: undefined,
        format: Number,
    },
    RABBITMQ_USER: {
        default: 'guest',
        format: String,
        env: 'RABBITMQ_USER'
    },
    RABBITMQ_VERSION: {
        default: '3.13.7-management',
        format: String,
        env: 'RABBITMQ_VERSION'
    },

    // Teraslice Config
    ASSET_STORAGE_CONNECTION: {
        default: 'default',
        format: String,
        env: 'ASSET_STORAGE_CONNECTION'
    },
    ASSET_STORAGE_CONNECTION_TYPE: {
        default: 'elasticsearch-next',
        format: String,
        env: 'ASSET_STORAGE_CONNECTION_TYPE'
    },
    CLUSTERING_TYPE: {
        default: 'kubernetesV2',
        format: ['kubernetesV2'],
        env: 'CLUSTERING_TYPE'
    },
    SEARCH_TEST_HOST: {
        default: undefined,
        format: String,
    },
    TERASLICE_PORT: {
        default: undefined,
        format: Number,
    },
    TEST_PLATFORM: {
        default: 'native',
        format: ['native', 'kubernetesV2'],
        env: 'TEST_PLATFORM'
    },

    // Utility service config
    UTILITY_SVC_DOCKER_IMAGE: {
        default: 'teraslice-utility',
        format: String,
        env: 'UTILITY_SVC_DOCKER_IMAGE'
    },
    UTILITY_SVC_DOCKER_PROJECT_PATH: {
        default: 'packages/scripts/helm/utility',
        format: String,
        env: 'UTILITY_SVC_DOCKER_PROJECT_PATH'
    },
    UTILITY_SVC_NAME: {
        default: 'utility-svc',
        format: String,
        env: 'UTILITY_SVC_NAME'
    },
    UTILITY_SVC_VERSION: {
        default: '0.0.1',
        format: String,
        env: 'UTILITY_SVC_VERSION'
    },

    // Valkey Config
    ENCRYPT_VALKEY: {
        default: undefined,
        format: Boolean
    },
    VALKEY_DOCKER_IMAGE: {
        default: 'valkey/valkey-bundle',
        format: String,
        env: 'VALKEY_DOCKER_IMAGE'
    },
    VALKEY_HOST: {
        default: undefined,
        format: String
    },
    VALKEY_HOSTNAME: {
        default: undefined,
        format: String
    },
    VALKEY_NAME: {
        default: 'valkey',
        format: String,
        env: 'VALKEY_NAME'
    },
    VALKEY_PORT: {
        default: undefined,
        format: Number
    },
    VALKEY_VERSION: {
        default: '9.0.2',
        format: String,
        env: 'VALKEY_VERSION'
    },
};

const forceColor = process.env.FORCE_COLOR || '1';
config.FORCE_COLOR = toBoolean(forceColor)
    ? '1'
    : '0';

config.HOST_IP = process.env.HOST_IP || address();

config.ENCRYPT_KAFKA = toBoolean(process.env.ENCRYPT_KAFKA) || false;
config.KAFKA_HOSTNAME = process.env.KAFKA_HOSTNAME || config.HOST_IP;
config.KAFKA_PORT = Number(process.env.KAFKA_PORT) || 49094;
config.KAFKA_BROKER = `${config.KAFKA_HOSTNAME}:${config.KAFKA_PORT}`;
config.KAFKA_SECURITY_PROTOCOL = process.env.KAFKA_SECURITY_PROTOCOL || (config.ENCRYPT_KAFKA ? 'SSL' : 'PLAINTEXT');

// Listener defaults differ between docker and k8s, and between SSL and non-SSL in k8s.
// k8s values must match the configurationOverrides defaults in kafka.yaml.gotmpl.
const isK8s = process.env.TEST_PLATFORM === 'kubernetesV2';

if (isK8s && config.ENCRYPT_KAFKA) {
    config.KAFKA_ADVERTISED_LISTENERS = process.env.KAFKA_ADVERTISED_LISTENERS
        || 'TLS://kafka-headless.services-dev1.svc.cluster.local:9094,EXTERNAL://localhost:49094';
    config.KAFKA_LISTENER_SECURITY_PROTOCOL_MAP = process.env.KAFKA_LISTENER_SECURITY_PROTOCOL_MAP
        || 'PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT,TLS:SSL,EXTERNAL:SSL';
    config.KAFKA_LISTENERS = process.env.KAFKA_LISTENERS
        || 'PLAINTEXT://0.0.0.0:9092,CONTROLLER://0.0.0.0:9093,TLS://0.0.0.0:9094,EXTERNAL://0.0.0.0:30094';
} else if (isK8s) {
    config.KAFKA_ADVERTISED_LISTENERS = process.env.KAFKA_ADVERTISED_LISTENERS
        || 'EXTERNAL://localhost:9094';
    config.KAFKA_LISTENER_SECURITY_PROTOCOL_MAP = process.env.KAFKA_LISTENER_SECURITY_PROTOCOL_MAP
        || 'PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT,EXTERNAL:PLAINTEXT';
    config.KAFKA_LISTENERS = process.env.KAFKA_LISTENERS
        || 'PLAINTEXT://0.0.0.0:9092,CONTROLLER://0.0.0.0:9093,EXTERNAL://0.0.0.0:30094';
} else {
    config.KAFKA_ADVERTISED_LISTENERS = process.env.KAFKA_ADVERTISED_LISTENERS
        || `INTERNAL://${config.KAFKA_HOSTNAME}:${config.KAFKA_PORT}`;
    config.KAFKA_LISTENER_SECURITY_PROTOCOL_MAP = process.env.KAFKA_LISTENER_SECURITY_PROTOCOL_MAP
        || `INTERNAL:${config.KAFKA_SECURITY_PROTOCOL}, CONTROLLER:PLAINTEXT`;
    config.KAFKA_LISTENERS = process.env.KAFKA_LISTENERS
        || `INTERNAL://0.0.0.0:${config.KAFKA_PORT}, CONTROLLER://:9093`;
}

config.ENCRYPT_MINIO = toBoolean(process.env.ENCRYPT_MINIO) || false;
config.MINIO_HOSTNAME = process.env.MINIO_HOSTNAME || config.HOST_IP;
config.MINIO_PORT = Number(process.env.MINIO_PORT) || 49000;
config.MINIO_PROTOCOL = config.ENCRYPT_MINIO ? 'https' : 'http';
config.MINIO_HOST = `${config.MINIO_PROTOCOL}://${config.MINIO_HOSTNAME}:${config.MINIO_PORT}`;

config.ENCRYPT_CEPH = toBoolean(process.env.ENCRYPT_CEPH) || false;
config.CEPH_HOSTNAME = process.env.CEPH_HOSTNAME || config.HOST_IP;
config.CEPH_PORT = Number(process.env.CEPH_PORT) || 47480;
config.CEPH_PROTOCOL = config.ENCRYPT_CEPH ? 'https' : 'http';
config.CEPH_HOST = `${config.CEPH_PROTOCOL}://${config.CEPH_HOSTNAME}:${config.CEPH_PORT}`;

config.RABBITMQ_PORT = Number(process.env.RABBITMQ_PORT) || 45672;
config.RABBITMQ_MANAGEMENT_PORT = Number(process.env.RABBITMQ_MANAGEMENT_PORT) || 55672;
config.RABBITMQ_HOSTNAME = process.env.RABBITMQ_HOSTNAME || config.HOST_IP;
config.RABBITMQ_HOST = `http://${config.RABBITMQ_HOSTNAME}:${config.RABBITMQ_PORT}`;
config.RABBITMQ_MANAGEMENT = `http://${config.RABBITMQ_HOSTNAME}:${config.RABBITMQ_MANAGEMENT_PORT}`;

config.ENCRYPT_OPENSEARCH = toBoolean(process.env.ENCRYPT_OPENSEARCH) || false;
config.OPENSEARCH_PROTOCOL = config.ENCRYPT_OPENSEARCH ? 'https' : 'http';
config.OPENSEARCH_HOSTNAME = process.env.OPENSEARCH_HOSTNAME || config.HOST_IP;
config.OPENSEARCH_PORT = Number(process.env.OPENSEARCH_PORT) || 49210;
config.OPENSEARCH_USER = process.env.OPENSEARCH_USER || 'admin';
config.OPENSEARCH_PASSWORD = process.env.OPENSEARCH_PASSWORD || 'admin';
config.OPENSEARCH_HOST = `${config.OPENSEARCH_PROTOCOL}://${config.OPENSEARCH_USER}:${config.OPENSEARCH_PASSWORD}@${config.OPENSEARCH_HOSTNAME}:${config.OPENSEARCH_PORT}`;
config.OPENSEARCH_SSL_HOST = `https://${config.OPENSEARCH_HOSTNAME}:${config.OPENSEARCH_PORT}`;

config.RESTRAINED_OPENSEARCH_PORT = Number(process.env.RESTRAINED_OPENSEARCH_PORT) || 49206;
config.RESTRAINED_OPENSEARCH_HOST = `http://${config.OPENSEARCH_USER}:${config.OPENSEARCH_PASSWORD}@${config.OPENSEARCH_HOSTNAME}:${config.RESTRAINED_OPENSEARCH_PORT}`;

config.ENCRYPT_VALKEY = toBoolean(process.env.ENCRYPT_VALKEY) || false;
config.VALKEY_HOSTNAME = process.env.VALKEY_HOSTNAME || config.HOST_IP;
config.VALKEY_PORT = Number(process.env.VALKEY_PORT) | 46379;
config.VALKEY_HOST = `${config.VALKEY_HOSTNAME}:${config.VALKEY_PORT}`;

// make sure the string doesn't contain unwanted characters
config.DEV_TAG = toSafeString((
    process.env.DEV_TAG
    || process.env.CI_COMMIT_REF_SLUG
    || 'local'
    // convert dependabot/npm_and_yarn/dep-x.x.x to dependabot
).split('/', 1)[0]);

config.SKIP_E2E_OUTPUT_LOGS = toBoolean(process.env.SKIP_E2E_OUTPUT_LOGS) ?? (!isCI ? true : false);

/**
 * jest or our tests have a memory leak, limiting this seems to help
*/
config.MAX_PROJECTS_PER_BATCH = toIntegerOrThrow(process.env.MAX_PROJECTS_PER_BATCH ?? 5);

config.ENCRYPTION_ENABLED = toBoolean(process.env.ENCRYPT_CEPH)
    || toBoolean(process.env.ENCRYPT_KAFKA)
    || toBoolean(process.env.ENCRYPT_MINIO)
    || toBoolean(process.env.ENCRYPT_OPENSEARCH);

config.CERT_PATH = process.env.CERT_PATH
    || (config.ENCRYPTION_ENABLED
        ? fs.mkdtempSync(path.join(os.tmpdir(), 'ts-CAs'))
        : 'tmp/ts-certs');

const testOpensearch = toBoolean(process.env.TEST_OPENSEARCH);
const testRestrainedOpensearch = toBoolean(process.env.TEST_RESTRAINED_OPENSEARCH);
const testTeraslice = toBoolean(process.env.TEST_TERASLICE);

config.TERASLICE_PORT = Number(process.env.TERASLICE_PORT) || 45678;
config.TERASLICE_HOST = `http://${config.HOST_IP}:${config.TERASLICE_PORT}`;

config.ENV_SERVICES = [
    testOpensearch || testTeraslice ? Service.Opensearch : undefined,
    toBoolean(process.env.TEST_KAFKA) ? Service.Kafka : undefined,
    toBoolean(process.env.TEST_MINIO) ? Service.Minio : undefined,
    toBoolean(process.env.TEST_CEPH) ? Service.Ceph : undefined,
    testRestrainedOpensearch ? Service.RestrainedOpensearch : undefined,
    toBoolean(process.env.TEST_RABBITMQ) ? Service.RabbitMQ : undefined,
    toBoolean(process.env.TEST_VALKEY) ? Service.Valkey : undefined,
    toBoolean(process.env.ENABLE_UTILITY_SVC) ? Service.Utility : undefined,
    testTeraslice ? Service.Teraslice : undefined,
]
    .filter(Boolean) as Service[];

const __DEFAULT_TEST_HOST = config.OPENSEARCH_HOST;
let testHost = __DEFAULT_TEST_HOST;

if (testOpensearch) {
    testHost = config.OPENSEARCH_HOST;
} else if (testRestrainedOpensearch) {
    testHost = config.RESTRAINED_OPENSEARCH_HOST;
}

config.SEARCH_TEST_HOST = process.env.SEARCH_TEST_HOST || testHost;

config.DOCKER_IMAGES_PATH = process.env.DOCKER_IMAGES_PATH || './images';
config.DOCKER_IMAGE_LIST_PATH = process.env.DOCKER_IMAGE_LIST_PATH || `${config.DOCKER_IMAGES_PATH}/image-list.txt`;

config.TEST_NAMESPACE = process.env.TEST_NAMESPACE || 'ts_test';
config.CLUSTER_NAME = process.env.CLUSTER_NAME
    || newId(`${config.TEST_NAMESPACE}`, true, 2);

try {
    const configValidator = new SchemaValidator<ScriptsTestEnv>(configSchema, 'scriptsConfigSchema');
    validatedConfig = configValidator.validate(config);
} catch (err) {
    throw new Error(`ts-scripts config validation failed: ${err}`);
}

export default validatedConfig;

export async function resolveTerasliceVersion(): Promise<void> {
    const image = validatedConfig.TERASLICE_IMAGE;
    if (image) {
        const tagIndex = image.lastIndexOf(':');
        // a colon before the last slash is a registry port, not a tag
        if (tagIndex > image.lastIndexOf('/')) {
            validatedConfig.TERASLICE_DOCKER_IMAGE = image.slice(0, tagIndex);
            validatedConfig.TERASLICE_VERSION = image.slice(tagIndex + 1);
        } else {
            validatedConfig.TERASLICE_DOCKER_IMAGE = image;
            validatedConfig.TERASLICE_VERSION = 'latest';
        }
    } else {
        validatedConfig.TERASLICE_VERSION = await getLatestTerasliceImageTag();
    }
}
