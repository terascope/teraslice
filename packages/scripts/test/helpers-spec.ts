import 'jest-extended';
import * as index from '../src/index.js';
import config, { resolveTerasliceVersion } from '../src/helpers/config.js';
import { makeArray } from '../src/helpers/args.js';
import { getName } from '../src/helpers/misc.js';

describe('Helpers', () => {
    it('should export an object', () => {
        expect(index).toBeObject();
    });

    it('should be able to have a config', () => {
        expect(config).toHaveProperty('HOST_IP');
        expect(config).toHaveProperty('OPENSEARCH_HOST');
        expect(config).toHaveProperty('KAFKA_BROKER');
    });

    describe('->makeArray', () => {
        it('should handle being called string', () => {
            expect(makeArray('hello')).toEqual(['hello']);
        });

        it('should handle being called empty string', () => {
            expect(makeArray('')).toEqual([]);
        });

        it('should handle being called with an array of strings', () => {
            expect(makeArray(['hello'])).toEqual(['hello']);
        });

        it('should handle being called with an array of empty strings', () => {
            expect(makeArray([''])).toEqual([]);
        });

        it('should handle being called with undefined', () => {
            expect(makeArray(undefined)).toEqual([]);
        });
    });

    describe('->resolveTerasliceVersion', () => {
        const original = {
            TERASLICE_IMAGE: config.TERASLICE_IMAGE,
            TERASLICE_DOCKER_IMAGE: config.TERASLICE_DOCKER_IMAGE,
            TERASLICE_VERSION: config.TERASLICE_VERSION,
        };

        afterEach(() => {
            Object.assign(config, original);
        });

        it.each([
            ['ghcr.io/terascope/teraslice:v3.24.1-nodev24.23.0', 'ghcr.io/terascope/teraslice', 'v3.24.1-nodev24.23.0'],
            ['12345-nodev26:latest', '12345-nodev26', 'latest'],
            ['localhost:5000/teraslice:dev', 'localhost:5000/teraslice', 'dev'],
            ['localhost:5000/teraslice', 'localhost:5000/teraslice', 'latest'],
        ])('should split %s into image and version', async (image, dockerImage, version) => {
            config.TERASLICE_IMAGE = image;
            await resolveTerasliceVersion();
            expect(config.TERASLICE_DOCKER_IMAGE).toEqual(dockerImage);
            expect(config.TERASLICE_VERSION).toEqual(version);
        });
    });

    it('should be able to convert a package name to something readable', () => {
        expect(getName('hello')).toEqual('Hello');
        expect(getName('hi-there')).toEqual('Hi There');
        expect(getName('hi there')).toEqual('Hi There');
    });
});
