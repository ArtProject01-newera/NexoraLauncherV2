import type { ControlLayout } from '../types/controls';
import { deserializeLayout } from './LayoutSerializer';

export async function importLayoutFromFile(file: File): Promise<ControlLayout> {
  if (file.size > 2 * 1024 * 1024) {
    throw new Error('Ukuran file layout maksimal 2 MB.');
  }
  const text = await file.text();
  return deserializeLayout(text);
}

export function importLayoutFromJsonText(jsonText: string): ControlLayout {
  const trimmed = jsonText.trim();
  if (!trimmed) throw new Error('Teks JSON kosong.');
  return deserializeLayout(trimmed);
}
