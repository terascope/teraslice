import type { SysConfig as BaseSysconfig } from '../terafoundation.js';
import type { Target } from './job.js';

export type ClusterManagerType = 'native' | 'kubernetesV2';

/**
 * A target for execution controller pods. These are always applied as both a
 * required node affinity and a toleration, so unlike a job `Target` they take
 * no `constraint`.
 */
export type ExecutionControllerTarget = Omit<Target, 'constraint'>;

/** @deprecated use ExecutionControllerTarget */
export type ExecutionControllerTargets = ExecutionControllerTarget;

export type RolloverFrequency = 'daily' | 'monthly' | 'yearly';

// TODO: is this really double?
export interface IndexRolloverFrequency {
    state: RolloverFrequency;
    analytics: RolloverFrequency;
}

export interface Config {
    action_timeout: number;
    analytics_rate: number;
    api_response_timeout: number;
    assets_directory: string[] | string;
    asset_storage_connection_type: string;
    asset_storage_connection: string;
    asset_storage_bucket: string;
    assets_volume: string;
    autoload_directory: string;
    cluster_manager_type: ClusterManagerType;
    /** This will only be available in the context of k8s */
    cpu?: number;
    /** This will only be available in the context of k8s */
    cpu_execution_controller: number;
    /** This will only be available in the context of k8s */
    ephemeral_storage: boolean;
    execution_controller_targets?: ExecutionControllerTarget[];
    hostname: string;
    index_rollover_frequency: IndexRolloverFrequency;
    kubernetes_api_poll_delay: number;
    kubernetes_config_map_name: string;
    kubernetes_image_pull_secret: string;
    kubernetes_image: string;
    kubernetes_namespace: string;
    kubernetes_overrides_enabled: boolean;
    kubernetes_priority_class_name?: string;
    kubernetes_worker_antiaffinity: boolean;
    master_hostname: string;
    master: boolean;
    /** This will only be available in the context of k8s */
    memory?: number;
    /** This will only be available in the context of k8s */
    memory_execution_controller: number;
    name: string;
    network_latency_buffer: number;
    node_disconnect_timeout: number;
    node_state_interval: number;
    port: number;
    shutdown_timeout: number;
    slicer_allocation_attempts: number;
    slicer_port_range: string;
    slicer_timeout: number;
    state: { connection: string };
    env_vars: { [key: string]: string };
    worker_disconnect_timeout: number;
    workers: number;
}

export interface TerasliceConfig {
    teraslice: Config;
}

export interface SysConfig extends BaseSysconfig<TerasliceConfig> {}

export type Assignment = 'assets_service' | 'cluster_master' | 'node_master' | 'execution_controller' | 'worker';

interface BaseWorkerNode {
    worker_id: string | number;
    pid?: number;
}

export enum ProcessAssignment {
    cluster_master = 'cluster_master',
    assets_service = 'assets_service',
    execution_controller = 'execution_controller',
    worker = 'worker'
}

export interface ClusterNode extends BaseWorkerNode {
    assignment: ProcessAssignment.cluster_master;
}

export interface AssetNode extends BaseWorkerNode {
    assignment: ProcessAssignment.assets_service;
}

export interface ExecutionNode extends BaseWorkerNode {
    assignment: ProcessAssignment.execution_controller;
    ex_id: string;
    job_id: string;
}
export interface WorkerNode extends BaseWorkerNode {
    assignment: ProcessAssignment.worker;
    ex_id: string;
    job_id: string;
}

type ExecutionProcess = ExecutionNode | WorkerNode;

export function isExecutionProcess(node: ProcessNode): node is ExecutionProcess {
    const { assignment: type } = node;
    if (type === ProcessAssignment.execution_controller || type === ProcessAssignment.worker) {
        return true;
    }
    return false;
}

export type ProcessNode = ClusterNode
    | AssetNode
    | ExecutionNode
    | WorkerNode;

// TODO: find out about state
export interface NodeState {
    node_id: string;
    hostname: string;
    pid: number | 'N/A';
    node_version: string;
    teraslice_version: string;
    total: number | 'N/A';
    state: string;
    available: number | 'N/A';
    active: ProcessNode[];
}

export interface WorkProcessNode extends BaseWorkerNode {
    assignment: ProcessAssignment.execution_controller | ProcessAssignment.worker;
    ex_id: string;
    job_id: string;
    node_id: string;
    hostname: string;
}

export interface ClusterState {
    [nodeId: string]: NodeState;
}
