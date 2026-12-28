import type { z } from 'zod';
import { getAdapters } from '@/adapters';

/*
 * Values in `app_settings`, one JSON text per key. Everything that is read is checked, because
 * another version of the app may have written it.
 */

export type Schema<T> = z.ZodType<T, z.ZodTypeDef, unknown>;

/** The value, or `fallback` if it is missing or unreadable. */
export function parseStored<T>(json: string | undefined, schema: Schema<T>, fallback: T): T {
  if (json === undefined) return fallback;
  const parsed = schema.safeParse(parseJson(json));
  return parsed.success ? parsed.data : fallback;
}

export async function loadValue<T>(key: string, schema: Schema<T>, fallback: T): Promise<T> {
  const [row] = await getAdapters().database.query<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = ?',
    [key],
  );
  return parseStored(row?.value_json, schema, fallback);
}

export async function saveValue(key: string, value: unknown): Promise<void> {
  await getAdapters().database.execute(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    [key, JSON.stringify(value), Date.now()],
  );
}

export async function deleteValue(key: string): Promise<void> {
  await getAdapters().database.execute('DELETE FROM app_settings WHERE key = ?', [key]);
}

function parseJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}
