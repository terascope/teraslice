import { CommandModule } from 'yargs';
import path from 'node:path';
import config from '../helpers/config.js';
import {
    launchK8sEnv, rebuildTeraslice, generateTemplateConfig, listVersions
} from '../helpers/k8s-env/index.js';
import { K8sEnvOptions } from '../helpers/k8s-env/interfaces.js';

const cmd: CommandModule = {
    command: 'k8s-env',
    describe: 'Run a local kubernetes dev environment using kind.',
    builder(yargs) {
        return yargs
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' $0 k8s-env', 'Start a kind kubernetes cluster running teraslice from your local repository and elasticsearch.')
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' $0 k8s-env --dev', 'Start a kind kubernetes cluster running teraslice in dev mode. Faster build times.')
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' $0 k8s-env --teraslice-image=ghcr.io/terascope/teraslice:v3.25.3-nodev24.24.0', 'Start a kind kubernetes cluster running teraslice from a specific docker image and elasticsearch.')
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' TEST_KAFKA=\'true\' KAFKA_PORT=\'9092\' $0 k8s-env', 'Start a kind kubernetes cluster running teraslice, opensearch, and kafka.')
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' $0 k8s-env --skip-build', 'Start a kind kubernetes cluster, but skip building a new teraslice docker image.')
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' $0 k8s-env --keep-open', 'Start a kind kubernetes cluster, preserving the kind cluster on failure.')
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' $0 k8s-env --rebuild', 'Stop teraslice, rebuild docker image, and restart teraslice.')
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' $0 k8s-env --rebuild --reset-store', 'Rebuild and also clear the opensearch store.')
            .example('TEST_OPENSEARCH=\'true\' OPENSEARCH_PORT=\'9200\' $0 k8s-env --rebuild --skip-build', 'Restart teraslice without rebuilding docker image.')
            .example('$0 k8s-env --rebuild', 'Rebuild teraslice and redeploy to k8s cluster. ES store data is retained.')
            .option('debug', {
                alias: 'd',
                description: 'This will enabling debug logging and run helmfile diff',
                type: 'boolean',
                default: false,
            })
            .option('skip-build', {
                description: 'Skip building the teraslice docker image',
                type: 'boolean',
                default: config.SKIP_DOCKER_BUILD_IN_K8S
            })
            .option('rebuild', {
                description: 'Stop, rebuild, then restart the teraslice docker image',
                type: 'boolean',
                default: false
            })
            .option('reset-store', {
                description: 'Restart the opensearch service when rebuilding teraslice. This flag is ignored if not accompanied by --rebuild',
                type: 'boolean',
                default: false
            })
            .option('cluster-name', {
                description: 'Name of the kind kubernetes cluster.',
                type: 'string',
                default: 'k8s-env'
            })
            .option('teraslice-image', {
                description: 'Skip build and run teraslice using this image.',
                type: 'string',
                default: config.TERASLICE_IMAGE
            })
            .option('clustering-type', {
                description: 'Clustering version teraslice will use',
                type: 'string',
                default: config.CLUSTERING_TYPE,
                choices: ['kubernetesV2']
            })
            .option('keep-open', {
                description: 'This will cause the kind cluster to remain open after a failure (so it can be debugged).',
                type: 'boolean',
                default: false,
            })
            .option('dev', {
                description: 'Mounts local teraslice to k8s resources for faster development.',
                type: 'boolean',
                default: false
            })
            .option('config-file', {
                description: 'Passes in a path to a config file that will override all settings except --dev',
                type: 'string',
                default: undefined
            })
            .option('generate-config', {
                description: 'Will generate a default templated config file named k8s-config.yaml',
                type: 'boolean',
                default: false
            })
            .option('logs', {
                description: 'Copy kubernetes pod logs to local filesystem',
                type: 'boolean',
                default: false
            })
            .option('list-versions', {
                description: 'Returns a list of kubernetes related versions from the config.',
                type: 'boolean',
                default: false
            })
            .check(() => {
                if (process.env.ASSET_STORAGE_CONNECTION_TYPE === 's3'
                    && process.env.TEST_MINIO !== 'true'
                    && process.env.TEST_CEPH !== 'true') {
                    throw new Error('You chose "s3" as an asset storage but don\'t have an S3 service enabled.\n'
                        + 'Enable one: "pnpm run k8s:minio" / TEST_MINIO=true, or "pnpm run k8s:ceph" / TEST_CEPH=true.\n'
                        + '(For s3 asset storage on Ceph, the intended path is a config file with '
                        + 'ceph.enabled + teraslice.asset_storage_connection_type: s3.)\n');
                }
                return true;
            });
    },
    handler(argv) {
        const k8sOptions: K8sEnvOptions = {
            debug: Boolean(argv['debug']),
            skipBuild: Boolean(argv['skip-build']),
            kindClusterName: argv['cluster-name'] as string,
            terasliceImage: argv['teraslice-image'] as string,
            dev: Boolean(argv.dev),
            clusteringType: argv['clustering-type'] as 'kubernetesV2',
            keepOpen: Boolean(argv['keep-open']),
            logs: Boolean(argv.logs)
        };

        if (argv['config-file'] !== undefined) {
            const configPath = argv['config-file'] as string;
            // Check to see if the path is already absolute
            if (path.isAbsolute(configPath)) {
                k8sOptions.configFile = configPath;
            } else {
                k8sOptions.configFile = path.join(process.cwd(), configPath);
            }
        }

        if (Boolean(argv['list-versions']) === true) {
            return listVersions();
        } else if (Boolean(argv.rebuild) === true) {
            if (argv['reset-store']) {
                k8sOptions.resetStore = true;
            }
            return rebuildTeraslice(k8sOptions);
        } else if (Boolean(argv['generate-config']) === true) {
            return generateTemplateConfig();
        }

        return launchK8sEnv(k8sOptions);
    },
};

export default cmd;
