import path from 'node:path';

const noUnderscoreFilenames = {
    meta: {
        type: 'suggestion',
        docs: {
            description: 'Disallow underscores in file names, prefer dashes'
        },
        schema: [],
        messages: {
            dash: 'Use dashes instead of underscores in file names: "{{name}}" -> "{{suggested}}"'
        }
    },
    create(context) {
        const name = path.basename(context.filename);
        const leading = name.match(/^_*/)[0];
        const rest = name.slice(leading.length);

        if (!rest.includes('_')) return {};

        return {
            Program(node) {
                context.report({
                    node,
                    loc: { line: 1, column: 0 },
                    messageId: 'dash',
                    data: { name, suggested: leading + rest.replaceAll('_', '-') }
                });
            }
        };
    }
};

export default {
    rules: {
        'no-underscore-filenames': noUnderscoreFilenames
    }
};
