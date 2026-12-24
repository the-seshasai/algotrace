// TypeScript -> JavaScript for the tracer. sucrase removes types without moving code between
// lines, so recorded line numbers match the editor.
import { transform } from 'sucrase';

export function stripTypes(code: string): string {
  return transform(code, { transforms: ['typescript'], disableESTransforms: true, keepUnusedImports: false }).code;
}
