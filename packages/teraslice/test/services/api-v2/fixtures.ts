import { TSError } from '@terascope/core-utils';

export const notDeleted = '(_deleted:false OR (* AND -_deleted:*))';
export const resultWindowMessage = 'from + size must be less than or equal to 10000 '
    + '(the index\'s max_result_window), got 10100. Use filter to narrow the search.';

const jobConfig = {
    name: 'test-job',
    active: true,
    analytics: true,
    assets: null,
    autorecover: false,
    lifecycle: 'persistent',
    max_retries: 3,
    operations: [
        { _op: 'test-reader', size: 10 },
        { _op: 'noop' },
    ],
    apis: [],
    probation_window: 300000,
    env_vars: {},
    log_level: null,
    slicers: 1,
    workers: 2,
    stateful: false,
    job_id: 'job-1',
    _created: '2026-11-05T00:00:00.000Z',
    _updated: '2026-11-05T00:00:00.000Z',
};
export const job = { ...jobConfig, _context: 'job' };
export const execution = {
    ...jobConfig,
    _context: 'ex',
    ex_id: 'ex-1',
    _status: 'running',
    _has_errors: false,
    _slicer_stats: {},
    metadata: {},
    slicer_port: 45680,
    slicer_hostname: 'localhost',
    teraslice_version: '3.0.0',
};
export const sliceErrors = [{
    slice_id: 'slice-1',
    slicer_id: 0,
    slicer_order: 3,
    request: '{"count":10}',
    state: 'error',
    ex_id: 'ex-1',
    _created: '2026-11-05T00:00:00.000Z',
    _updated: '2026-11-05T00:00:01.000Z',
    error: 'Error: boom\n    at ...',
}];
/** A storage `search({ includeTotal: true })` result */
export function withTotal<T>(records: T[], total = records.length) {
    return { records, total };
}

/** The 404 the storage backend passes through from OpenSearch for a missing id */
export function backendNotFound() {
    return new TSError('Response Error', { statusCode: 404 });
}

/** What the kubernetesV2 backend's assertAvailable throws when the k8s API is down */
export function clusterUnavailable() {
    return new TSError('k8s API unavailable: connect ECONNREFUSED 10.96.0.1:443', { statusCode: 503 });
}

/** The `pagination` of a page, with the defaults of a request with no paging params */
export function pagination(fields: Record<string, any> = {}) {
    return {
        total: 1, from: 0, size: 100, has_more: false, ...fields
    };
}

export const tapResult = {
    workerId: 'worker-1',
    sliceId: 'slice-1',
    // one array per operation, as the worker's tap observer collects them
    records: [
        [{ record: { id: 1 }, metadata: { _key: '1' } }],
        [{ record: { id: 1, seen: true }, metadata: { _key: '1' } }],
        [],
    ],
};
export const newExecution = { job_id: 'job-1', ex_id: 'ex-2' };
export const warning = {
    type: 'JobValidation',
    reason: {
        type: 'jobProperty',
        kind: 'deprecation',
        reason: { field: 'cpu', description: 'use resources_requests_cpu' },
    },
};
