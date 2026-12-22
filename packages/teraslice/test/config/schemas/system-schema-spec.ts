import { SchemaValidator } from '@terascope/core-utils';
import { config_schema } from '../../../src/lib/config/schemas/system.js';

describe('system_schema', () => {
    const schema = config_schema().schema.teraslice;

    function checkValidation(config: Record<string, any>) {
        try {
            const validator = new SchemaValidator<any>(schema, 'teraslice');

            return validator.validate(config);
        } catch (err) {
            return err.message;
        }
    }

    it('schema has defaults', () => {
        expect(schema.shutdown_timeout).toBeDefined();
        expect(schema.hostname).toBeDefined();
        expect(schema).toBeDefined();
        expect(schema.port.default).toEqual(5678);
        expect(schema.name.default).toEqual('teracluster');
        expect(schema.state.default).toEqual({ connection: 'default' });
    });

    it('assets_directory is optional but requires a string', () => {
        expect(checkValidation({ assets_directory: 234 })).toContain(
            'Invalid parameter assets_directory, it must either be a string or an array of strings'
        );
    });

    describe('execution_controller_targets', () => {
        it('accepts an array of string key/value targets', () => {
            const targets = [{ key: 'zone', value: 'west' }];
            expect(checkValidation({ execution_controller_targets: targets }))
                .toMatchObject({ execution_controller_targets: targets });
        });

        it('rejects a non-array', () => {
            expect(checkValidation({ execution_controller_targets: { key: 'zone', value: 'west' } }))
                .toContain('labels is required to be an array');
        });

        it('rejects a missing or non-string key', () => {
            expect(checkValidation({ execution_controller_targets: [{ value: 'west' }] }))
                .toContain('needs to have a field \'key\' of type string');
            expect(checkValidation({ execution_controller_targets: [{ key: 1, value: 'west' }] }))
                .toContain('needs to have a field \'key\' of type string');
        });

        it('rejects a missing or non-string value', () => {
            expect(checkValidation({ execution_controller_targets: [{ key: 'zone' }] }))
                .toContain('needs to have a field \'value\' of type string');
            expect(checkValidation({ execution_controller_targets: [{ key: 'zone', value: 42 }] }))
                .toContain('needs to have a field \'value\' of type string');
        });

        it('rejects a constraint, which only job targets support', () => {
            const targets = [{ key: 'zone', value: 'west', constraint: 'preferred' }];
            expect(checkValidation({ execution_controller_targets: targets }))
                .toContain('has unknown field(s) constraint, allowed fields are key,value');
        });

        it('rejects a misspelled field', () => {
            expect(checkValidation({ execution_controller_targets: [{ key: 'zone', vaule: 'west', value: 'west' }] }))
                .toContain('has unknown field(s) vaule');
        });
    });
});
