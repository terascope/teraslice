import 'jest-extended';
import { getSources, toRecordsWithTotal } from '../../src/lib/storage/utils.js';

describe('storage utils', () => {
    function searchResponse(
        records: Record<string, any>[],
        total?: number | { value: number; relation: 'eq' | 'gte' }
    ): any {
        return {
            hits: {
                ...(total != null && { total }),
                hits: records.map((record, i) => ({
                    _index: 'test', _id: `id-${i}`, _source: record
                })),
            },
        };
    }

    describe('getSources', () => {
        it('should return the _source of each record', () => {
            const records = [{ job_id: 'a' }, { job_id: 'b' }];
            expect(getSources(searchResponse(records))).toEqual(records);
        });

        it('should return an empty array when there are no hits', () => {
            expect(getSources({ hits: {} } as any)).toEqual([]);
        });
    });

    describe('toRecordsWithTotal', () => {
        it('should return the records and the total', () => {
            const records = [{ job_id: 'a' }];
            expect(toRecordsWithTotal(searchResponse(records, { value: 57, relation: 'eq' })))
                .toEqual({ records, total: 57 });
        });

        it('should accept a total that is a number', () => {
            expect(toRecordsWithTotal(searchResponse([], 12)))
                .toEqual({ records: [], total: 12 });
        });

        it('should throw when the response has no total', () => {
            expect(() => toRecordsWithTotal(searchResponse([])))
                .toThrow('Search response is missing hits.total');
        });
    });
});
