/** A deprecated field on an asset API */
export interface AssetAPIDeprecationReason {
    /** the api name the deprecated field came from */
    api_name: string;
    /** the specific field that is deprecated */
    field: string;
    description: string;
}

/** A deprecated field on an asset operation */
export interface AssetOperationDeprecationReason {
    /** the op name the deprecated field came from */
    _op: string;
    /** the specific field that is deprecated */
    field: string;
    description: string;
}

/** A deprecated field on a job property */
export interface JobPropertyDeprecationReason {
    /** the specific field that is deprecated */
    field: string;
    description: string;
}

export interface AssetAPIValidationReason {
    type: 'assetAPIProperty';
    kind: 'deprecation';
    reason: AssetAPIDeprecationReason;
}

export interface AssetOperationValidationReason {
    type: 'assetOperation';
    kind: 'deprecation';
    reason: AssetOperationDeprecationReason;
}

export interface JobPropertyValidationReason {
    type: 'jobProperty';
    kind: 'deprecation';
    reason: JobPropertyDeprecationReason;
}

export type JobValidationReason
    = | AssetAPIValidationReason
        | AssetOperationValidationReason
        | JobPropertyValidationReason;

export interface JobWarning {
    type: 'JobValidation';
    reason: JobValidationReason;
}

// TODO: make type for valid states
// TODO: fix types here
export interface JobConfig extends ValidatedJobConfig {
    job_id: string;
    _context: 'job';
    _created: string | Date;
    _updated: string | Date;
    _deleted?: boolean;
    _deleted_on?: string | Date;
    ex?: any;
}

export type LifeCycle = 'once' | 'persistent';

export interface JobConfigParams extends Partial<ValidatedJobConfig> {
    operations: OpConfig[];
}

/**
 * Metadata written into a job file by the teraslice-cli (tjm).
 * Not part of the job definition itself.
 */
export interface JobConfigMetadata {
    cli: {
        cluster: string;
        version: string;
        job_id: string;
        updated: string;
    };
}

/**
 * A job config as it lives on disk, including the teraslice-cli (tjm) metadata.
 */
export interface JobConfigFile extends JobConfigParams {
    __metadata: JobConfigMetadata;
}

/**
 * Available data encoding types for a DataEntity
 */
export enum DataEncoding {
    JSON = 'json',
    RAW = 'raw',
}

/**
 * OpConfig is the configuration that user specifies
 * for a Operation.
 * The only required property is `_op` since that is used
 * to find the operation.
 */
export interface OpConfig {
    /** The name of the operation */
    _op: string;

    /** The name of the api used by this operation */
    _api_name?: string;

    /** The name of connection, should match the same as listed in your sysconfigs.connectors */
    _connection?: string;
    /**
     * Used for specifying the data encoding type when using `DataEntity.fromBuffer`.
     *
     * @default `json`.
    */
    _encoding?: DataEncoding;
    /**
     * This action will specify what to do when failing to parse or transform a record.
     * The following builtin actions are supported:
     *  - "throw": throw the original error
     *  - "log": log the error and the data
     *  - "none": (default) skip the error entirely
     *
     * If none of the actions are specified it will try and
     * use a registered Dead Letter Queue API under that name.
     * The API must be already be created by a operation before it can used.
    */
    _dead_letter_action?: DeadLetterAction;
    [prop: string]: any;
}

export interface ValidatedJobConfig {
    active: boolean;
    analytics: boolean;
    assets: string[];
    autorecover?: boolean;
    lifecycle: LifeCycle;
    max_retries: number;
    name: string;
    apis: APIConfig[];
    operations: OpConfig[];
    probation_window: number;
    env_vars: { [key: string]: string };
    log_level?: string;
    slicers: number;
    workers: number;
    stateful?: boolean;
    /** This will only be available in the context of k8s */
    labels?: { [key: string]: string };
    /** This will only be available in the context of k8s */
    targets?: Target[];
    /** This will only be available in the context of k8s */
    cpu?: number;
    /** This will only be available in the context of k8s */
    cpu_execution_controller?: number;
    /** This will only be available in the context of k8s */
    ephemeral_storage?: boolean;
    /** This will only be available in the context of k8s */
    external_ports?: (number | ExternalPort)[];
    /** This will only be available in the context of k8s */
    memory?: number;
    /** This will only be available in the context of k8s */
    memory_execution_controller?: number;
    /** This will only be available in the context of k8s */
    pod_spec_override?: Record<string, any>;
    /** This will only be available in the context of k8s */
    resources_requests_cpu?: number;
    /** This will only be available in the context of k8s */
    resources_requests_memory?: number;
    /** This will only be available in the context of k8s */
    resources_limits_cpu?: number;
    /** This will only be available in the context of k8s */
    resources_limits_memory?: number;
    /** This will only be available in the context of k8s */
    volumes?: Volume[];
    /** This will only be available in the context of k8s */
    kubernetes_image?: string;
    /** This will only be available in the context of k8s */
    prom_metrics_enabled?: boolean;
    /** This will only be available in the context of k8s */
    prom_metrics_port?: number;
    /** This will only be available in the context of k8s */
    prom_metrics_add_default?: boolean;
    /** This will only be available in the context of k8s. Set by the system at execution start. */
    relocatable?: boolean;
}

/**
 * How a job target is applied when scheduling pods on kubernetesV2.
 * `required` is the default when omitted.
 */
export const TARGET_CONSTRAINTS = ['required', 'preferred', 'accepted'] as const;

export type TargetConstraint = typeof TARGET_CONSTRAINTS[number];

export interface Target {
    key: string;
    value: string;
    constraint?: TargetConstraint;
}

/** @deprecated use Target */
export type Targets = Target;

export interface ExternalPort {
    name: string;
    port: number;
}

export interface Volume {
    name: string;
    path: string;
}

/**
 * available dead letter queue actions
 */
export type DeadLetterAction = 'throw' | 'log' | 'none' | string;

/** A supported DeadLetterAPIFn */
export type DeadLetterAPIFn = (input: any, err: Error) => void;

/**
 * APIConfig is the configuration for loading APIs and Observers
 * into a ExecutionContext.
 */
export interface APIConfig {
    /**
     * The name of the api, this must be unique among any loaded APIs
     * but can be namespaced by using the format "example:0"
     */
    _name: string;
    /**
     * Used for specifying the data encoding type when using `DataEntity.fromBuffer`.
     *
     * @default `json`.
    */
    _encoding?: DataEncoding;
    /**
    * This action will specify what to do when failing to parse or transform a record.
    * The following builtin actions are supported:
    *  - "throw": throw the original error
    *  - "log": log the error and the data
    *  - "none": (default) skip the error entirely
    *
    * If none of the actions are specified it will try and
    * use a registered Dead Letter Queue API under that name.
    * The API must be already be created by a operation before it can used.
   */
    _dead_letter_action?: DeadLetterAction;
    [prop: string]: any;
}
