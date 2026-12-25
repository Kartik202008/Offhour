import { zodToJsonSchema } from 'zod-to-json-schema';
import { ZodTypeAny } from 'zod';

export function jsonSchema(schema: ZodTypeAny) {
  const out: any = zodToJsonSchema(schema);
  const def = out.definition ?? out;
  delete def.additionalProperties;
  return def;
}
