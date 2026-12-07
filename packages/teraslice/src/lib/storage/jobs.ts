import { v4 as uuid } from 'uuid';
import { TSError, Logger, makeISODate } from '@terascope/core-utils';
import { Context, ValidatedJobConfig, JobConfigParams } from '@terascope/job-components';
import { JobConfig } from '@terascope/types';
import { makeLogger } from '../workers/helpers/terafoundation.js';
import {
    TerasliceElasticsearchStorage, TerasliceESStorageConfig,
    RecordsWithTotal, SearchQuery, buildSearchQuery
} from './backends/elasticsearch-store.js';
import { getSources, toRecordsWithTotal } from './utils.js';

export class JobsStorage {
    private backend: TerasliceElasticsearchStorage;
    readonly jobType: string;
    logger: Logger;

    constructor(context: Context) {
        const logger = makeLogger(context, 'job_storage');

        const config = context.sysconfig.teraslice;
        const jobType = 'job';
        const indexName = `${config.name}__jobs`;

        const backendConfig: TerasliceESStorageConfig = {
            context,
            indexName,
            recordType: 'job',
            idField: 'job_id',
            logRecord: false,
            storageName: 'jobs',
            logger
        };

        this.logger = logger;
        this.jobType = jobType;
        this.backend = new TerasliceElasticsearchStorage(backendConfig);
    }

    async initialize() {
        await this.backend.initialize();
        this.logger.info('job storage initialized');
    }

    async get(jobId: string): Promise<JobConfig> {
        const doc = await this.backend.get(jobId);
        return doc as JobConfig;
    }

    /**
     * Returns the matching jobs, and how many jobs match in total
     * with `includeTotal`.
     */
    async search(
        search: SearchQuery & { includeTotal: true }
    ): Promise<RecordsWithTotal<JobConfig>>;
    async search(search: SearchQuery & { includeTotal?: false }): Promise<JobConfig[]>;
    async search(
        search: SearchQuery
    ): Promise<JobConfig[] | RecordsWithTotal<JobConfig>> {
        const response = await this.backend.search<JobConfig>(
            buildSearchQuery(search)
        );
        return search.includeTotal ? toRecordsWithTotal(response) : getSources(response);
    }

    async create(record: ValidatedJobConfig): Promise<JobConfig> {
        const date = makeISODate();
        const doc = Object.assign({}, record, {
            job_id: uuid(),
            _context: this.jobType,
            _created: date,
            _updated: date
        });

        try {
            await this.backend.create(doc);
        } catch (err) {
            throw new TSError(err, {
                reason: 'Failure to create job'
            });
        }

        return doc as JobConfig;
    }

    async update(
        jobId: string, updateSpec: Partial<JobConfig | JobConfigParams>
    ): Promise<JobConfig> {
        // We want to save the whole job as it is posted, update api does partial doc updates
        const results = await this.backend.indexWithId(jobId, Object.assign(
            {},
            updateSpec,
            {
                job_id: jobId,
                _context: this.jobType,
                _updated: makeISODate()
            }
        ));

        return results as JobConfig;
    }

    async remove(jobId: string) {
        return this.backend.remove(jobId);
    }

    async shutdown(forceShutdown?: boolean, timeout?: number) {
        this.logger.info('shutting down.');
        return this.backend.shutdown(forceShutdown, timeout);
    }

    verifyClient() {
        return this.backend.verifyClient();
    }

    async waitForClient() {
        return this.backend.waitForClient();
    }
}
