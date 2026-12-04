import type { ValidatedJobConfig } from './job.js';

export enum ExecutionStatusEnum {
    pending = 'pending',
    scheduling = 'scheduling',
    initializing = 'initializing',

    running = 'running',
    recovering = 'recovering',
    failing = 'failing',
    paused = 'paused',
    stopping = 'stopping',

    completed = 'completed',
    stopped = 'stopped',
    rejected = 'rejected',
    failed = 'failed',
    terminated = 'terminated'
}

export type ExecutionStatus = keyof typeof ExecutionStatusEnum;

export type ExecutionInitStatus
    = ExecutionStatusEnum.pending
        | ExecutionStatusEnum.scheduling
        | ExecutionStatusEnum.recovering;

export type ExecutionRunningStatus
    = ExecutionStatusEnum.recovering
        | ExecutionStatusEnum.running
        | ExecutionStatusEnum.failing
        | ExecutionStatusEnum.paused
        | ExecutionStatusEnum.stopping;

export type ExecutionTerminalStatus
    = ExecutionStatusEnum.completed
        | ExecutionStatusEnum.stopped
        | ExecutionStatusEnum.rejected
        | ExecutionStatusEnum.failed
        | ExecutionStatusEnum.terminated;

export enum RecoveryCleanupType {
    all = 'all',
    errors = 'errors',
    pending = 'pending'
}

export interface ExecutionConfig extends ValidatedJobConfig {
    job_id: string;
    ex_id: string;
    _context: 'ex';
    _created: string | Date;
    _updated: string | Date;
    _deleted?: boolean;
    _deleted_on?: string | Date;
    // TODO: fix this
    metadata: Record<string, any>;
    recovered_execution?: string;
    recovered_slice_type?: RecoveryCleanupType;
    _status: ExecutionStatus;
    _has_errors: boolean;
    _slicer_stats: Record<string, any>;
    _failureReason?: string;
    slicer_port: number;
    slicer_hostname: string;
    teraslice_version: string;
}

export interface StateRecord {
    ex_id: string;
    slice_id: string;
    slicer_id: string;
    slicer_order: number;
    state: string;
    _created: string | Date;
    _updated: string | Date;
    error?: string;
}

export interface ErrorRecord extends StateRecord {
    state: 'error';
    error: string;
}

export interface AnalyticsRecord {
    ex_id: string;
    job_id: string;
    worker_id: string;
    slice_id: string;
    slicer_id: string;
    op: string;
    order: number;
    count: number;
    state: string;
    time: number;
    memory: number;
    '@timestamp': string | Date;
}

export interface ExecutionAnalytics extends AggregatedExecutionAnalytics {
    workers_available: number;
    workers_active: number;
    subslices: number;
    slice_range_expansion: number;
    slicers: number;
    subslice_by_key: number;
    started: undefined | string | number | Date;
    queuing_complete: undefined | string | number | Date;
}

// TODO: better description here of what this is
export interface AggregatedExecutionAnalytics {
    processed: number;
    failed: number;
    queued: number;
    job_duration: number;
    workers_joined: number;
    workers_reconnected: number;
    workers_disconnected: number;
}

/**
 * A trackable set of work to be preformed by a "Worker"
 */
export interface Slice {
    /**
     * A unique identifier for the slice
     */
    slice_id: string;
    /**
     * A reference to the slicer that created the slice.
     */
    slicer_id: number;
    /**
     * A reference to the slicer
     */
    slicer_order: number;
    request: SliceRequest;
    _created: string;
    /**
     * Optional log level override for workers processing this slice.
     * When set, the worker will apply this log level before running the slice.
     */
    log_level?: string;
}

/**
 * The metadata created by the Slicer and ran through a job pipeline
 *
 * See [[Slice]]
 */
export interface SliceRequest {
    /** A reserved key for sending work to a particular worker */
    request_worker?: string;
    /** The slice request can contain any metadata */
    [prop: string]: any;
}

// TODO: different?
export interface SliceAnalyticsData {
    time: number[];
    size: number[];
    memory: number[];
}

export interface EnqueuedWorker {
    workerId: string;
}

export interface SliceCompletePayload {
    slice: Slice;
    analytics: SliceAnalyticsData;
    retry?: boolean;
    error?: string;
}

export interface SliceTapResults {
    workerId?: string;
    sliceId: string;
    records: Record<string, any>[][];
}

export interface SliceTapRequest {
    size: number;
    sendTimeout: number;
    tapTimeout: number;
}
