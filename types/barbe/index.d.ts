/**
 * Value in barbe template data: primitives are stringified, functions are
 * passed to String.prototype.replace, and nested objects are addressed with
 * dot paths (e.g. `{{a.b}}`).
 */
export type BarbeValue = string | number | boolean | null | undefined
    | ((substring: string, ...args: any[]) => string)
    | { [key: string]: BarbeValue };

/**
 * Renders the input template, replacing `{key}` with values from `data`.
 */
declare function barbe(text: string, data: object): string;
/**
 * Renders the input template, replacing `<start>key<end>` with values from `data`.
 */
declare function barbe(
    text: string,
    delimiters: [start: string, end: string],
    data: object
): string;

export default barbe;
