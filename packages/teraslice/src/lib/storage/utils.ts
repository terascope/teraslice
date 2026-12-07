import { TSError } from '@terascope/core-utils';
import { ClientResponse } from '@terascope/types';
import { RecordsWithTotal } from './backends/elasticsearch-store.js';

/** The `_source` of each record in a search response */
export function getSources<T>(response: ClientResponse.SearchResponse<T>): T[] {
    return (response.hits?.hits ?? []).map((hit) => hit._source as T);
}

/**
 * The records in a search response and the total number of matching records.
 * The search must count the total (`track_total_hits`), as `buildSearchQuery()`
 * makes it do with `includeTotal`.
 */
export function toRecordsWithTotal<T>(
    response: ClientResponse.SearchResponse<T>
): RecordsWithTotal<T> {
    const total = response.hits?.total;

    if (total == null) {
        throw new TSError('Search response is missing hits.total');
    }

    return {
        records: getSources(response),
        total: typeof total === 'number' ? total : total.value,
    };
}
