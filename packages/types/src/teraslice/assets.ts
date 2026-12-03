export interface AssetRecord {
    blob: SharedArrayBuffer | string | Buffer;
    name: string;
    version: string;
    id: string;
    description?: string;
    arch?: string;
    platform?: string;
    node_version?: number;
    _created: string | Date;
    external_storage?: string;
}

export type AssetIDResponse = {
    asset_id: string;
};
