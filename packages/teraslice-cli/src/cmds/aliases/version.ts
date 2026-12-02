import { CMD } from '../../interfaces.js';
import reply from '../../helpers/reply.js';
import Config from '../../helpers/config.js';
import YargsOptions from '../../helpers/yargs-options.js';
import { detectApiVersion } from '../../helpers/utils.js';
import { ApiVersion } from '../../helpers/aliases.js';

const yargsOptions = new YargsOptions();

export default {
    command: 'version <cluster-alias> [api-version]',
    describe: 'Set the API version an alias uses. Without an api-version, the cluster is probed and the highest available version is used. v2 is only set if the cluster supports it.\n',
    exclude: 'lib',
    builder(yargs) {
        yargs.positional('cluster-alias', yargsOptions.buildPositional('cluster-alias'));
        yargs.positional('api-version', yargsOptions.buildPositional('api-version'));
        yargs.options('config-dir', yargsOptions.buildOption('config-dir'));
        yargs.options('output', yargsOptions.buildOption('output'));
        yargs.options('list', yargsOptions.buildOption('list'));
        yargs.example('$0 aliases version cluster1', 'Probe cluster1 and use the highest API version it supports');
        yargs.example('$0 aliases version cluster1 v1', 'Use the /v1 API for cluster1');
        yargs.example('$0 aliases version cluster1 v2', 'Use the /v2 API for cluster1 if it supports it');
        return yargs;
    },
    async handler(argv) {
        const cliConfig = new Config(argv);
        const { clusterAlias } = cliConfig.args;
        let apiVersion: ApiVersion = cliConfig.args.apiVersion;

        // every cluster serves /v1, so only v2 needs checking
        if (apiVersion !== 'v1') {
            const detected = await detectApiVersion(cliConfig.clusterUrl);
            if (apiVersion === 'v2' && detected.apiVersion !== 'v2') {
                reply.fatal(`Unable to set alias ${clusterAlias} to apiVersion v2 because ${detected.reason}`);
            }
            if (detected.reason) {
                reply.warning(`Using apiVersion v1 because ${detected.reason}`);
            }
            ({ apiVersion } = detected);
        }

        try {
            cliConfig.aliases.setApiVersion(clusterAlias, apiVersion);
        } catch (err) {
            reply.fatal(err.message);
        }

        if (cliConfig.args.list) {
            cliConfig.aliases.list(cliConfig.args.output);
        }
        reply.green(`> Set alias ${clusterAlias} to apiVersion ${apiVersion}`);
    }
} as CMD;
