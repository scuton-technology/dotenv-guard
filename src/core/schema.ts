import { readFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';
import { ValidationRule, EnvType } from './validator.js';

export interface YamlSchemaVariable {
  type?: EnvType;
  required?: boolean;
  enum?: string[];
  pattern?: string;
  min?: number;
  max?: number;
  description?: string;
}

export interface YamlSchema {
  variables: Record<string, YamlSchemaVariable>;
}

export function loadYamlSchema(path: string): ValidationRule[] {
  if (!existsSync(path)) {
    throw new Error(`Schema file not found: ${path}`);
  }

  const content = readFileSync(path, 'utf-8');
  const schema = yaml.load(content) as YamlSchema;

  if (!schema || !schema.variables) {
    throw new Error('Invalid schema: missing "variables" key');
  }

  const rules: ValidationRule[] = [];

  for (const [key, config] of Object.entries(schema.variables)) {
    const rule: ValidationRule = {
      key,
      type: config.type,
      required: config.required !== false, // default to true
      enum: config.enum,
      min: config.min,
      max: config.max,
    };

    if (config.pattern) {
      try {
        rule.pattern = new RegExp(config.pattern);
      } catch (err) {
        throw new Error(`Invalid regex pattern for ${key}: ${config.pattern}`);
      }
    }

    rules.push(rule);
  }

  return rules;
}
