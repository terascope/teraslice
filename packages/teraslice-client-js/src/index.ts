import Assets from './assets.js';
import Cluster from './cluster.js';
import Ex from './ex.js';
import Executions from './executions.js';
import Job from './job.js';
import Jobs from './jobs.js';
import { ApiVersion, ClientConfig } from './interfaces.js';

/**
 * `V` is inferred from `config.apiVersion`: `new TerasliceClient({ apiVersion: 'v2' })`
 * returns the v2 response types, and leaving out `apiVersion` returns v1's.
 */
class TerasliceClient<V extends ApiVersion = 'v1'> {
    config?: ClientConfig<V>;
    assets: Assets<V>;
    cluster: Cluster<V>;
    jobs: Jobs<V>;
    executions: Executions<V>;

    constructor(config: ClientConfig<V> = {}) {
        this.config = config;
        this.assets = new Assets<V>(config);
        this.cluster = new Cluster<V>(config);
        this.jobs = new Jobs<V>(config);
        this.executions = new Executions<V>(config);
    }

    protected get ex(): never {
        throw new Error('TerasliceClient->ex is now removed in favor of executions and ex (wrapper) like a jobs/job');
    }
}

export * from './interfaces.js';
export { pages } from './pages.js';
export {
    TerasliceClient,
    Assets,
    Cluster,
    Executions,
    Ex,
    Jobs,
    Job
};
export default TerasliceClient;
