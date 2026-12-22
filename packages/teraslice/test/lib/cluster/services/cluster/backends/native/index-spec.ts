import { NativeClustering } from '../../../../../../../src/lib/cluster/services/cluster/backends/native/index.js';

describe('NativeClustering', () => {
    describe('->listExIdsForJobId', () => {
        function proc(assignment: string, jobId?: string, exId?: string) {
            return {
                assignment, worker_id: 1, pid: 1, ...(jobId && { job_id: jobId, ex_id: exId })
            };
        }

        // the method only reads clusterState, so it runs without the messaging setup
        function listExIdsForJobId(clusterState: Record<string, any>, jobId: string) {
            return NativeClustering.prototype.listExIdsForJobId.call(
                { clusterState } as unknown as NativeClustering, jobId
            );
        }

        it('returns the unique exIds of the job\'s processes across every node', async () => {
            const clusterState = {
                'node-1': {
                    active: [
                        proc('cluster_master'),
                        proc('execution_controller', 'job-1', 'ex-0'),
                        proc('worker', 'job-1', 'ex-0'),
                        proc('worker', 'job-2', 'ex-5'),
                    ]
                },
                'node-2': {
                    state: 'disconnected',
                    active: [
                        proc('assets_service'),
                        proc('worker', 'job-1', 'ex-9'),
                    ]
                },
            };

            await expect(listExIdsForJobId(clusterState, 'job-1')).resolves.toEqual(['ex-0', 'ex-9']);
        });

        it('returns an empty array when no process belongs to the job', async () => {
            const clusterState = {
                'node-1': { active: [proc('cluster_master'), proc('worker', 'job-2', 'ex-5')] },
                'node-2': { active: [] },
            };

            await expect(listExIdsForJobId(clusterState, 'job-1')).resolves.toEqual([]);
            await expect(listExIdsForJobId({}, 'job-1')).resolves.toEqual([]);
        });
    });
});
